"use client";

import {
  AlertTriangle,
  BellRing,
  CalendarPlus,
  Check,
  Download,
  LogIn,
  LogOut,
  Megaphone,
  MoreHorizontal,
  Pencil,
  Plus,
  ScanLine,
  Send,
  Trash2,
  Truck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { AssignmentStatus, Availability } from "@mais/core/teams";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Notice,
  Panel,
  PanelHeader,
} from "@/components/ui";
import { Select, Switch } from "@/components/ui/controls";
import {
  ConfirmDialog,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Sheet,
} from "@/components/ui/overlay";
import { toast } from "@/components/ui/toast";
import { TextField, useRunAction } from "@/components/travel/kit";
import { STATUS_TONE } from "@/components/teams/status";
import { cn } from "@/lib/cn";
import {
  addToStaffing,
  bookResource,
  cancelBooking,
  cancelShift,
  deleteStaffNotice,
  postStaffNotice,
  registerCheck,
  saveShiftAction,
  saveStaffingSettings,
  scanCrewBadge,
  sendInvites,
  setAssignmentStatus,
  updateAssignment,
} from "./actions";

export type StaffingData = {
  ws: string;
  tenant: string;
  projectSlug: string;
  projectId: string;
  canEdit: boolean;
  tzLabel: string;
  communication: boolean;
  documents: boolean;
  areaUrl: string;
  defaultDate: string;
  settings: { reminderDayBefore: boolean; reminderHoursBefore: number };
  assignments: {
    id: string;
    memberId: string;
    name: string;
    contact: string;
    role: string;
    notes: string;
    status: AssignmentStatus;
    statusLabel: string;
    declineReason: string;
    checkinCode: string;
    shifts: CheckinShift[];
  }[];
  notices: {
    id: string;
    title: string;
    body: string;
    author: string;
    when: string;
    target: string;
  }[];
  bookings: {
    id: string;
    resource: string;
    kind: string;
    kindLabel: string;
    identifier: string;
    when: string;
    notes: string;
  }[];
  resources: { id: string; label: string; kindLabel: string; maintenance: boolean }[];
  candidates: {
    id: string;
    name: string;
    skills: string[];
    availability: Availability | null;
    availabilityLabel: string;
    needsLoan: boolean;
    owner: string;
  }[];
};

type Assignment = StaffingData["assignments"][number];
type CheckinShift = {
  id: string;
  date: string;
  start: string;
  end: string;
  label: string;
  location: string;
  meetingPoint: string;
  notes: string;
  checkIn: string | null;
  checkOut: string | null;
  action: "CHECK_IN" | "CHECK_OUT" | "DONE";
  checkable: boolean;
  past: boolean;
};
type ShiftEdit = {
  assignmentId: string;
  name: string;
  id: string | null;
  date: string;
  start: string;
  end: string;
  location: string;
  meetingPoint: string;
  notes: string;
};

const AVAIL_TONE: Record<Availability, "success" | "warning" | "danger" | "neutral"> = {
  AVAILABLE: "success",
  BUSY: "danger",
  ABSENT: "warning",
  INACTIVE: "neutral",
};

export function Staffing({ data }: { data: StaffingData }) {
  const ctx = { tenant: data.tenant, projectId: data.projectId };
  const [adding, setAdding] = useState(false);
  const [shift, setShift] = useState<ShiftEdit | null>(null);
  const [notice, setNotice] = useState<{ assignmentId: string | null; name: string } | null>(null);
  const [booking, setBooking] = useState(false);
  const [role, setRole] = useState<Assignment | null>(null);
  const [remove, setRemove] = useState<Assignment | null>(null);
  const { run, pending } = useRunAction();

  const counts = useMemo(() => {
    const c = { total: 0, ACCEPTED: 0, PENDING: 0, DECLINED: 0, shifts: 0 };
    for (const a of data.assignments) {
      if (a.status === "CANCELED") continue;
      c.total += 1;
      if (a.status !== "DECLINED") c.shifts += a.shifts.length;
      if (a.status in c) c[a.status as "ACCEPTED" | "PENDING" | "DECLINED"] += 1;
    }
    return c;
  }, [data.assignments]);

  const active = data.assignments.filter((a) => a.status !== "CANCELED");
  const removed = data.assignments.filter((a) => a.status === "CANCELED");
  const pendingWithShifts = data.assignments.filter(
    (a) => a.status === "PENDING" && a.shifts.length,
  );

  const exportHref = (formato: string) =>
    `/console/${data.ws}/clientes/${data.tenant}/projetos/${data.projectSlug}/escala/exportar?formato=${formato}`;

  const newShift = (a: Assignment) => {
    const last = a.shifts.at(-1);
    setShift({
      assignmentId: a.id,
      name: a.name,
      id: null,
      date: last?.date ?? data.defaultDate,
      start: last?.start ?? "08:00",
      end: last?.end ?? "17:00",
      location: last?.location ?? "",
      meetingPoint: last?.meetingPoint ?? "",
      notes: "",
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {!data.communication && data.canEdit && (
        <Notice tone="info" icon={<BellRing />} title="Avisos ficam na área do colaborador">
          A Comunicação não está ativa neste cliente, então ninguém recebe e-mail ou WhatsApp da
          escala. Cada pessoa vê convites, turnos e avisos em{" "}
          <span className="text-fg font-mono text-xs break-all">{data.areaUrl}</span>.
        </Notice>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <dl className="border-border bg-border grid grid-cols-2 gap-px overflow-hidden rounded-md border sm:grid-cols-4">
          <Kpi label="Na escala" value={counts.total} />
          <Kpi label="Confirmados" value={counts.ACCEPTED} tone="success" />
          <Kpi label="Aguardando" value={counts.PENDING} tone="warning" />
          <Kpi label="Turnos" value={counts.shifts} />
        </dl>
        <div className="flex flex-wrap gap-2">
          {data.canEdit && (
            <Button onClick={() => setAdding(true)}>
              <UserPlus /> Adicionar à escala
            </Button>
          )}
          {data.canEdit && pendingWithShifts.length > 0 && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(() => sendInvites(ctx), {
                  onSuccess: (r) =>
                    r.communication
                      ? toast.success(
                          r.queued
                            ? `Convite enviado a ${r.people} ${r.people === 1 ? "pessoa" : "pessoas"}.`
                            : "Todos já tinham recebido este convite.",
                        )
                      : toast.info("Sem Comunicação ativa: o convite está na área de cada pessoa."),
                })
              }
            >
              <Send /> Enviar convites ({pendingWithShifts.length})
            </Button>
          )}
          {data.assignments.length > 0 && (
            <Menu>
              <MenuTrigger asChild>
                <Button variant="secondary">
                  <Download /> Exportar
                </Button>
              </MenuTrigger>
              <MenuContent>
                <MenuItem asChild>
                  <a href={exportHref("csv")}>Planilha CSV</a>
                </MenuItem>
                {data.documents ? (
                  <>
                    <MenuItem asChild>
                      <a href={exportHref("xlsx")}>Excel (.xlsx)</a>
                    </MenuItem>
                    <MenuItem asChild>
                      <a href={exportHref("pdf")} target="_blank" rel="noreferrer">
                        Imprimir ou salvar em PDF
                      </a>
                    </MenuItem>
                  </>
                ) : (
                  <p className="text-fg-subtle max-w-56 px-2.5 py-2 text-xs">
                    Excel e PDF chegam com o módulo Vouchers e documentos.
                  </p>
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label="Pessoas na escala" className="flex min-w-0 flex-col gap-3">
          {active.length === 0 ? (
            <EmptyState
              icon={<Users />}
              title="Monte a equipe deste projeto"
              description="Escolha pessoas do banco de equipe, defina a função e os turnos. Conflitos com outros eventos, férias e afastamentos aparecem na hora."
              action={
                data.canEdit && (
                  <Button onClick={() => setAdding(true)}>
                    <UserPlus /> Adicionar à escala
                  </Button>
                )
              }
            />
          ) : (
            active.map((a) => (
              <AssignmentCard
                key={a.id}
                a={a}
                canEdit={data.canEdit}
                pending={pending}
                onShift={() => newShift(a)}
                onEditShift={(s) =>
                  setShift({
                    assignmentId: a.id,
                    name: a.name,
                    id: s.id,
                    date: s.date,
                    start: s.start,
                    end: s.end,
                    location: s.location,
                    meetingPoint: s.meetingPoint,
                    notes: s.notes,
                  })
                }
                onCancelShift={(id) =>
                  run(() => cancelShift({ ...ctx, id }), { success: "Turno cancelado." })
                }
                onCheck={(shiftId) =>
                  run(() => registerCheck({ ...ctx, shiftId }), {
                    onSuccess: (r) =>
                      toast.success(
                        `${r.name}: ${r.action === "CHECK_IN" ? "chegada" : "saída"} registrada.`,
                      ),
                  })
                }
                onStatus={(to, label) =>
                  run(() => setAssignmentStatus({ ...ctx, id: a.id, to }), { success: label })
                }
                onRole={() => setRole(a)}
                onNotice={() => setNotice({ assignmentId: a.id, name: a.name })}
                onRemove={() => setRemove(a)}
              />
            ))
          )}
          {removed.length > 0 && (
            <details className="text-sm">
              <summary className="text-fg-subtle cursor-pointer py-2">
                Retirados da escala ({removed.length})
              </summary>
              <ul className="border-border bg-surface divide-border divide-y rounded-md border">
                {removed.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="flex-1">
                      {a.name} <span className="text-fg-subtle">· {a.role}</span>
                    </span>
                    {data.canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() =>
                          run(() => setAssignmentStatus({ ...ctx, id: a.id, to: "PENDING" }), {
                            success: `${a.name} voltou para a escala.`,
                          })
                        }
                      >
                        Reconvidar
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>

        <aside className="flex flex-col gap-6">
          {data.canEdit && active.length > 0 && <ScanBox ctx={ctx} />}
          <Panel>
            <PanelHeader
              title="Avisos à equipe"
              description={
                data.communication
                  ? "Vão por e-mail e WhatsApp e ficam na área de cada pessoa."
                  : "Ficam na área de cada pessoa."
              }
              actions={
                data.canEdit &&
                active.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setNotice({ assignmentId: null, name: "" })}
                  >
                    <Megaphone /> Novo
                  </Button>
                )
              }
            />
            {data.notices.length ? (
              <ul className="divide-border divide-y">
                {data.notices.map((n) => (
                  <li key={n.id} className="px-5 py-3">
                    <div className="flex items-start gap-2">
                      <p className="min-w-0 flex-1 text-sm font-medium">{n.title}</p>
                      {data.canEdit && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Excluir aviso ${n.title}`}
                          disabled={pending}
                          onClick={() =>
                            run(() => deleteStaffNotice({ ...ctx, id: n.id }), {
                              success: "Aviso excluído.",
                            })
                          }
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                    <p className="text-fg-muted mt-0.5 line-clamp-3 text-sm whitespace-pre-line">
                      {n.body}
                    </p>
                    <p className="text-fg-subtle mt-1 text-xs">
                      {n.target} · {n.when}
                      {n.author && ` · ${n.author}`}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-fg-subtle px-5 py-4 text-sm">
                Ponto de encontro, uniforme, contato do coordenador: publique aqui.
              </p>
            )}
          </Panel>

          <Panel>
            <PanelHeader
              title="Recursos"
              description="Veículos e equipamentos reservados para este projeto."
              actions={
                data.canEdit &&
                data.resources.length > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => setBooking(true)}>
                    <Truck /> Reservar
                  </Button>
                )
              }
            />
            {data.bookings.length ? (
              <ul className="divide-border divide-y">
                {data.bookings.map((b) => (
                  <li key={b.id} className="flex items-start gap-2 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">
                        {b.resource}{" "}
                        <span className="text-fg-subtle font-normal">· {b.kindLabel}</span>
                      </p>
                      <p className="text-fg-subtle tabular text-xs">{b.when}</p>
                      {b.notes && <p className="text-fg-muted text-xs">{b.notes}</p>}
                    </div>
                    {data.canEdit && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Cancelar reserva de ${b.resource}`}
                        disabled={pending}
                        onClick={() =>
                          run(() => cancelBooking({ ...ctx, id: b.id }), {
                            success: "Reserva cancelada.",
                          })
                        }
                      >
                        <X />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-fg-subtle px-5 py-4 text-sm">
                {data.canEdit && !data.resources.length ? (
                  <>
                    Cadastre vans, tablets e rádios em{" "}
                    <Link
                      className="text-brand-text hover:underline"
                      href={`/console/${data.ws}/equipes/recursos`}
                    >
                      Recursos
                    </Link>{" "}
                    para reservar aqui.
                  </>
                ) : (
                  "Nenhum recurso reservado."
                )}
              </p>
            )}
          </Panel>

          {data.canEdit && (
            <ReminderSettings
              ctx={ctx}
              initial={data.settings}
              communication={data.communication}
            />
          )}
        </aside>
      </div>

      {adding && (
        <AddPersonSheet
          ctx={ctx}
          candidates={data.candidates}
          ws={data.ws}
          onClose={() => setAdding(false)}
        />
      )}
      {shift && (
        <ShiftSheet
          ctx={ctx}
          initial={shift}
          tzLabel={data.tzLabel}
          onClose={() => setShift(null)}
        />
      )}
      {notice && (
        <NoticeSheet
          ctx={ctx}
          target={notice}
          communication={data.communication}
          onClose={() => setNotice(null)}
        />
      )}
      {booking && (
        <BookingSheet
          ctx={ctx}
          resources={data.resources}
          defaultDate={data.defaultDate}
          onClose={() => setBooking(false)}
        />
      )}
      {role && <RoleSheet ctx={ctx} a={role} onClose={() => setRole(null)} />}
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => !o && setRemove(null)}
        title={`Retirar ${remove?.name} da escala?`}
        description="Os turnos deixam de ocupar a pessoa e ela é avisada (se a Comunicação estiver ativa). Dá para reconvidar depois."
        confirmLabel="Retirar"
        tone="danger"
        loading={pending}
        onConfirm={() =>
          remove &&
          run(() => setAssignmentStatus({ ...ctx, id: remove.id, to: "CANCELED" }), {
            success: `${remove.name} foi retirado da escala.`,
            onSuccess: () => setRemove(null),
          })
        }
      />
    </div>
  );
}

function Kpi({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "success" | "warning";
}) {
  return (
    <div className="bg-surface min-w-28 px-4 py-3">
      <dt className="text-fg-subtle text-xs font-medium">{label}</dt>
      <dd
        className={cn(
          "tabular mt-0.5 text-xl font-semibold tracking-tight",
          tone === "success" && value > 0 && "text-success",
          tone === "warning" && value > 0 && "text-warning",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function AssignmentCard({
  a,
  canEdit,
  pending,
  onShift,
  onEditShift,
  onCancelShift,
  onCheck,
  onStatus,
  onRole,
  onNotice,
  onRemove,
}: {
  a: Assignment;
  canEdit: boolean;
  pending: boolean;
  onShift: () => void;
  onEditShift: (s: CheckinShift) => void;
  onCancelShift: (id: string) => void;
  onCheck: (id: string) => void;
  onStatus: (to: AssignmentStatus, label: string) => void;
  onRole: () => void;
  onNotice: () => void;
  onRemove: () => void;
}) {
  const declined = a.status === "DECLINED";
  return (
    <Panel className={cn(declined && "opacity-80")}>
      <div className="flex items-start gap-3 px-4 pt-4 sm:px-5">
        <Avatar name={a.name} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{a.name}</span>
            <Badge size="sm" tone={STATUS_TONE[a.status]} dot>
              {a.statusLabel}
            </Badge>
          </div>
          <p className="text-fg-muted text-sm">{a.role}</p>
          {a.contact && <p className="text-fg-subtle truncate text-xs">{a.contact}</p>}
          {declined && a.declineReason && (
            <p className="text-danger mt-1 text-sm">Motivo: {a.declineReason}</p>
          )}
          {a.notes && <p className="text-fg-subtle mt-1 text-sm">{a.notes}</p>}
        </div>
        {canEdit && (
          <Menu>
            <MenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Ações para ${a.name}`}>
                <MoreHorizontal />
              </Button>
            </MenuTrigger>
            <MenuContent>
              <MenuItem onSelect={onRole}>
                <Pencil /> Função e observações
              </MenuItem>
              <MenuItem onSelect={onNotice}>
                <Megaphone /> Aviso só para esta pessoa
              </MenuItem>
              <MenuSeparator />
              {a.status === "PENDING" && (
                <MenuItem onSelect={() => onStatus("ACCEPTED", "Confirmação registrada.")}>
                  <Check /> Registrar confirmação (por telefone)
                </MenuItem>
              )}
              {(a.status === "PENDING" || a.status === "ACCEPTED") && (
                <MenuItem onSelect={() => onStatus("DECLINED", "Recusa registrada.")}>
                  <X /> Registrar recusa
                </MenuItem>
              )}
              {a.status === "ACCEPTED" && (
                <MenuItem onSelect={() => onStatus("PENDING", "A pessoa vai reconfirmar.")}>
                  <BellRing /> Pedir reconfirmação
                </MenuItem>
              )}
              {a.status === "DECLINED" && (
                <MenuItem onSelect={() => onStatus("PENDING", "Convite reaberto.")}>
                  <Send /> Reconvidar
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem tone="danger" onSelect={onRemove}>
                <Trash2 /> Retirar da escala
              </MenuItem>
            </MenuContent>
          </Menu>
        )}
      </div>

      <div className="px-4 pt-3 pb-4 sm:px-5">
        {a.shifts.length ? (
          <ul className="border-border divide-border divide-y rounded-md border">
            {a.shifts.map((s) => (
              <li
                key={s.id}
                className={cn(
                  "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5",
                  s.past && "bg-surface-muted/50",
                )}
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="tabular text-sm font-medium">{s.label}</p>
                  {(s.location || s.meetingPoint) && (
                    <p className="text-fg-subtle truncate text-xs">
                      {[s.location, s.meetingPoint && `Encontro: ${s.meetingPoint}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  {(s.checkIn || s.checkOut) && (
                    <p className="text-success tabular text-xs">
                      Chegou {s.checkIn}
                      {s.checkOut && ` · saiu ${s.checkOut}`}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1">
                    {!declined && s.checkable && s.action !== "DONE" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => onCheck(s.id)}
                      >
                        {s.action === "CHECK_IN" ? <LogIn /> : <LogOut />}
                        {s.action === "CHECK_IN" ? "Chegada" : "Saída"}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Editar turno ${s.label}`}
                      onClick={() => onEditShift(s)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Cancelar turno ${s.label}`}
                      disabled={pending}
                      onClick={() => onCancelShift(s.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-subtle text-sm">Sem turnos ainda.</p>
        )}
        {canEdit && !declined && (
          <Button variant="ghost" size="sm" className="mt-2" onClick={onShift}>
            <CalendarPlus /> Adicionar turno
          </Button>
        )}
      </div>
    </Panel>
  );
}

type Ctx = { tenant: string; projectId: string };

function AddPersonSheet({
  ctx,
  ws,
  candidates,
  onClose,
}: {
  ctx: Ctx;
  ws: string;
  candidates: StaffingData["candidates"];
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<StaffingData["candidates"][number] | null>(null);
  const [role, setRole] = useState("");
  const { run, pending, errors } = useRunAction();
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const list = candidates.filter(
    (c) => !q || fold(`${c.name} ${c.skills.join(" ")}`).includes(fold(q)),
  );

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={picked ? `Escalar ${picked.name.split(" ")[0]}` : "Adicionar à escala"}
      description={
        picked
          ? "Defina a função; os turnos vêm em seguida."
          : "Disponibilidade calculada no período do projeto."
      }
      footer={
        picked ? (
          <>
            <Button variant="secondary" onClick={() => setPicked(null)}>
              Voltar
            </Button>
            <Button
              loading={pending}
              disabled={picked.needsLoan}
              onClick={() =>
                run(() => addToStaffing({ ...ctx, crewMemberId: picked.id, role, notes: "" }), {
                  success: `${picked.name} está na escala. Agora adicione os turnos.`,
                  onSuccess: onClose,
                })
              }
            >
              <Plus /> Adicionar
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
        )
      }
    >
      {picked ? (
        <div className="flex flex-col gap-4">
          {picked.needsLoan && (
            <Notice
              tone="warning"
              icon={<AlertTriangle />}
              title={`${picked.name} é da equipe de ${picked.owner}`}
            >
              Peça um empréstimo para o período antes de escalar.{" "}
              <Link
                className="text-brand-text font-medium hover:underline"
                href={`/console/${ws}/equipes/${picked.id}`}
              >
                Pedir empréstimo
              </Link>
            </Notice>
          )}
          {picked.availability && picked.availability !== "AVAILABLE" && (
            <Notice tone="warning" icon={<AlertTriangle />}>
              {picked.availabilityLabel} em parte do período. Os conflitos são conferidos turno a
              turno.
            </Notice>
          )}
          <TextField
            label="Função neste projeto"
            value={role}
            onChange={setRole}
            error={errors.role}
            placeholder={picked.skills[0] ?? "Recepção"}
            list="staffing-roles"
          />
          <datalist id="staffing-roles">
            {picked.skills.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          {picked.skills.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {picked.skills.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setRole(s)}
                  className={cn(
                    "border-border-strong hover:bg-hover h-7 rounded-full border px-2.5 text-sm",
                    role === s && "border-brand bg-brand-subtle text-brand-subtle-fg",
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Input
            aria-label="Buscar pessoa ou função"
            placeholder="Buscar por nome ou função"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          {candidates.length === 0 ? (
            <p className="text-fg-subtle py-6 text-center text-sm">
              Todo o banco de equipe ativo já está aqui.{" "}
              <Link className="text-brand-text hover:underline" href={`/console/${ws}/equipes`}>
                Cadastrar mais pessoas
              </Link>
            </p>
          ) : (
            <ul className="border-border divide-border divide-y rounded-md border">
              {list.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPicked(c);
                      setRole(c.skills[0] ?? "");
                    }}
                    className="hover:bg-hover flex w-full items-center gap-3 px-3 py-2.5 text-left"
                  >
                    <Avatar name={c.name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.name}</span>
                      <span className="text-fg-subtle block truncate text-xs">
                        {c.skills.join(" · ") || "Sem funções"}
                        {c.needsLoan && ` · equipe de ${c.owner}`}
                      </span>
                    </span>
                    {c.availability && (
                      <Badge size="sm" tone={AVAIL_TONE[c.availability]}>
                        {c.availabilityLabel}
                      </Badge>
                    )}
                  </button>
                </li>
              ))}
              {!list.length && (
                <li className="text-fg-subtle px-3 py-6 text-center text-sm">
                  Ninguém com esse nome ou função.
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  );
}

function ShiftSheet({
  ctx,
  initial,
  tzLabel,
  onClose,
}: {
  ctx: Ctx;
  initial: ShiftEdit;
  tzLabel: string;
  onClose: () => void;
}) {
  const [f, setF] = useState(initial);
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const { run, pending, errors } = useRunAction();
  const set =
    <K extends keyof ShiftEdit>(k: K) =>
    (v: ShiftEdit[K]) =>
      setF((x) => ({ ...x, [k]: v }));
  const overnight = f.end && f.start && f.end <= f.start;

  const save = (acknowledge: boolean) =>
    run(() => saveShiftAction({ ...ctx, ...f, acknowledge }), {
      onSuccess: (r) => {
        if (r.status === "CONFIRM") {
          setWarnings(r.warnings);
          return;
        }
        setWarnings(null);
        toast.success(
          r.reconfirm
            ? `Turno salvo. ${f.name.split(" ")[0]} vai precisar reconfirmar.`
            : "Turno salvo.",
        );
        onClose();
      },
    });

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={f.id ? "Editar turno" : "Novo turno"}
      description={`${f.name} · horários no fuso do projeto (${tzLabel}).`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={pending} onClick={() => save(false)}>
            Salvar turno
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label="Data"
          type="date"
          value={f.date}
          onChange={set("date")}
          error={errors.date}
        />
        <div className="grid grid-cols-2 gap-4">
          <TextField
            label="Início"
            type="time"
            value={f.start}
            onChange={set("start")}
            error={errors.start}
          />
          <TextField
            label="Fim"
            type="time"
            value={f.end}
            onChange={set("end")}
            error={errors.end}
            hint={overnight ? "Termina no dia seguinte." : undefined}
          />
        </div>
        <TextField
          label="Local"
          value={f.location}
          onChange={set("location")}
          placeholder="Pavilhão A, recepção"
          optional
        />
        <TextField
          label="Ponto de encontro"
          value={f.meetingPoint}
          onChange={set("meetingPoint")}
          placeholder="Portão 3, 30 min antes"
          optional
        />
        <TextField label="Observações" value={f.notes} onChange={set("notes")} multiline optional />
      </div>
      <ConfirmDialog
        open={!!warnings}
        onOpenChange={(o) => !o && setWarnings(null)}
        title="Confirme antes de salvar"
        description="Há avisos sobre este turno. Salvar mesmo assim fica registrado no histórico."
        confirmLabel="Salvar mesmo assim"
        loading={pending}
        onConfirm={() => save(true)}
      >
        <ul className="flex flex-col gap-2">
          {warnings?.map((w, i) => (
            <li key={i} className="text-warning flex gap-2 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span className="text-fg">{w}</span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </Sheet>
  );
}

function NoticeSheet({
  ctx,
  target,
  communication,
  onClose,
}: {
  ctx: Ctx;
  target: { assignmentId: string | null; name: string };
  communication: boolean;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const { run, pending, errors } = useRunAction();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={target.assignmentId ? `Aviso para ${target.name}` : "Aviso para toda a equipe"}
      description={
        communication
          ? "Sai por e-mail e WhatsApp agora e fica na área do colaborador."
          : "Fica na área do colaborador (sem Comunicação ativa, não há envio)."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={pending}
            onClick={() =>
              run(
                () => postStaffNotice({ ...ctx, assignmentId: target.assignmentId, title, body }),
                {
                  onSuccess: (r) => {
                    toast.success(
                      r.queued
                        ? `Aviso publicado e enviado (${r.queued} mensagens).`
                        : "Aviso publicado.",
                    );
                    onClose();
                  },
                },
              )
            }
          >
            <Megaphone /> Publicar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label="Título"
          value={title}
          onChange={setTitle}
          error={errors.title}
          placeholder="Uniforme do dia 12"
        />
        <TextField
          label="Mensagem"
          value={body}
          onChange={setBody}
          error={errors.body}
          multiline
          rows={6}
        />
      </div>
    </Sheet>
  );
}

function BookingSheet({
  ctx,
  resources,
  defaultDate,
  onClose,
}: {
  ctx: Ctx;
  resources: StaffingData["resources"];
  defaultDate: string;
  onClose: () => void;
}) {
  const [f, setF] = useState({
    resourceId: resources.find((r) => !r.maintenance)?.id ?? "",
    date: defaultDate,
    start: "07:00",
    endDate: defaultDate,
    end: "20:00",
    notes: "",
  });
  const { run, pending, errors } = useRunAction();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title="Reservar recurso"
      description="Bloqueado para outros projetos no mesmo período."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={pending}
            onClick={() =>
              run(() => bookResource({ ...ctx, ...f }), {
                success: "Recurso reservado.",
                onSuccess: onClose,
              })
            }
          >
            Reservar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Recurso" error={errors.resourceId}>
          {({ id }) => (
            <Select
              id={id}
              value={f.resourceId}
              onValueChange={set("resourceId")}
              options={resources.map((r) => ({
                value: r.id,
                label: r.label,
                description: r.maintenance ? `${r.kindLabel} · em manutenção` : r.kindLabel,
                disabled: r.maintenance,
              }))}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <TextField
            label="Retirada"
            type="date"
            value={f.date}
            onChange={set("date")}
            error={errors.date}
          />
          <TextField label="Horário" type="time" value={f.start} onChange={set("start")} />
          <TextField
            label="Devolução"
            type="date"
            value={f.endDate}
            onChange={set("endDate")}
            error={errors.endDate}
          />
          <TextField
            label="Horário"
            type="time"
            value={f.end}
            onChange={set("end")}
            error={errors.end}
          />
        </div>
        <TextField label="Observações" value={f.notes} onChange={set("notes")} optional />
      </div>
    </Sheet>
  );
}

function RoleSheet({ ctx, a, onClose }: { ctx: Ctx; a: Assignment; onClose: () => void }) {
  const [role, setRole] = useState(a.role);
  const [notes, setNotes] = useState(a.notes);
  const { run, pending, errors } = useRunAction();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={a.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={pending}
            onClick={() =>
              run(() => updateAssignment({ ...ctx, id: a.id, role, notes }), {
                success: "Salvo.",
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
          label="Função neste projeto"
          value={role}
          onChange={setRole}
          error={errors.role}
        />
        <TextField
          label="Observações para a equipe de operação"
          value={notes}
          onChange={setNotes}
          multiline
          optional
        />
      </div>
    </Sheet>
  );
}

/** Leitor da equipe: aceita o QR "EQ-…" (leitor USB digita e tecla Enter) ou digitação. */
function ScanBox({ ctx }: { ctx: Ctx }) {
  const [code, setCode] = useState("");
  const [last, setLast] = useState<{ ok: boolean; text: string } | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const { run, pending } = useRunAction();
  return (
    <Panel>
      <PanelHeader
        title="Check-in da equipe"
        description="Leia o QR da área do colaborador ou digite o código EQ-."
      />
      <form
        className="flex flex-col gap-2 px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!code.trim()) return;
          const value = code;
          setCode("");
          void run(() => scanCrewBadge({ ...ctx, code: value }), {
            onSuccess: (r) =>
              setLast({
                ok: true,
                text: `${r.name}: ${r.action === "CHECK_IN" ? "chegada" : "saída"} · ${r.shift}`,
              }),
          }).then((ok) => {
            if (!ok) setLast({ ok: false, text: "Leitura não registrada. Veja o aviso." });
            ref.current?.focus();
          });
        }}
      >
        <div className="flex gap-2">
          <Input
            ref={ref}
            aria-label="Código da equipe"
            placeholder="EQ-XXXXXXXX"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="font-mono uppercase"
            autoComplete="off"
          />
          <Button type="submit" variant="secondary" loading={pending} aria-label="Registrar">
            <ScanLine />
          </Button>
        </div>
        {last && (
          <p role="status" className={cn("text-sm", last.ok ? "text-success" : "text-danger")}>
            {last.text}
          </p>
        )}
      </form>
    </Panel>
  );
}

function ReminderSettings({
  ctx,
  initial,
  communication,
}: {
  ctx: Ctx;
  initial: StaffingData["settings"];
  communication: boolean;
}) {
  const [f, setF] = useState(initial);
  const { run, pending } = useRunAction();
  const save = (next: typeof f) => {
    setF(next);
    void run(() => saveStaffingSettings({ ...ctx, ...next }), {
      success: "Lembretes atualizados.",
    });
  };
  return (
    <Panel>
      <PanelHeader
        title="Lembretes de turno"
        description={
          communication
            ? "Para quem confirmou, por e-mail e WhatsApp."
            : "Precisam do módulo Comunicação ativo no cliente."
        }
      />
      <div className="flex flex-col gap-4 px-5 py-4">
        <label className="flex items-center justify-between gap-4 text-sm">
          Na véspera (24h antes)
          <Switch
            checked={f.reminderDayBefore}
            disabled={pending || !communication}
            onCheckedChange={(v) => save({ ...f, reminderDayBefore: v })}
            aria-label="Lembrete na véspera"
          />
        </label>
        <Field label="Horas antes do início">
          {({ id }) => (
            <Select
              id={id}
              disabled={pending || !communication}
              value={String(f.reminderHoursBefore)}
              onValueChange={(v) => save({ ...f, reminderHoursBefore: Number(v) })}
              options={[0, 1, 2, 3, 4, 6, 8, 12].map((h) => ({
                value: String(h),
                label: h === 0 ? "Desligado" : `${h}h antes`,
              }))}
            />
          )}
        </Field>
      </div>
    </Panel>
  );
}
