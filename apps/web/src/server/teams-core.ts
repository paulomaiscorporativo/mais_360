import {
  allocationProblem,
  assignmentTransitionProblem,
  blockingConflicts,
  dateKeyOf,
  LOAN_ACTION_TARGET,
  loanActionProblem,
  localDateSpan,
  nextCheckinAction,
  parseCrewScan,
  pickShiftForCheckin,
  resourceConflicts,
  shiftConflicts,
  shiftOccupies,
  statusAfterScheduleChange,
  warningConflicts,
  describeShift,
  type AssignmentStatus,
  type Conflict,
  type LoanAction,
} from "@mais/core/teams";
import type { CrewAuthority } from "@mais/core";
import type { Prisma, PrismaClient } from "@mais/db";

/**
 * EQUIPES DE EVENTOS — núcleo com banco, sem dependências do Next (testado em
 * teams.itest.ts contra PostgreSQL real). Toda consulta leva `workspaceId` (e
 * `tenantId` quando é dado de projeto) explícito.
 *
 * Dupla reserva: alocar turno ou recurso pega uma trava transacional do
 * PostgreSQL por pessoa/recurso (`pg_advisory_xact_lock`) ANTES de ler os
 * conflitos. Duas alocações simultâneas da mesma pessoa em projetos diferentes
 * são serializadas: a segunda já enxerga a primeira e é bloqueada.
 */

type Tx = Prisma.TransactionClient;
type Actor = { userId: string; authority: CrewAuthority; name?: string };

const DAY = 86_400_000;

async function lock(tx: Tx, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

export type GuardResult =
  | { ok: true; warnings: Conflict[] }
  | { ok: false; error: string; conflicts: Conflict[]; needsConfirmation: boolean };

function decide(conflicts: Conflict[], acknowledge: boolean): GuardResult {
  const blocks = blockingConflicts(conflicts);
  if (blocks.length)
    return { ok: false, error: blocks[0]!.message, conflicts: blocks, needsConfirmation: false };
  const warns = warningConflicts(conflicts);
  if (warns.length && !acknowledge)
    return {
      ok: false,
      error: "Há avisos sobre este turno. Confirme para gravar mesmo assim.",
      conflicts: warns,
      needsConfirmation: true,
    };
  return { ok: true, warnings: warns };
}

/** Turnos que ocupam a pessoa numa janela (qualquer projeto do assinante). */
export async function occupyingShifts(
  db: Tx | PrismaClient,
  workspaceId: string,
  crewMemberIds: string[],
  window: { from: Date; to: Date },
) {
  const rows = await db.staffShift.findMany({
    where: {
      workspaceId,
      crewMemberId: { in: crewMemberIds },
      canceledAt: null,
      startsAt: { lt: window.to },
      endsAt: { gt: window.from },
      assignment: { status: { in: ["PENDING", "ACCEPTED"] } },
    },
    include: {
      assignment: { select: { status: true, project: { select: { id: true, name: true } } } },
    },
    orderBy: { startsAt: "asc" },
  });
  return rows
    .filter((s) =>
      shiftOccupies({ canceledAt: s.canceledAt, assignmentStatus: s.assignment.status }),
    )
    .map((s) => ({
      id: s.id,
      crewMemberId: s.crewMemberId,
      projectId: s.assignment.project.id,
      projectName: s.assignment.project.name,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
    }));
}

/** Afastamentos que tocam a faixa de datas (inclusiva). */
export async function absencesIn(
  db: Tx | PrismaClient,
  workspaceId: string,
  crewMemberIds: string[],
  span: { first: string; last: string },
) {
  const rows = await db.crewAbsence.findMany({
    where: {
      workspaceId,
      crewMemberId: { in: crewMemberIds },
      startDate: { lte: new Date(`${span.last}T00:00:00Z`) },
      endDate: { gte: new Date(`${span.first}T00:00:00Z`) },
    },
    orderBy: { startDate: "asc" },
  });
  return rows.map((a) => ({
    id: a.id,
    crewMemberId: a.crewMemberId,
    kind: a.kind,
    startDate: dateKeyOf(a.startDate),
    endDate: dateKeyOf(a.endDate),
  }));
}

async function allocationCheck(
  tx: Tx,
  input: {
    workspaceId: string;
    actor: Actor;
    member: { id: string; name: string; ownerUserId: string | null };
    span: { first: string; last: string };
  },
): Promise<string | null> {
  if (input.actor.authority === "admin") return null;
  const { member } = input;
  if (!member.ownerUserId || member.ownerUserId === input.actor.userId) return null;
  const [loans, owner] = await Promise.all([
    tx.crewLoan.findMany({
      where: {
        workspaceId: input.workspaceId,
        crewMemberId: member.id,
        requesterUserId: input.actor.userId,
        status: "APPROVED",
      },
    }),
    tx.user.findUnique({ where: { id: member.ownerUserId }, select: { name: true } }),
  ]);
  return allocationProblem({
    actor: input.actor,
    member: { name: member.name, ownerUserId: member.ownerUserId, ownerName: owner?.name },
    span: input.span,
    loans: loans.map((l) => ({
      requesterUserId: l.requesterUserId,
      status: l.status,
      startDate: dateKeyOf(l.startDate),
      endDate: dateKeyOf(l.endDate),
    })),
  });
}

// ---------------------------------------------------------------------------
// Escala
// ---------------------------------------------------------------------------

export type ProjectScope = {
  workspaceId: string;
  tenantId: string;
  projectId: string;
  timeZone: string;
  /** Período do projeto (para checar a autoridade ao incluir alguém). */
  startsAt: Date | null;
  endsAt: Date | null;
};

export async function addAssignment(
  db: PrismaClient,
  scope: ProjectScope,
  input: { crewMemberId: string; role: string; notes: string; checkinCode: string },
  actor: Actor,
): Promise<{ ok: true; assignmentId: string } | { ok: false; error: string }> {
  return db.$transaction(async (tx) => {
    const member = await tx.crewMember.findFirst({
      where: { id: input.crewMemberId, workspaceId: scope.workspaceId },
    });
    if (!member) return { ok: false as const, error: "Colaborador não encontrado." };
    if (member.archivedAt || !member.active)
      return {
        ok: false as const,
        error: `O cadastro de ${member.name} está inativo. Reative para escalar.`,
      };
    if (scope.startsAt && scope.endsAt) {
      const problem = await allocationCheck(tx, {
        workspaceId: scope.workspaceId,
        actor,
        member,
        span: localDateSpan({ startsAt: scope.startsAt, endsAt: scope.endsAt }, scope.timeZone),
      });
      if (problem) return { ok: false as const, error: problem };
    }
    const existing = await tx.staffAssignment.findFirst({
      where: { projectId: scope.projectId, crewMemberId: member.id, tenantId: scope.tenantId },
    });
    if (existing) {
      if (existing.status === "CANCELED" || existing.status === "DECLINED") {
        await tx.staffAssignment.update({
          where: { id: existing.id },
          data: { status: "PENDING", role: input.role, respondedAt: null, declineReason: "" },
        });
        return { ok: true as const, assignmentId: existing.id };
      }
      return { ok: false as const, error: `${member.name} já está na escala deste projeto.` };
    }
    const a = await tx.staffAssignment.create({
      data: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        crewMemberId: member.id,
        role: input.role,
        notes: input.notes,
        checkinCode: input.checkinCode,
        createdById: actor.userId,
      },
    });
    return { ok: true as const, assignmentId: a.id };
  });
}

export type ShiftDraft = {
  id?: string;
  assignmentId: string;
  startsAt: Date;
  endsAt: Date;
  location: string;
  meetingPoint: string;
  notes: string;
};

export type SaveShiftResult =
  | { ok: true; shiftId: string; warnings: Conflict[]; reconfirm: boolean; created: boolean }
  | { ok: false; error: string; conflicts: Conflict[]; needsConfirmation: boolean };

export async function saveShift(
  db: PrismaClient,
  scope: ProjectScope,
  draft: ShiftDraft,
  opts: { actor: Actor; acknowledgeWarnings: boolean },
): Promise<SaveShiftResult> {
  return db.$transaction(async (tx) => {
    const assignment = await tx.staffAssignment.findFirst({
      where: { id: draft.assignmentId, projectId: scope.projectId, tenantId: scope.tenantId },
      include: { crewMember: true },
    });
    if (!assignment)
      return {
        ok: false as const,
        error: "Escala não encontrada.",
        conflicts: [],
        needsConfirmation: false,
      };
    if (assignment.status === "CANCELED" || assignment.status === "DECLINED")
      return {
        ok: false as const,
        error: "Reconvide o colaborador antes de adicionar turnos.",
        conflicts: [],
        needsConfirmation: false,
      };
    const previous = draft.id
      ? await tx.staffShift.findFirst({
          where: { id: draft.id, assignmentId: assignment.id, tenantId: scope.tenantId },
        })
      : null;
    if (draft.id && !previous)
      return {
        ok: false as const,
        error: "Turno não encontrado.",
        conflicts: [],
        needsConfirmation: false,
      };

    const member = assignment.crewMember;
    await lock(tx, `crew:${member.id}`);

    const span = localDateSpan(draft, scope.timeZone);
    const problem = await allocationCheck(tx, {
      workspaceId: scope.workspaceId,
      actor: opts.actor,
      member,
      span,
    });
    if (problem)
      return { ok: false as const, error: problem, conflicts: [], needsConfirmation: false };

    const [others, absences] = await Promise.all([
      occupyingShifts(tx, scope.workspaceId, [member.id], {
        from: new Date(draft.startsAt.getTime() - DAY),
        to: new Date(draft.endsAt.getTime() + DAY),
      }),
      absencesIn(tx, scope.workspaceId, [member.id], span),
    ]);
    const conflicts = shiftConflicts({
      shift: { ...draft, projectId: scope.projectId },
      timeZone: scope.timeZone,
      member: {
        name: member.name,
        active: member.active,
        archived: !!member.archivedAt,
        kind: member.kind,
      },
      otherShifts: others,
      absences,
    });
    const verdict = decide(conflicts, opts.acknowledgeWarnings);
    if (!verdict.ok) return verdict;

    const data = {
      startsAt: draft.startsAt,
      endsAt: draft.endsAt,
      location: draft.location,
      meetingPoint: draft.meetingPoint,
      notes: draft.notes,
    };
    let shiftId: string;
    const timeChanged =
      !previous ||
      previous.startsAt.getTime() !== draft.startsAt.getTime() ||
      previous.endsAt.getTime() !== draft.endsAt.getTime() ||
      !!previous.canceledAt;
    if (previous) {
      await tx.staffShift.update({
        where: { id: previous.id },
        data: {
          ...data,
          canceledAt: null,
          // Horário mudou: os lembretes valem para o novo horário
          ...(timeChanged ? { remindedDayAt: null, remindedHourAt: null } : {}),
        },
      });
      shiftId = previous.id;
    } else {
      const created = await tx.staffShift.create({
        data: {
          ...data,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          assignmentId: assignment.id,
          crewMemberId: member.id,
        },
      });
      shiftId = created.id;
    }
    const next = timeChanged ? statusAfterScheduleChange(assignment.status) : assignment.status;
    if (next !== assignment.status)
      await tx.staffAssignment.update({
        where: { id: assignment.id },
        data: { status: next, respondedAt: null },
      });
    return {
      ok: true as const,
      shiftId,
      warnings: verdict.warnings,
      reconfirm: next !== assignment.status,
      created: !previous,
    };
  });
}

/** Mudança de situação da escala pelo gestor ou pelo colaborador. */
export async function changeAssignmentStatus(
  db: PrismaClient,
  input: {
    workspaceId: string;
    assignmentId: string;
    to: AssignmentStatus;
    actor: "CREW" | "MANAGER";
    /** Colaborador só mexe na PRÓPRIA escala */
    crewMemberId?: string;
    reason?: string;
    now: Date;
  },
): Promise<{ ok: true; from: AssignmentStatus; changed: boolean } | { ok: false; error: string }> {
  const a = await db.staffAssignment.findFirst({
    where: {
      id: input.assignmentId,
      workspaceId: input.workspaceId,
      ...(input.crewMemberId ? { crewMemberId: input.crewMemberId } : {}),
    },
    include: {
      shifts: {
        where: { canceledAt: null },
        select: { endsAt: true },
        orderBy: { endsAt: "desc" },
        take: 1,
      },
    },
  });
  if (!a) return { ok: false, error: "Escala não encontrada." };
  const problem = assignmentTransitionProblem({
    from: a.status,
    to: input.to,
    actor: input.actor,
    lastShiftEndsAt: a.shifts[0]?.endsAt ?? null,
    now: input.now,
  });
  if (problem) return { ok: false, error: problem };
  if (a.status === input.to) return { ok: true, from: a.status, changed: false };
  // Condicional: duas respostas simultâneas não se sobrescrevem
  const r = await db.staffAssignment.updateMany({
    where: { id: a.id, status: a.status },
    data: {
      status: input.to,
      respondedAt: input.to === "ACCEPTED" || input.to === "DECLINED" ? input.now : null,
      declineReason: input.to === "DECLINED" ? (input.reason ?? "").slice(0, 500) : "",
    },
  });
  if (!r.count)
    return { ok: false, error: "A escala mudou enquanto você respondia. Atualize a página." };
  return { ok: true, from: a.status, changed: true };
}

// ---------------------------------------------------------------------------
// Recursos
// ---------------------------------------------------------------------------

export type BookingDraft = {
  id?: string;
  resourceId: string;
  startsAt: Date;
  endsAt: Date;
  notes: string;
};

export async function saveBooking(
  db: PrismaClient,
  scope: ProjectScope,
  draft: BookingDraft,
  actor: Actor,
): Promise<{ ok: true; bookingId: string } | { ok: false; error: string; conflicts: Conflict[] }> {
  return db.$transaction(async (tx) => {
    const resource = await tx.crewResource.findFirst({
      where: { id: draft.resourceId, workspaceId: scope.workspaceId },
    });
    if (!resource) return { ok: false as const, error: "Recurso não encontrado.", conflicts: [] };
    if (draft.id) {
      const prev = await tx.resourceBooking.findFirst({
        where: { id: draft.id, tenantId: scope.tenantId, projectId: scope.projectId },
      });
      if (!prev) return { ok: false as const, error: "Reserva não encontrada.", conflicts: [] };
    }
    await lock(tx, `resource:${resource.id}`);
    const others = await tx.resourceBooking.findMany({
      where: {
        workspaceId: scope.workspaceId,
        resourceId: resource.id,
        canceledAt: null,
        startsAt: { lt: draft.endsAt },
        endsAt: { gt: draft.startsAt },
      },
      include: { project: { select: { name: true } } },
    });
    const conflicts = resourceConflicts({
      booking: draft,
      timeZone: scope.timeZone,
      resource,
      otherBookings: others.map((o) => ({
        id: o.id,
        projectName: o.project.name,
        startsAt: o.startsAt,
        endsAt: o.endsAt,
      })),
    });
    const blocks = blockingConflicts(conflicts);
    if (blocks.length) return { ok: false as const, error: blocks[0]!.message, conflicts: blocks };
    const data = { startsAt: draft.startsAt, endsAt: draft.endsAt, notes: draft.notes };
    if (draft.id) {
      await tx.resourceBooking.update({ where: { id: draft.id }, data });
      return { ok: true as const, bookingId: draft.id };
    }
    const b = await tx.resourceBooking.create({
      data: {
        ...data,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        resourceId: resource.id,
        createdById: actor.userId,
      },
    });
    return { ok: true as const, bookingId: b.id };
  });
}

// ---------------------------------------------------------------------------
// Empréstimos entre gestores
// ---------------------------------------------------------------------------

export async function decideLoan(
  db: PrismaClient,
  input: {
    workspaceId: string;
    loanId: string;
    action: LoanAction;
    actor: Actor;
    note: string;
    now: Date;
  },
): Promise<
  | {
      ok: true;
      loan: { id: string; crewMemberId: string; requesterUserId: string; ownerUserId: string };
    }
  | { ok: false; error: string }
> {
  const loan = await db.crewLoan.findFirst({
    where: { id: input.loanId, workspaceId: input.workspaceId },
  });
  if (!loan) return { ok: false, error: "Pedido de empréstimo não encontrado." };
  const problem = loanActionProblem({ loan, action: input.action, actor: input.actor });
  if (problem) return { ok: false, error: problem };
  const to = LOAN_ACTION_TARGET[input.action];
  // Condicional: duas respostas simultâneas (aprovar × recusar) — só uma vale
  const r = await db.crewLoan.updateMany({
    where: { id: loan.id, workspaceId: input.workspaceId, status: loan.status },
    data: {
      status: to,
      responseNote: input.note.slice(0, 500),
      decidedById: input.actor.userId,
      decidedAt: input.now,
    },
  });
  if (!r.count)
    return { ok: false, error: "Este pedido acabou de ser respondido por outra pessoa." };
  return { ok: true, loan };
}

// ---------------------------------------------------------------------------
// Check-in da equipe (QR "EQ-…" ou botão no turno)
// ---------------------------------------------------------------------------

export type CrewCheckinResult =
  | { ok: true; name: string; action: "CHECK_IN" | "CHECK_OUT"; shift: string }
  | { ok: false; error: string };

export async function checkInCrew(
  db: PrismaClient,
  scope: { tenantId: string; projectId: string; timeZone: string },
  raw: string,
  operator: string,
  now: Date = new Date(),
): Promise<CrewCheckinResult> {
  const code = parseCrewScan(raw);
  if (!code) return { ok: false, error: "Este código não é de um crachá da equipe." };
  const a = await db.staffAssignment.findFirst({
    where: { checkinCode: code, tenantId: scope.tenantId, projectId: scope.projectId },
    include: { crewMember: { select: { name: true } }, shifts: true },
  });
  if (!a) return { ok: false, error: "Este crachá não é da equipe deste projeto." };
  if (a.status === "CANCELED" || a.status === "DECLINED")
    return { ok: false, error: `${a.crewMember.name} não está mais na escala.` };
  const shift = pickShiftForCheckin(a.shifts, now);
  if (!shift)
    return {
      ok: false,
      error: `${a.crewMember.name} não tem turno agora (até 3h antes ou depois).`,
    };
  return registerShiftCheck(db, scope, shift.id, operator, now, a.crewMember.name);
}

/** Registra a próxima marcação do turno (chegada, depois saída). Condicional e idempotente. */
export async function registerShiftCheck(
  db: PrismaClient,
  scope: { tenantId: string; projectId: string; timeZone: string },
  shiftId: string,
  operator: string,
  now: Date,
  name?: string,
): Promise<CrewCheckinResult> {
  const s = await db.staffShift.findFirst({
    where: { id: shiftId, tenantId: scope.tenantId, projectId: scope.projectId, canceledAt: null },
    include: { crewMember: { select: { name: true } } },
  });
  if (!s) return { ok: false, error: "Turno não encontrado." };
  const action = nextCheckinAction(s);
  const who = name ?? s.crewMember.name;
  if (action === "DONE")
    return { ok: false, error: `${who} já registrou chegada e saída deste turno.` };
  const r = await db.staffShift.updateMany({
    where:
      action === "CHECK_IN"
        ? { id: s.id, checkInAt: null }
        : { id: s.id, checkOutAt: null, checkInAt: { not: null } },
    data:
      action === "CHECK_IN"
        ? { checkInAt: now, checkInBy: operator.slice(0, 120) }
        : { checkOutAt: now },
  });
  if (!r.count) return { ok: false, error: `${who}: a marcação já foi registrada agora há pouco.` };
  return { ok: true, name: who, action, shift: describeShift(s, scope.timeZone) };
}
