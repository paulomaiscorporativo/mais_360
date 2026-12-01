"use client";

import {
  Car,
  Monitor,
  Package,
  Pencil,
  Plus,
  Printer,
  Radio,
  ScanFace,
  Tablet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  RESOURCE_KIND_LABEL,
  RESOURCE_KINDS,
  RESOURCE_STATUS_LABEL,
  RESOURCE_STATUSES,
  type ResourceKind,
  type ResourceStatus,
} from "@mais/core/teams";
import { Badge, Button, EmptyState, Field, Panel } from "@/components/ui";
import { Select } from "@/components/ui/controls";
import { Sheet } from "@/components/ui/overlay";
import { TextField, useRunAction } from "@/components/travel/kit";
import { saveResource } from "../actions";

export type ResourceRow = {
  id: string;
  name: string;
  kind: ResourceKind;
  kindLabel: string;
  identifier: string;
  notes: string;
  status: ResourceStatus;
  statusLabel: string;
  kioskDeviceId: string | null;
  kioskLabel: string;
  bookings: { id: string; project: string; href: string; when: string; now: boolean }[];
};

export const RESOURCE_ICON: Record<ResourceKind, LucideIcon> = {
  VEHICLE: Car,
  TABLET: Tablet,
  PRINTER: Printer,
  RADIO: Radio,
  KIOSK: ScanFace,
  NOTEBOOK: Monitor,
  OTHER: Package,
};

const STATUS_TONE: Record<ResourceStatus, "success" | "warning" | "neutral"> = {
  AVAILABLE: "success",
  MAINTENANCE: "warning",
  RETIRED: "neutral",
};

type Edit = {
  id: string | null;
  name: string;
  kind: ResourceKind;
  identifier: string;
  notes: string;
  status: ResourceStatus;
  kioskDeviceId: string | null;
};

const BLANK: Edit = {
  id: null,
  name: "",
  kind: "VEHICLE",
  identifier: "",
  notes: "",
  status: "AVAILABLE",
  kioskDeviceId: null,
};

export function ResourceList({
  ws,
  rows,
  kiosks,
}: {
  ws: string;
  rows: ResourceRow[];
  kiosks: { id: string; label: string }[];
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const sheet = edit && (
    <ResourceSheet ws={ws} initial={edit} kiosks={kiosks} onClose={() => setEdit(null)} />
  );

  if (!rows.length)
    return (
      <>
        <EmptyState
          icon={<Car />}
          title="Cadastre veículos e equipamentos"
          description="Vans, tablets, impressoras, rádios e totens. Reservados para um projeto, ficam bloqueados para os outros no mesmo período."
          action={
            <Button onClick={() => setEdit(BLANK)}>
              <Plus /> Novo recurso
            </Button>
          }
        />
        {sheet}
      </>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-fg-muted text-sm">
          Reserve recursos na aba <strong className="text-fg font-medium">Escala</strong> de cada
          projeto. Aqui ficam o cadastro e a agenda.
        </p>
        <Button onClick={() => setEdit(BLANK)}>
          <Plus /> Novo recurso
        </Button>
      </div>
      <Panel>
        <ul className="divide-border divide-y">
          {rows.map((r) => {
            const Icon = RESOURCE_ICON[r.kind];
            return (
              <li key={r.id} className="flex gap-4 px-5 py-4">
                <span className="border-border bg-surface-muted text-fg-muted grid size-10 shrink-0 place-items-center rounded-md border">
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    {r.identifier && (
                      <span className="text-fg-subtle font-mono text-xs">{r.identifier}</span>
                    )}
                    <Badge size="sm" tone={STATUS_TONE[r.status]} dot>
                      {r.statusLabel}
                    </Badge>
                  </div>
                  <p className="text-fg-subtle mt-0.5 text-sm">
                    {r.kindLabel}
                    {r.kioskLabel && ` · ${r.kioskLabel}`}
                  </p>
                  {r.bookings.length > 0 ? (
                    <ul className="mt-2 flex flex-col gap-1 text-sm">
                      {r.bookings.map((b) => (
                        <li key={b.id} className="flex flex-wrap items-center gap-x-2">
                          {b.now && (
                            <Badge size="sm" tone="info">
                              Em uso
                            </Badge>
                          )}
                          <Link href={b.href} className="hover:underline">
                            {b.project}
                          </Link>
                          <span className="text-fg-subtle tabular">{b.when}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-fg-faint mt-2 text-sm">Sem reservas à frente.</p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Editar ${r.name}`}
                  onClick={() =>
                    setEdit({
                      id: r.id,
                      name: r.name,
                      kind: r.kind,
                      identifier: r.identifier,
                      notes: r.notes,
                      status: r.status,
                      kioskDeviceId: r.kioskDeviceId,
                    })
                  }
                >
                  <Pencil />
                </Button>
              </li>
            );
          })}
        </ul>
      </Panel>
      {sheet}
    </div>
  );
}

function ResourceSheet({
  ws,
  initial,
  kiosks,
  onClose,
}: {
  ws: string;
  initial: Edit;
  kiosks: { id: string; label: string }[];
  onClose: () => void;
}) {
  const [f, setF] = useState(initial);
  const { run, pending, errors } = useRunAction();
  const set =
    <K extends keyof Edit>(k: K) =>
    (v: Edit[K]) =>
      setF((x) => ({ ...x, [k]: v }));
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={f.id ? "Editar recurso" : "Novo recurso"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={pending}
            onClick={() =>
              run(() => saveResource({ ws, ...f }), {
                success: f.id ? "Recurso atualizado." : "Recurso cadastrado.",
                onSuccess: onClose,
              })
            }
          >
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label="Nome"
          value={f.name}
          onChange={set("name")}
          error={errors.name}
          placeholder="Van 01, Tablet do balcão 3…"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tipo">
            {({ id }) => (
              <Select
                id={id}
                value={f.kind}
                onValueChange={(v) => set("kind")(v as ResourceKind)}
                options={RESOURCE_KINDS.map((k) => ({ value: k, label: RESOURCE_KIND_LABEL[k] }))}
              />
            )}
          </Field>
          <Field label="Situação">
            {({ id }) => (
              <Select
                id={id}
                value={f.status}
                onValueChange={(v) => set("status")(v as ResourceStatus)}
                options={RESOURCE_STATUSES.map((k) => ({
                  value: k,
                  label: RESOURCE_STATUS_LABEL[k],
                }))}
              />
            )}
          </Field>
        </div>
        <TextField
          label="Identificação"
          value={f.identifier}
          onChange={set("identifier")}
          placeholder="Placa, patrimônio ou número de série"
          optional
        />
        {kiosks.length > 0 && (
          <Field
            label="Totem vinculado"
            hint="Do módulo de autoatendimento. Opcional: ajuda a saber qual aparelho foi para qual evento."
            error={errors.kioskDeviceId}
          >
            {({ id }) => (
              <Select
                id={id}
                value={f.kioskDeviceId ?? "none"}
                onValueChange={(v) => set("kioskDeviceId")(v === "none" ? null : v)}
                options={[
                  { value: "none", label: "Nenhum" },
                  ...kiosks.map((k) => ({ value: k.id, label: k.label })),
                ]}
              />
            )}
          </Field>
        )}
        <TextField label="Observações" value={f.notes} onChange={set("notes")} multiline optional />
      </div>
    </Sheet>
  );
}
