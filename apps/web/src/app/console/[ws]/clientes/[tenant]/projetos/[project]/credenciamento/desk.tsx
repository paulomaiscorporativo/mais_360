"use client";

import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  Camera,
  CameraOff,
  CheckCircle2,
  Printer,
  RotateCcw,
  ScanFace,
  ScanLine,
  Search,
  Send,
  UserRound,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { looksLikeScan } from "@mais/core/accreditation";
import { FaceCapture } from "@/components/accreditation/face-capture";
import { PrinterControl, usePrinter } from "@/components/accreditation/printer";
import { QrScanner } from "@/components/events/qr-scanner";
import { INVITE_STATUS_UI } from "@/components/events/labels";
import { Badge, Button, EmptyState, Field, Input, Textarea } from "@/components/ui";
import { Checkbox } from "@/components/ui/controls";
import { Sheet, useIsDesktop } from "@/components/ui/overlay";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import type { DeskRow } from "@/server/accreditation";
import {
  deskCheckIn,
  deskEnrollFace,
  deskPrint,
  deskPrintFailed,
  deskRemoveFace,
  deskSearch,
  deskSendCredential,
  deskStatsAction,
  deskUndoCheckIn,
  faceStatusOf,
} from "./actions";

type Stats = { total: number; checked: number; printed: number };

/**
 * BALCÃO DE CREDENCIAMENTO — feito para toque e para leitor USB.
 * O leitor "digita" o QR e dá Enter: o balcão credencia direto. Digitando
 * nome, e-mail, telefone, cargo, empresa ou código, a busca é sem acento.
 */
export function Desk({
  tenant,
  projectId,
  timeZone,
  initialStats,
  canEdit,
  communication,
  face,
}: {
  tenant: string;
  projectId: string;
  timeZone: string;
  initialStats: Stats;
  canEdit: boolean;
  communication: boolean;
  face: boolean;
}) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<DeskRow[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<DeskRow | null>(null);
  const [stats, setStats] = useState(initialStats);
  const [camera, setCamera] = useState(false);
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const printer = usePrinter("LABEL");
  const desktop = useIsDesktop();

  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone });

  const runSearch = useCallback(
    async (value: string) => {
      const my = ++seq.current;
      setSearching(true);
      const r = await deskSearch({ tenant, projectId, q: value });
      if (my !== seq.current) return;
      setSearching(false);
      if (r.ok) {
        setRows(r.data);
        setSearchError(null);
      } else setSearchError(r.error);
    },
    [tenant, projectId],
  );

  // Busca com pausa curta; leitura do leitor USB não dispara busca (vai no Enter)
  useEffect(() => {
    if (looksLikeScan(q) && q.length > 8) return;
    const t = setTimeout(() => void runSearch(q), q ? 180 : 0);
    return () => clearTimeout(t);
  }, [q, runSearch]);

  // Contadores (vários recepcionistas ao mesmo tempo)
  useEffect(() => {
    const t = setInterval(async () => {
      const r = await deskStatsAction({ tenant, projectId });
      if (r.ok) setStats(r.data);
    }, 20_000);
    return () => clearInterval(t);
  }, [tenant, projectId]);

  const replace = useCallback((row: DeskRow) => {
    setRows((list) => list?.map((r) => (r.id === row.id ? row : r)) ?? list);
    setSelected((s) => (s?.id === row.id ? row : s));
  }, []);

  const checkIn = useCallback(
    (payload: { registrationId?: string; raw?: string }, thenPrint = false) => {
      start(async () => {
        const r = await deskCheckIn({ tenant, projectId, ...payload });
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
        const { result, row, crew } = r.data;
        if (crew) {
          navigator.vibrate?.(60);
          toast.success(
            `Equipe: ${crew.name} — ${crew.action === "CHECK_IN" ? "chegada" : "saída"} registrada (${crew.shift}).`,
          );
          setQ("");
          input.current?.focus();
          return;
        }
        if (!result) return;
        navigator.vibrate?.(result.ok && !result.already ? 60 : [120, 60, 120]);
        if (!result.ok) {
          toast.error(result.error);
          if (row) setSelected(row);
          return;
        }
        if (row) {
          replace(row);
          setSelected(row);
        }
        if (result.already)
          toast.warning(
            `${result.guest.name} já estava credenciado(a)${row?.checkedInAt ? ` às ${time(row.checkedInAt)}` : ""}.`,
          );
        else {
          toast.success(`${result.guest.name} credenciado(a).`);
          setStats((s) => ({ ...s, checked: s.checked + 1 }));
        }
        if (thenPrint && row && row.printCount === 0) await print(row, "");
        if (payload.raw) {
          setQ("");
          input.current?.focus();
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tenant, projectId, replace],
  );

  async function print(row: DeskRow, reason: string): Promise<boolean> {
    let printId: string | null = null;
    try {
      await printer.run(async (driver) => {
        const r = await deskPrint({ tenant, projectId, registrationId: row.id, driver, reason });
        if (!r.ok) throw new Error(r.fieldErrors?.reason ?? r.error);
        printId = r.data.printId;
        return r.data.output;
      });
      const fresh = { ...row, printCount: row.printCount + 1 };
      replace(fresh);
      if (row.printCount === 0) setStats((s) => ({ ...s, printed: s.printed + 1 }));
      toast.success(
        row.printCount ? "Segunda via enviada à impressora." : "Etiqueta enviada à impressora.",
      );
      return true;
    } catch (e) {
      // A via gerada mas não impressa não conta
      if (printId) await deskPrintFailed({ tenant, projectId, printId });
      toast.error(e instanceof Error ? e.message : "Não foi possível imprimir.");
      return false;
    }
  }

  function onEnter() {
    const value = q.trim();
    if (!value) return;
    if (looksLikeScan(value)) return checkIn({ raw: value });
    if (rows && rows.length === 1 && rows[0]) setSelected(rows[0]);
  }

  const pct = stats.total ? Math.round((stats.checked / stats.total) * 100) : 0;

  const detail = selected && (
    <PersonPanel
      key={selected.id}
      row={selected}
      busy={busy}
      canEdit={canEdit}
      communication={communication}
      face={face}
      tenant={tenant}
      projectId={projectId}
      time={time}
      onCheckIn={(thenPrint) => checkIn({ registrationId: selected.id }, thenPrint)}
      onUndo={() =>
        start(async () => {
          const r = await deskUndoCheckIn({ tenant, projectId, registrationId: selected.id });
          if (!r.ok) return void toast.error(r.error);
          if (r.data) replace(r.data);
          setStats((s) => ({ ...s, checked: Math.max(0, s.checked - 1) }));
          toast.success("Check-in desfeito.");
        })
      }
      onPrint={(reason) => print(selected, reason)}
    />
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PrinterControl printer={printer} onError={(m) => toast.error(m)} />
          <Button variant="secondary" size="sm" onClick={() => setCamera((c) => !c)}>
            {camera ? <CameraOff /> : <Camera />}
            {camera ? "Fechar câmera" : "Ler QR pela câmera"}
          </Button>
        </div>

        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onEnter();
          }}
        >
          <Input
            ref={input}
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar pessoa ou ler o QR"
            className="h-14 text-lg"
            leading={looksLikeScan(q) ? <ScanLine /> : <Search />}
            aria-label="Buscar participante ou ler o QR do crachá"
            autoComplete="off"
            enterKeyHint="search"
          />
          <p className="text-fg-subtle mt-1.5 text-xs">
            Nome, e-mail, telefone, empresa, cargo ou código de 6 dígitos. O leitor USB credencia
            direto.
          </p>
        </form>

        {camera && (
          <QrScanner
            onScan={(v) => checkIn({ raw: v })}
            paused={busy}
            className="aspect-[4/3] w-full max-w-xl"
          />
        )}

        <div className="border-border bg-surface flex flex-wrap items-center gap-x-8 gap-y-3 rounded-lg border px-5 py-4">
          <div className="min-w-40 flex-1">
            <p className="text-fg-subtle text-xs font-medium">Credenciados</p>
            <p className="tabular text-2xl font-semibold tracking-tight">
              {stats.checked}
              <span className="text-fg-faint text-base font-normal"> / {stats.total}</span>
            </p>
            <div
              className="bg-surface-sunken mt-2 h-1.5 overflow-hidden rounded-full"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Percentual credenciado"
            >
              <div
                className="bg-brand h-full rounded-full transition-[width]"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
          <div>
            <p className="text-fg-subtle text-xs font-medium">Etiquetas impressas</p>
            <p className="tabular text-2xl font-semibold tracking-tight">{stats.printed}</p>
          </div>
        </div>

        <ResultList
          rows={rows}
          q={q}
          error={searchError}
          searching={searching}
          selectedId={selected?.id ?? null}
          onSelect={setSelected}
          onRetry={() => void runSearch(q)}
          time={time}
        />
      </div>

      {desktop ? (
        <aside className="hidden lg:block">
          <div className="sticky top-4">
            {detail ?? (
              <div className="border-border-strong text-fg-subtle grid min-h-64 place-items-center rounded-lg border border-dashed p-8 text-center text-base">
                <div className="flex flex-col items-center gap-2">
                  <UserRound className="size-6" />
                  Escolha uma pessoa na lista ou leia o QR do crachá.
                </div>
              </div>
            )}
          </div>
        </aside>
      ) : (
        <Sheet
          open={!!selected}
          onOpenChange={(o) => !o && setSelected(null)}
          title={selected?.name ?? ""}
          description={selected?.company || undefined}
        >
          {detail}
        </Sheet>
      )}
    </div>
  );
}

function ResultList({
  rows,
  q,
  error,
  searching,
  selectedId,
  onSelect,
  onRetry,
  time,
}: {
  rows: DeskRow[] | null;
  q: string;
  error: string | null;
  searching: boolean;
  selectedId: string | null;
  onSelect: (r: DeskRow) => void;
  onRetry: () => void;
  time: (iso: string) => string;
}) {
  if (error)
    return (
      <EmptyState
        icon={<AlertTriangle />}
        title="Não conseguimos buscar agora"
        description={error}
        action={<Button onClick={onRetry}>Tentar de novo</Button>}
      />
    );
  if (rows === null)
    return (
      <div className="flex flex-col gap-2" aria-busy>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-surface-sunken h-16 animate-pulse rounded-md" />
        ))}
      </div>
    );
  if (!rows.length)
    return q.trim() ? (
      <EmptyState
        icon={<Search />}
        title="Ninguém encontrado"
        description="Confira a grafia ou busque por outro dado: e-mail, telefone, empresa ou o código de 6 dígitos."
      />
    ) : (
      <EmptyState
        icon={<ScanLine />}
        title="Pronto para credenciar"
        description="Leia o QR do crachá com o leitor ou a câmera, ou comece a digitar o nome da pessoa."
      />
    );
  return (
    <section aria-label={q.trim() ? "Resultados da busca" : "Últimos credenciados"}>
      <p className="text-fg-subtle mb-2 flex items-center gap-2 text-xs font-medium">
        {q.trim() ? `${rows.length} resultado(s)` : "Últimos credenciados"}
        {searching && <span className="text-fg-faint">· buscando…</span>}
      </p>
      <ul className="border-border bg-surface divide-border divide-y overflow-hidden rounded-lg border">
        {rows.map((r) => {
          const st = INVITE_STATUS_UI[r.status];
          return (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onSelect(r)}
                aria-current={selectedId === r.id || undefined}
                className={cn(
                  "hover:bg-hover focus-visible:outline-brand-ring flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2",
                  selectedId === r.id && "bg-brand-subtle/50",
                )}
              >
                {r.checkedInAt ? (
                  <CheckCircle2 className="text-success size-5 shrink-0" aria-label="Credenciado" />
                ) : (
                  <span
                    className="border-border-strong size-5 shrink-0 rounded-full border-2"
                    aria-hidden
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium">{r.name}</span>
                  <span className="text-fg-subtle block truncate text-sm">
                    {[r.company, r.jobTitle].filter(Boolean).join(" · ") ||
                      r.email ||
                      "Sem empresa"}
                  </span>
                </span>
                <span className="hidden flex-col items-end gap-1 sm:flex">
                  <Badge tone={st.tone} size="sm">
                    {r.checkedInAt ? `Credenciado ${time(r.checkedInAt)}` : st.label}
                  </Badge>
                  <span className="text-fg-faint tabular font-mono text-xs">{r.shortCode}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PersonPanel({
  row,
  busy,
  canEdit,
  communication,
  face,
  tenant,
  projectId,
  time,
  onCheckIn,
  onUndo,
  onPrint,
}: {
  row: DeskRow;
  busy: boolean;
  canEdit: boolean;
  communication: boolean;
  face: boolean;
  tenant: string;
  projectId: string;
  time: (iso: string) => string;
  onCheckIn: (thenPrint: boolean) => void;
  onUndo: () => void;
  onPrint: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [askReason, setAskReason] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [sending, setSending] = useState(false);
  const [faceOpen, setFaceOpen] = useState(false);
  const canceled = row.status === "CANCELED";
  const st = INVITE_STATUS_UI[row.status];

  async function doPrint() {
    if (row.printCount > 0 && !askReason) return setAskReason(true);
    setPrinting(true);
    const ok = await onPrint(reason);
    setPrinting(false);
    if (ok) {
      setAskReason(false);
      setReason("");
    }
  }

  async function send() {
    setSending(true);
    const r = await deskSendCredential({ tenant, projectId, registrationId: row.id });
    setSending(false);
    if (!r.ok) return void toast.error(r.error);
    if (r.data.queued.length)
      toast.success(
        `Crachá digital na fila de envio (${r.data.queued.map((c) => (c === "EMAIL" ? "e-mail" : "WhatsApp")).join(" e ")}).`,
      );
    else
      toast.warning(r.data.skipped[0] ?? "Nada a enviar: confira e-mail e WhatsApp do cadastro.");
  }

  return (
    <div
      className="border-border bg-surface flex flex-col gap-5 rounded-lg border p-5"
      aria-live="polite"
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={st.tone}>{st.label}</Badge>
          {row.category && (
            <Badge tone="neutral">
              {row.categoryColor && (
                <span
                  className="size-2 rounded-full"
                  style={{ background: row.categoryColor }}
                  aria-hidden
                />
              )}
              {row.category}
            </Badge>
          )}
        </div>
        <p className="mt-3 text-2xl font-semibold tracking-tight">{row.name}</p>
        {row.badgeName && <p className="text-fg-subtle text-sm">Crachá: {row.badgeName}</p>}
        {(row.company || row.jobTitle) && (
          <p className="text-fg-muted mt-1 flex items-start gap-1.5 text-base">
            <Building2 className="text-fg-subtle mt-1 size-4 shrink-0" />
            {[row.company, row.jobTitle].filter(Boolean).join(" · ")}
          </p>
        )}
        <dl className="text-fg-muted mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-fg-subtle">Código</dt>
          <dd className="tabular font-mono font-semibold tracking-[0.15em]">{row.shortCode}</dd>
          {row.email && (
            <>
              <dt className="text-fg-subtle">E-mail</dt>
              <dd className="truncate">{row.email}</dd>
            </>
          )}
          {row.phone && (
            <>
              <dt className="text-fg-subtle">Telefone</dt>
              <dd>{row.phone}</dd>
            </>
          )}
          <dt className="text-fg-subtle">Etiquetas</dt>
          <dd>{row.printCount ? `${row.printCount} impressa(s)` : "Nenhuma ainda"}</dd>
        </dl>
      </div>

      {canceled ? (
        <p className="border-danger-border bg-danger-bg text-danger flex gap-2 rounded-md border px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          Inscrição cancelada. Encaminhe à organização.
        </p>
      ) : !canEdit ? (
        <p className="text-fg-subtle text-sm">Seu acesso a este projeto é só de leitura.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {row.checkedInAt ? (
            <div className="border-success-border bg-success-bg text-success flex items-center justify-between gap-3 rounded-md border px-4 py-3">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <BadgeCheck className="size-5" /> Credenciado às {time(row.checkedInAt)}
              </span>
              <Button variant="ghost" size="sm" onClick={onUndo} disabled={busy}>
                <RotateCcw /> Desfazer
              </Button>
            </div>
          ) : (
            <>
              <Button
                size="lg"
                block
                loading={busy}
                onClick={() => onCheckIn(row.printCount === 0)}
              >
                <BadgeCheck />
                {row.printCount === 0 ? "Credenciar e imprimir etiqueta" : "Credenciar"}
              </Button>
              {row.printCount === 0 && (
                <Button variant="secondary" block onClick={() => onCheckIn(false)} disabled={busy}>
                  Só credenciar
                </Button>
              )}
            </>
          )}

          {(row.checkedInAt || row.printCount > 0) && (
            <>
              {askReason && (
                <Field label="Motivo da segunda via" hint="Fica registrado na auditoria.">
                  {(i) => (
                    <Textarea
                      id={i.id}
                      aria-describedby={i.describedBy}
                      autoFocus
                      rows={2}
                      className="min-h-16"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Ex.: etiqueta saiu borrada, nome errado corrigido"
                    />
                  )}
                </Field>
              )}
              <Button
                variant={row.printCount ? "secondary" : "primary"}
                size="lg"
                block
                loading={printing}
                disabled={askReason && !reason.trim()}
                onClick={() => void doPrint()}
              >
                <Printer />
                {row.printCount
                  ? askReason
                    ? "Imprimir segunda via"
                    : "Segunda via da etiqueta"
                  : "Imprimir etiqueta"}
              </Button>
            </>
          )}

          <div className="mt-1 flex flex-wrap gap-2">
            {communication && (
              <Button variant="ghost" size="sm" loading={sending} onClick={() => void send()}>
                <Send /> Enviar crachá digital
              </Button>
            )}
            {face && (
              <Button variant="ghost" size="sm" onClick={() => setFaceOpen(true)}>
                <ScanFace /> Rosto para o totem
              </Button>
            )}
          </div>
          {!communication && (
            <p className="text-fg-subtle text-xs">
              Sem o módulo de Comunicação, informe o código{" "}
              <span className="font-mono">{row.shortCode}</span> à pessoa para usar no totem.
            </p>
          )}
        </div>
      )}

      {face && faceOpen && (
        <FaceEnrollSheet
          open={faceOpen}
          onOpenChange={setFaceOpen}
          row={row}
          tenant={tenant}
          projectId={projectId}
        />
      )}
    </div>
  );
}

function FaceEnrollSheet({
  open,
  onOpenChange,
  row,
  tenant,
  projectId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  row: DeskRow;
  tenant: string;
  projectId: string;
}) {
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<{ createdAt: string; expiresAt: string } | null | undefined>(
    undefined,
  );
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Montado só enquanto aberto: o estado começa limpo a cada abertura
    void faceStatusOf({ tenant, projectId, registrationId: row.id }).then((r) =>
      setStatus(r.ok ? r.data : null),
    );
  }, [tenant, projectId, row.id]);

  async function save(descriptors: number[][]) {
    setSaving(true);
    const r = await deskEnrollFace({
      tenant,
      projectId,
      registrationId: row.id,
      descriptors,
      consent: true,
    });
    setSaving(false);
    setCapturing(false);
    if (!r.ok) return void toast.error(r.error);
    toast.success("Rosto cadastrado para o totem.");
    onOpenChange(false);
  }

  async function remove() {
    const r = await deskRemoveFace({ tenant, projectId, registrationId: row.id });
    if (!r.ok) return void toast.error(r.error);
    toast.success("Cadastro facial apagado.");
    setStatus(null);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Rosto para o totem"
      description={row.name}
    >
      <div className="flex flex-col gap-4">
        {status && (
          <div className="border-border flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm">
            <span>
              Já cadastrado. Apagamos em {new Date(status.expiresAt).toLocaleDateString("pt-BR")}.
            </span>
            <Button variant="danger-ghost" size="sm" onClick={() => void remove()}>
              Apagar
            </Button>
          </div>
        )}
        <div className="border-info-border bg-info-bg rounded-md border px-4 py-3 text-sm">
          <p className="text-info font-semibold">Leia para a pessoa antes de continuar</p>
          <p className="text-fg-muted mt-1">
            A biometria facial é dado sensível. Guardamos só uma assinatura numérica do rosto,
            cifrada — nunca a foto —, usada apenas para o check-in neste evento e apagada
            automaticamente depois. Quem não autorizar usa o QR ou o código.
          </p>
        </div>
        <label className="flex items-start gap-3 text-base">
          <Checkbox
            checked={consent}
            onCheckedChange={(v) => setConsent(v === true)}
            className="mt-0.5"
          />
          <span>A pessoa autorizou o uso da biometria facial para o check-in.</span>
        </label>
        {capturing ? (
          <FaceCapture mode="enroll" paused={saving} onDescriptors={(d) => void save(d)} />
        ) : (
          <Button size="lg" block disabled={!consent} onClick={() => setCapturing(true)}>
            <Camera /> Abrir a câmera
          </Button>
        )}
      </div>
    </Sheet>
  );
}
