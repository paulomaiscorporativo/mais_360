"use client";

import { AlertTriangle, CheckCircle2, Download, Search, UserCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { InviteStatus } from "@mais/core";
import { INVITE_STATUS_UI } from "@/components/events/labels";
import { Badge, Button, EmptyState, Input } from "@/components/ui";
import { toast } from "@/components/ui/toast";
import { staffCheckIn, staffSearch } from "./actions";

type Row = {
  id: string;
  name: string;
  company: string;
  jobTitle: string;
  category: string;
  shortCode: string;
  status: InviteStatus;
  checkedInAt: string | null;
};

/**
 * Lista da recepção — tablet ou celular da equipe terceirizada. Busca sem
 * acento, situação do convite em destaque e check-in com um toque (se o link
 * permitir). Sem e-mail e telefone na tela: só o que a recepção precisa.
 */
export function StaffList({
  tenantSlug,
  token,
  projectName,
  tenantName,
  linkLabel,
  allowCheckIn,
  exportHref,
  expiresAt,
  timeZone,
}: {
  tenantSlug: string;
  token: string;
  projectName: string;
  tenantName: string;
  linkLabel: string;
  allowCheckIn: boolean;
  exportHref: string | null;
  expiresAt: string;
  timeZone: string;
}) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [stats, setStats] = useState<{ total: number; checked: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const seq = useRef(0);

  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone });

  const load = useCallback(
    async (value: string) => {
      const my = ++seq.current;
      const r = await staffSearch({ tenantSlug, token, q: value });
      if (my !== seq.current) return;
      if (!r.ok) return setError(r.error);
      setError(null);
      setRows(r.data.rows);
      setStats(r.data.stats);
    },
    [tenantSlug, token],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(q), q ? 200 : 0);
    return () => clearTimeout(t);
  }, [q, load]);

  async function checkIn(row: Row) {
    setBusyId(row.id);
    const r = await staffCheckIn({ tenantSlug, token, registrationId: row.id });
    setBusyId(null);
    if (!r.ok) return void toast.error(r.error);
    if (!r.data.ok) return void toast.error(r.data.error ?? "Não foi possível credenciar.");
    navigator.vibrate?.(r.data.already ? [120, 60, 120] : 60);
    if (r.data.already) toast.warning(`${row.name} já estava credenciado(a).`);
    else toast.success(`${row.name} credenciado(a).`);
    setRows(
      (list) =>
        list?.map((x) =>
          x.id === row.id ? { ...x, checkedInAt: r.data.checkedInAt, status: "CHECKED_IN" } : x,
        ) ?? list,
    );
    if (!r.data.already) setStats((s) => (s ? { ...s, checked: s.checked + 1 } : s));
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-fg-subtle text-sm">
            {tenantName} · {linkLabel}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{projectName}</h1>
          <p className="text-fg-subtle text-xs">
            Link válido até{" "}
            {new Intl.DateTimeFormat("pt-BR", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              timeZone,
            }).format(new Date(expiresAt))}
          </p>
        </div>
        {stats && (
          <p className="tabular text-right">
            <span className="text-3xl font-semibold tracking-tight">{stats.checked}</span>
            <span className="text-fg-subtle"> / {stats.total} presentes</span>
          </p>
        )}
      </header>

      <div className="flex gap-2">
        <Input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Nome, empresa, cargo ou código"
          className="h-14 text-lg"
          leading={<Search />}
          aria-label="Buscar convidado"
          autoComplete="off"
          enterKeyHint="search"
        />
        {exportHref && (
          <Button variant="secondary" size="lg" asChild>
            <a href={exportHref} aria-label="Baixar a lista em Excel">
              <Download />
              <span className="hidden sm:inline">Excel</span>
            </a>
          </Button>
        )}
      </div>

      {error ? (
        <EmptyState
          icon={<AlertTriangle />}
          title="Não foi possível carregar"
          description={error}
          action={<Button onClick={() => void load(q)}>Tentar de novo</Button>}
        />
      ) : rows === null ? (
        <div className="flex flex-col gap-2" aria-busy>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="bg-surface-sunken h-20 animate-pulse rounded-md" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Search />}
          title={q ? "Ninguém encontrado" : "Comece pela busca"}
          description={
            q
              ? "Confira a grafia ou tente pela empresa ou pelo código de 6 dígitos."
              : "Digite o nome do convidado. Os últimos credenciados aparecem aqui."
          }
        />
      ) : (
        <ul className="border-border bg-surface divide-border divide-y rounded-lg border">
          {rows.map((r) => {
            const st = INVITE_STATUS_UI[r.status];
            return (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-medium">{r.name}</p>
                  <p className="text-fg-subtle truncate text-sm">
                    {[r.company, r.jobTitle, r.category].filter(Boolean).join(" · ") ||
                      "Convite individual"}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Badge tone={st.tone} size="sm">
                      {r.checkedInAt ? `Credenciado às ${time(r.checkedInAt)}` : st.label}
                    </Badge>
                    <span className="text-fg-faint tabular font-mono text-xs">{r.shortCode}</span>
                  </div>
                </div>
                {r.checkedInAt ? (
                  <CheckCircle2 className="text-success size-7 shrink-0" aria-label="Presente" />
                ) : allowCheckIn && r.status !== "CANCELED" ? (
                  <Button size="lg" loading={busyId === r.id} onClick={() => void checkIn(r)}>
                    <UserCheck /> Chegou
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
