"use client";

import { Plus, Search, UserRoundPlus } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { shortDate } from "@mais/core/teams";
import { Avatar, Badge, Button, DataTable, EmptyState, Input, type Column } from "@/components/ui";
import { Select } from "@/components/ui/controls";
import {
  BLANK_MEMBER,
  CrewMemberSheet,
} from "@/components/teams/crew-member-sheet";

export type CrewRow = {
  id: string;
  name: string;
  contact: string;
  kind: string;
  skills: string[];
  owner: string;
  mine: boolean;
  active: boolean;
  upcoming: number;
  absentUntil: string | null;
};

const SITUATIONS = [
  { value: "ativos", label: "Ativos" },
  { value: "inativos", label: "Inativos" },
  { value: "todos", label: "Todos" },
];

export function CrewDirectory({
  ws,
  rows,
  skills,
  filters,
  isAdmin,
  managers,
}: {
  ws: string;
  rows: CrewRow[];
  skills: string[];
  filters: { q: string; funcao: string; situacao: string };
  isAdmin: boolean;
  managers: { userId: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(filters.q);
  const [creating, setCreating] = useState(false);
  const filtered = !!(filters.q || filters.funcao || filters.situacao !== "ativos");

  function go(next: Partial<typeof filters>) {
    const p = new URLSearchParams();
    const all = { ...filters, q, ...next };
    if (all.q) p.set("q", all.q);
    if (all.funcao) p.set("funcao", all.funcao);
    if (all.situacao !== "ativos") p.set("situacao", all.situacao);
    router.push(`${pathname}${p.size ? `?${p}` : ""}`);
  }

  const columns: Column<CrewRow>[] = [
    {
      key: "name",
      header: "Pessoa",
      mobile: "primary",
      cell: (r) => (
        <span className="flex items-center gap-3">
          <Avatar name={r.name} size="sm" />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="truncate font-medium">{r.name}</span>
              {!r.active && (
                <Badge size="sm" tone="neutral">
                  Inativo
                </Badge>
              )}
            </span>
            <span className="text-fg-subtle block truncate text-sm">{r.contact}</span>
          </span>
        </span>
      ),
    },
    {
      key: "skills",
      header: "Funções",
      mobile: "secondary",
      cell: (r) =>
        r.skills.length ? (
          <span className="text-fg-muted text-sm">
            {r.skills.slice(0, 3).join(" · ")}
            {r.skills.length > 3 && ` +${r.skills.length - 3}`}
          </span>
        ) : (
          <span className="text-fg-faint text-sm">Sem funções</span>
        ),
    },
    {
      key: "kind",
      header: "Vínculo",
      mobile: "desktopOnly",
      cell: (r) => <span className="text-fg-muted text-sm">{r.kind}</span>,
    },
    {
      key: "owner",
      header: "Responsável",
      mobile: "desktopOnly",
      cell: (r) =>
        r.owner ? (
          <span className="text-fg-muted text-sm">
            {r.owner}
            {!r.mine && <span className="text-fg-subtle"> · empréstimo</span>}
          </span>
        ) : (
          <span className="text-fg-faint text-sm">Livre</span>
        ),
    },
    {
      key: "status",
      header: "Agora",
      mobile: "meta",
      align: "right",
      cell: (r) =>
        r.absentUntil ? (
          <Badge tone="warning" size="sm">
            Afastado até {shortDate(r.absentUntil)}
          </Badge>
        ) : r.upcoming ? (
          <span className="tabular text-fg-muted text-sm">
            {r.upcoming} {r.upcoming === 1 ? "turno" : "turnos"} à frente
          </span>
        ) : (
          <span className="text-fg-subtle text-sm">Sem escala</span>
        ),
    },
  ];

  const sheet = creating && (
    <CrewMemberSheet
      ws={ws}
      initial={BLANK_MEMBER}
      managers={managers}
      canChooseOwner={isAdmin}
      onClose={() => setCreating(false)}
    />
  );

  if (!rows.length && !filtered)
    return (
      <>
        <EmptyState
          icon={<UserRoundPlus />}
          title="Monte o banco da sua equipe"
          description="Cadastre fixos e freelancers uma vez e escale nos eventos de todos os clientes. A pessoa confirma pelo celular, sem senha."
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus /> Adicionar pessoa
            </Button>
          }
        />
        {sheet}
      </>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <form
          role="search"
          className="flex-1 md:max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q });
          }}
        >
          <Input
            aria-label="Buscar por nome, e-mail, cidade ou função"
            placeholder="Buscar por nome, contato ou função"
            leading={<Search />}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </form>
        <div className="grid grid-cols-2 gap-2 md:flex">
          <Select
            aria-label="Função"
            className="md:w-48"
            value={filters.funcao || "all"}
            onValueChange={(v) => go({ funcao: v === "all" ? "" : v })}
            options={[
              { value: "all", label: "Todas as funções" },
              ...skills.map((s) => ({ value: s, label: s })),
            ]}
          />
          <Select
            aria-label="Situação"
            className="md:w-36"
            value={filters.situacao}
            onValueChange={(v) => go({ situacao: v })}
            options={SITUATIONS}
          />
        </div>
        <Button className="md:ml-auto" onClick={() => setCreating(true)}>
          <Plus /> Adicionar pessoa
        </Button>
      </div>

      {rows.length ? (
        <>
          <p className="text-fg-subtle text-sm">
            <span className="tabular text-fg font-medium">{rows.length}</span>{" "}
            {rows.length === 1 ? "pessoa" : "pessoas"}
          </p>
          <DataTable
            caption="Equipe do assinante"
            rows={rows}
            columns={columns}
            rowKey={(r) => r.id}
            rowHref={(r) => `/console/${ws}/equipes/${r.id}`}
          />
        </>
      ) : (
        <EmptyState
          icon={<Search />}
          title="Ninguém com esses filtros"
          description="Tente outro nome ou função, ou veja também os inativos."
          action={
            <Button variant="secondary" onClick={() => router.push(pathname)}>
              Limpar filtros
            </Button>
          }
        />
      )}
      {sheet}
    </div>
  );
}
