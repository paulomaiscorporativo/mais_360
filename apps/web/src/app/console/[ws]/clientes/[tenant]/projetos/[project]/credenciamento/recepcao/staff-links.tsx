"use client";

import { Copy, Download, Link2, Plus, ShieldOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { STAFF_LINK_STATE_LABEL, type StaffLinkState } from "@mais/core/accreditation";
import { Badge, Button, EmptyState, Field, Input } from "@/components/ui";
import { Select, Switch } from "@/components/ui/controls";
import { ConfirmDialog, Sheet } from "@/components/ui/overlay";
import { toast } from "@/components/ui/toast";
import { createStaffLink, revokeStaffLink } from "../actions";

type Link = {
  id: string;
  label: string;
  state: StaffLinkState;
  allowCheckIn: boolean;
  allowExport: boolean;
  expiresAt: string;
  lastUsedAt: string | null;
  useCount: number;
  createdBy: string;
};

const TONE: Record<StaffLinkState, "success" | "neutral" | "danger"> = {
  ACTIVE: "success",
  EXPIRED: "neutral",
  REVOKED: "danger",
};

const DURATIONS = [
  { value: "6", label: "6 horas" },
  { value: "12", label: "12 horas" },
  { value: "24", label: "1 dia" },
  { value: "72", label: "3 dias" },
  { value: "168", label: "1 semana" },
];

/**
 * Links da lista de credenciamento para a equipe da recepção (sem login):
 * o endereço aparece uma única vez, expira sozinho e pode ser revogado.
 */
export function StaffLinks({
  tenant,
  projectId,
  canEdit,
  timeZone,
  exportHref,
  links,
}: {
  tenant: string;
  projectId: string;
  canEdit: boolean;
  timeZone: string;
  exportHref: string;
  links: Link[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [label, setLabel] = useState("Recepção");
  const [hours, setHours] = useState("24");
  const [allowCheckIn, setAllowCheckIn] = useState(true);
  const [allowExport, setAllowExport] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Link | null>(null);
  const [pending, start] = useTransition();

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(new Date(iso));

  function create() {
    start(async () => {
      const r = await createStaffLink({
        tenant,
        projectId,
        label,
        hours: Number(hours),
        allowCheckIn,
        allowExport,
      });
      if (!r.ok) return setError(r.fieldErrors?.label ?? r.error);
      setError(null);
      setCreated(r.data.url);
      router.refresh();
    });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o endereço e copie manualmente.");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold">Lista para a equipe da recepção</h2>
          <p className="text-fg-muted mt-1 text-base">
            Um link sem login para a equipe terceirizada buscar convidados, ver a situação do
            convite e, se você permitir, fazer o check-in. O link expira sozinho e você pode
            revogá-lo a qualquer momento.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" asChild>
            <a href={exportHref}>
              <Download /> Baixar Excel
            </a>
          </Button>
          {canEdit && (
            <Button
              onClick={() => {
                setCreated(null);
                setOpen(true);
              }}
            >
              <Plus /> Novo link
            </Button>
          )}
        </div>
      </div>

      {links.length === 0 ? (
        <EmptyState
          icon={<Link2 />}
          title="Nenhum link criado ainda"
          description="Crie um link para cada equipe ou entrada. Ele vale só pelo tempo que você escolher."
          action={
            canEdit ? (
              <Button onClick={() => setOpen(true)}>
                <Plus /> Criar o primeiro link
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="border-border bg-surface divide-border divide-y rounded-lg border">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-medium">
                  {l.label}
                  <Badge tone={TONE[l.state]} size="sm">
                    {STAFF_LINK_STATE_LABEL[l.state]}
                  </Badge>
                </p>
                <p className="text-fg-subtle text-sm">
                  {l.state === "ACTIVE" ? "Vale até" : "Venceu em"} {fmt(l.expiresAt)} ·{" "}
                  {[l.allowCheckIn && "check-in", l.allowExport && "Excel"]
                    .filter(Boolean)
                    .join(" e ") || "só consulta"}{" "}
                  ·{" "}
                  {l.useCount
                    ? `${l.useCount} acesso(s), último ${fmt(l.lastUsedAt!)}`
                    : "sem acessos"}
                </p>
              </div>
              {canEdit && l.state === "ACTIVE" && (
                <Button variant="danger-ghost" size="sm" onClick={() => setRevoking(l)}>
                  <ShieldOff /> Revogar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Sheet
        open={open}
        onOpenChange={setOpen}
        title={created ? "Link criado" : "Novo link da recepção"}
        description={
          created
            ? "Copie agora: por segurança, o endereço completo não aparece de novo."
            : "Quem tiver o link acessa a lista deste projeto até ele vencer."
        }
        footer={
          created ? (
            <Button onClick={() => setOpen(false)}>Concluir</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button loading={pending} onClick={create}>
                Criar link
              </Button>
            </>
          )
        }
      >
        {created ? (
          <div className="flex flex-col gap-3">
            <Input
              readOnly
              value={created}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Endereço do link"
            />
            <Button variant="secondary" onClick={() => void copy(created)}>
              <Copy /> Copiar link
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <Field
              label="Nome"
              hint="Para você reconhecer depois. Ex.: Recepção — entrada principal."
              error={error}
            >
              {(i) => (
                <Input
                  id={i.id}
                  aria-describedby={i.describedBy}
                  aria-invalid={i.invalid || undefined}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  maxLength={80}
                />
              )}
            </Field>
            <Field label="Validade">
              {(i) => (
                <Select id={i.id} value={hours} onValueChange={setHours} options={DURATIONS} />
              )}
            </Field>
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">Permitir check-in</span>
                <span className="text-fg-subtle text-xs">A equipe marca a chegada pela lista.</span>
              </span>
              <Switch checked={allowCheckIn} onCheckedChange={setAllowCheckIn} />
            </label>
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">Permitir baixar o Excel</span>
                <span className="text-fg-subtle text-xs">A planilha contém e-mail e telefone.</span>
              </span>
              <Switch checked={allowExport} onCheckedChange={setAllowExport} />
            </label>
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={`Revogar “${revoking?.label ?? ""}”?`}
        description="Quem estiver com a lista aberta perde o acesso na próxima ação. Não dá para desfazer."
        confirmLabel="Revogar link"
        tone="danger"
        loading={pending}
        onConfirm={() =>
          start(async () => {
            if (!revoking) return;
            const r = await revokeStaffLink({ tenant, projectId, id: revoking.id });
            if (!r.ok) return void toast.error(r.error);
            toast.success("Link revogado.");
            setRevoking(null);
            router.refresh();
          })
        }
      />
    </div>
  );
}
