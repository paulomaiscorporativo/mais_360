"use client";

import {
  ArrowLeftRight,
  CalendarOff,
  CalendarPlus,
  Copy,
  LogOut,
  Pencil,
  Plus,
  Trash2,
  UserX,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ABSENCE_KIND_LABEL,
  ABSENCE_KINDS,
  shortDate,
  type AbsenceKind,
  type AssignmentStatus,
  type LoanStatus,
} from "@mais/core/teams";
import { Avatar, Badge, Button, Field, Panel, PanelHeader } from "@/components/ui";
import { Select } from "@/components/ui/controls";
import { ConfirmDialog, Sheet } from "@/components/ui/overlay";
import { toast } from "@/components/ui/toast";
import { TextField, useRunAction } from "@/components/travel/kit";
import { CrewMemberSheet, type CrewMemberForm } from "@/components/teams/crew-member-sheet";
import { STATUS_TONE } from "@/components/teams/status";
import { cn } from "@/lib/cn";
import {
  archiveCrewMember,
  deleteAbsence,
  endCrewSessions,
  requestLoan,
  saveAbsence,
} from "../actions";

type Absence = {
  id: string;
  label: string;
  kind: AbsenceKind;
  startDate: string;
  endDate: string;
  notes: string;
};
type Escala = {
  id: string;
  project: string;
  client: string;
  href: string | null;
  role: string;
  status: AssignmentStatus;
  statusLabel: string;
  shifts: string[];
  past: boolean;
};
type Loan = {
  id: string;
  status: LoanStatus;
  statusLabel: string;
  requester: string;
  startDate: string;
  endDate: string;
  projectLabel: string;
};

const range = (a: { startDate: string; endDate: string }) =>
  a.startDate === a.endDate
    ? shortDate(a.startDate)
    : `${shortDate(a.startDate)} a ${shortDate(a.endDate)}`;

export function MemberDetail({
  ws,
  areaUrl,
  canEdit,
  isAdmin,
  isOwnedByOther,
  managers,
  member,
  absences,
  escalas,
  loans,
}: {
  ws: string;
  areaUrl: string;
  canEdit: boolean;
  isAdmin: boolean;
  isOwnedByOther: boolean;
  managers: { userId: string; name: string }[];
  member: { form: CrewMemberForm; kindLabel: string; owner: string; lastLogin: string };
  absences: Absence[];
  escalas: Escala[];
  loans: Loan[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [absence, setAbsence] = useState(false);
  const [loan, setLoan] = useState(false);
  const [archive, setArchive] = useState(false);
  const { run, pending } = useRunAction();
  const f = member.form;
  const upcoming = escalas.filter((e) => !e.past);
  const past = escalas.filter((e) => e.past);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={f.name} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight">{f.name}</h2>
              <Badge size="sm">{member.kindLabel}</Badge>
              {!f.active && (
                <Badge size="sm" tone="danger">
                  Inativo
                </Badge>
              )}
            </div>
            <p className="text-fg-subtle mt-0.5 text-sm">
              {f.skills.length ? f.skills.join(" · ") : "Sem funções cadastradas"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil /> Editar
              </Button>
            )}
            {isOwnedByOther && !isAdmin && (
              <Button variant="secondary" onClick={() => setLoan(true)}>
                <ArrowLeftRight /> Pedir empréstimo
              </Button>
            )}
          </div>
        </div>

        <Panel>
          <PanelHeader
            title="Escalas"
            description="Projetos em que a pessoa está ou esteve. A escala é montada dentro de cada projeto."
          />
          {escalas.length ? (
            <ul className="divide-border divide-y">
              {[...upcoming, ...past].map((e) => (
                <li key={e.id} className={cn("px-5 py-4", e.past && "bg-surface-muted/40")}>
                  <div className="flex flex-wrap items-center gap-2">
                    {e.href ? (
                      <Link href={e.href} className="font-medium hover:underline">
                        {e.project}
                      </Link>
                    ) : (
                      <span className="font-medium" title="Você não tem acesso a este projeto">
                        {e.project}
                      </span>
                    )}
                    <span className="text-fg-subtle text-sm">{e.client}</span>
                    <Badge size="sm" tone={STATUS_TONE[e.status]} className="ml-auto">
                      {e.past ? "Encerrada" : e.statusLabel}
                    </Badge>
                  </div>
                  <p className="text-fg-muted mt-1 text-sm">{e.role}</p>
                  {e.shifts.length > 0 && (
                    <ul className="text-fg-subtle tabular mt-2 flex flex-col gap-0.5 text-sm">
                      {e.shifts.slice(0, 4).map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                      {e.shifts.length > 4 && <li>+{e.shifts.length - 4} turnos</li>}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-fg-subtle px-5 py-6 text-sm">
              Ainda não foi escalada. Para escalar, abra um projeto com a escala ligada e use
              “Adicionar à escala”.
            </p>
          )}
        </Panel>

        <Panel>
          <PanelHeader
            title="Afastamentos"
            description="Férias e atestado bloqueiam a escala nesses dias; folga e outros só avisam."
            actions={
              <Button size="sm" variant="secondary" onClick={() => setAbsence(true)}>
                <CalendarPlus /> Registrar
              </Button>
            }
          />
          {absences.length ? (
            <ul className="divide-border divide-y">
              {absences.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                  <CalendarOff className="text-fg-subtle size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {a.label}{" "}
                      <span className="tabular text-fg-muted font-normal">· {range(a)}</span>
                    </p>
                    {a.notes && <p className="text-fg-subtle truncate text-xs">{a.notes}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Excluir ${a.label} de ${range(a)}`}
                    disabled={pending}
                    onClick={() =>
                      run(() => deleteAbsence({ ws, id: a.id }), {
                        success: "Afastamento excluído.",
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-fg-subtle px-5 py-6 text-sm">
              Nenhum afastamento nos últimos 90 dias ou à frente.
            </p>
          )}
        </Panel>
      </div>

      <aside className="flex flex-col gap-6">
        <Panel>
          <PanelHeader title="Contato" />
          <dl className="flex flex-col gap-3 px-5 py-4 text-sm">
            <Item label="E-mail" value={f.email} />
            <Item label="Celular" value={f.phone} />
            <Item label="Cidade" value={f.city} />
            <Item label="Responsável" value={member.owner || "Sem responsável"} />
            {f.dailyRate && <Item label="Diária de referência" value={`R$ ${f.dailyRate}`} />}
            {f.notes && <Item label="Observações" value={f.notes} />}
          </dl>
        </Panel>

        <Panel>
          <PanelHeader
            title="Área do colaborador"
            description="A pessoa entra com um código enviado ao e-mail ou WhatsApp. Sem senha."
          />
          <div className="flex flex-col gap-3 px-5 py-4">
            <p className="text-fg-muted text-sm">
              {member.lastLogin ? `Último acesso em ${member.lastLogin}.` : "Ainda não acessou."}
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                navigator.clipboard
                  .writeText(areaUrl)
                  .then(() => toast.success("Link copiado. Envie para a pessoa."))
                  .catch(() =>
                    toast.error("Não foi possível copiar. Copie manualmente: " + areaUrl),
                  )
              }
            >
              <Copy /> Copiar link da área
            </Button>
            {canEdit && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  run(() => endCrewSessions({ ws, id: f.id! }), {
                    success: "Sessões encerradas. A pessoa precisará de um novo código.",
                  })
                }
              >
                <LogOut /> Encerrar sessões abertas
              </Button>
            )}
          </div>
        </Panel>

        {loans.length > 0 && (
          <Panel>
            <PanelHeader title="Empréstimos" />
            <ul className="divide-border divide-y">
              {loans.map((l) => (
                <li key={l.id} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{l.requester}</span>
                    <Badge
                      size="sm"
                      tone={
                        l.status === "APPROVED"
                          ? "success"
                          : l.status === "PENDING"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {l.statusLabel}
                    </Badge>
                  </div>
                  <p className="text-fg-subtle tabular mt-0.5">
                    {range(l)}
                    {l.projectLabel && ` · ${l.projectLabel}`}
                  </p>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {canEdit && (
          <Button variant="danger-ghost" className="self-start" onClick={() => setArchive(true)}>
            <UserX /> Remover do banco de equipe
          </Button>
        )}
      </aside>

      {editing && (
        <CrewMemberSheet
          ws={ws}
          initial={f}
          managers={managers}
          canChooseOwner={isAdmin}
          onClose={() => setEditing(false)}
        />
      )}
      {absence && <AbsenceSheet ws={ws} crewMemberId={f.id!} onClose={() => setAbsence(false)} />}
      {loan && (
        <LoanSheet ws={ws} crewMemberId={f.id!} name={f.name} onClose={() => setLoan(false)} />
      )}
      <ConfirmDialog
        open={archive}
        onOpenChange={setArchive}
        title={`Remover ${f.name} do banco de equipe?`}
        description="O histórico de escalas continua nos projetos. A pessoa perde o acesso à área do colaborador e não aparece mais para escalar."
        confirmLabel="Remover"
        tone="danger"
        loading={pending}
        onConfirm={() =>
          run(() => archiveCrewMember({ ws, id: f.id! }), {
            success: "Removido do banco de equipe.",
            onSuccess: () => router.push(`/console/${ws}/equipes`),
            refresh: false,
          })
        }
      />
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-fg-subtle text-xs">{label}</dt>
      <dd className={cn("mt-0.5 break-words whitespace-pre-line", !value && "text-fg-faint")}>
        {value || "Não informado"}
      </dd>
    </div>
  );
}

function AbsenceSheet({
  ws,
  crewMemberId,
  onClose,
}: {
  ws: string;
  crewMemberId: string;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<AbsenceKind>("VACATION");
  const [startDate, setStart] = useState("");
  const [endDate, setEnd] = useState("");
  const [notes, setNotes] = useState("");
  const { run, pending, errors } = useRunAction();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title="Registrar afastamento"
      description="Dias inteiros, do primeiro ao último dia fora."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={pending}
            onClick={() =>
              run(
                () =>
                  saveAbsence({
                    ws,
                    crewMemberId,
                    kind,
                    startDate,
                    endDate: endDate || startDate,
                    notes,
                  }),
                {
                  onSuccess: (d) => {
                    if (d.clashes)
                      toast.warning(
                        `Registrado. Atenção: há ${d.clashes} turno(s) marcado(s) nesses dias — revise as escalas.`,
                      );
                    else toast.success("Afastamento registrado.");
                    onClose();
                  },
                },
              )
            }
          >
            <Plus /> Registrar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Tipo">
          {({ id }) => (
            <Select
              id={id}
              value={kind}
              onValueChange={(v) => setKind(v as AbsenceKind)}
              options={ABSENCE_KINDS.map((k) => ({ value: k, label: ABSENCE_KIND_LABEL[k] }))}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <TextField
            label="Primeiro dia"
            type="date"
            value={startDate}
            onChange={setStart}
            error={errors.startDate}
          />
          <TextField
            label="Último dia"
            type="date"
            value={endDate}
            onChange={setEnd}
            error={errors.endDate}
            optional
          />
        </div>
        <TextField label="Observação" value={notes} onChange={setNotes} multiline optional />
      </div>
    </Sheet>
  );
}

export function LoanSheet({
  ws,
  crewMemberId,
  name,
  onClose,
}: {
  ws: string;
  crewMemberId: string;
  name: string;
  onClose: () => void;
}) {
  const [startDate, setStart] = useState("");
  const [endDate, setEnd] = useState("");
  const [projectLabel, setProject] = useState("");
  const [message, setMessage] = useState("");
  const { run, pending, errors } = useRunAction();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Pedir ${name.split(" ")[0]} emprestado`}
      description="O gestor responsável aprova ou recusa. Aprovado, você pode escalar a pessoa no período."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={pending}
            onClick={() =>
              run(
                () =>
                  requestLoan({
                    ws,
                    crewMemberId,
                    startDate,
                    endDate: endDate || startDate,
                    projectLabel,
                    message,
                  }),
                { success: "Pedido enviado ao gestor responsável.", onSuccess: onClose },
              )
            }
          >
            Enviar pedido
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          <TextField
            label="De"
            type="date"
            value={startDate}
            onChange={setStart}
            error={errors.startDate}
          />
          <TextField
            label="Até"
            type="date"
            value={endDate}
            onChange={setEnd}
            error={errors.endDate}
            optional
          />
        </div>
        <TextField
          label="Projeto"
          value={projectLabel}
          onChange={setProject}
          placeholder="Ex.: Jantar ABIEC"
          optional
        />
        <TextField label="Mensagem" value={message} onChange={setMessage} multiline optional />
      </div>
    </Sheet>
  );
}
