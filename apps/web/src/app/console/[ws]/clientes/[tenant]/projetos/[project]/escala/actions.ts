"use server";

import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { parseLocalDateTime } from "@mais/core";
import {
  makeCheckinCode,
  parseShiftInput,
  staffingSettingsSchema,
  type Conflict,
} from "@mais/core/teams";
import type { Prisma } from "@mais/db";
import { defineAction } from "@/server/action";
import { audit } from "@/server/audit";
import { prisma } from "@/server/db";
import { AppError, invalidFields, notFound } from "@/server/errors";
import { requireStaffingWriter } from "@/server/teams";
import {
  addAssignment,
  changeAssignmentStatus,
  checkInCrew,
  registerShiftCheck,
  saveBooking,
  saveShift,
} from "@/server/teams-core";
import { notifyAssignment, notifyStaffNotice } from "@/server/teams-notify";

const base = { tenant: z.string(), projectId: z.string() };
const text = (max: number) => z.string().trim().max(max).default("");

type W = Awaited<ReturnType<typeof requireStaffingWriter>>;

/** Versão do conteúdo da escala: mensagem nova só quando os turnos mudam. */
async function scheduleVersion(assignmentId: string) {
  const shifts = await prisma.staffShift.findMany({
    where: { assignmentId, canceledAt: null },
    select: { startsAt: true, endsAt: true, location: true, meetingPoint: true },
    orderBy: { startsAt: "asc" },
  });
  return createHash("sha1").update(JSON.stringify(shifts)).digest("hex").slice(0, 12);
}

function notifyTarget(w: W) {
  return {
    tenant: { id: w.tenantId, workspaceId: w.workspace.id },
    workspaceSlug: w.workspace.slug,
  };
}

function logEntry(
  w: W,
  action: string,
  entityType: string,
  entityId: string,
  data: Prisma.InputJsonValue = {},
) {
  return audit({
    action,
    userId: w.viewer.user.id,
    tenantId: w.tenantId,
    projectId: w.projectId,
    entityType,
    entityId,
    data,
  });
}

// ---------------------------------------------------------------------------
// Pessoas na escala
// ---------------------------------------------------------------------------

export const addToStaffing = defineAction(
  z.object({
    ...base,
    crewMemberId: z.string(),
    role: z.string().trim().min(2, "Informe a função neste projeto.").max(80),
    notes: text(500),
  }),
  async ({ tenant, projectId, crewMemberId, role, notes }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const r = await addAssignment(
      prisma,
      w.scope,
      { crewMemberId, role, notes, checkinCode: makeCheckinCode(randomInt) },
      w.actor,
    );
    if (!r.ok) throw new AppError(r.error);
    await logEntry(w, "staffing.assignment.add", "StaffAssignment", r.assignmentId, {
      crewMemberId,
      role,
    });
    return { id: r.assignmentId };
  },
);

export const updateAssignment = defineAction(
  z.object({
    ...base,
    id: z.string(),
    role: z.string().trim().min(2, "Informe a função neste projeto.").max(80),
    notes: text(500),
  }),
  async ({ tenant, projectId, id, role, notes }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const r = await w.db.staffAssignment.updateMany({
      where: { id, projectId },
      data: { role, notes },
    });
    if (!r.count) throw notFound("Escala não encontrada.");
    await logEntry(w, "staffing.assignment.update", "StaffAssignment", id, { role });
    return null;
  },
);

export const setAssignmentStatus = defineAction(
  z.object({
    ...base,
    id: z.string(),
    to: z.enum(["PENDING", "ACCEPTED", "DECLINED", "CANCELED"]),
  }),
  async ({ tenant, projectId, id, to }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const a = await w.db.staffAssignment.findFirst({ where: { id, projectId } });
    if (!a) throw notFound("Escala não encontrada.");
    const r = await changeAssignmentStatus(prisma, {
      workspaceId: w.workspace.id,
      assignmentId: id,
      to,
      actor: "MANAGER",
      now: new Date(),
    });
    if (!r.ok) throw new AppError(r.error);
    if (r.changed) {
      await logEntry(w, "staffing.assignment.status", "StaffAssignment", id, {
        from: r.from,
        to,
        by: "manager",
      });
      if (to === "CANCELED" && r.from !== "DECLINED")
        await notifyAssignment({
          ...notifyTarget(w),
          assignmentId: id,
          kind: "CANCELED",
          occurrence: String(Date.now()),
        });
      if (to === "PENDING" && (r.from === "CANCELED" || r.from === "DECLINED"))
        await notifyAssignment({
          ...notifyTarget(w),
          assignmentId: id,
          kind: "ASSIGNED",
          occurrence: `${await scheduleVersion(id)}-${Date.now()}`,
        });
    }
    return null;
  },
);

/** Envia o convite a quem está pendente e tem turnos (uma mensagem por versão da escala). */
export const sendInvites = defineAction(z.object(base), async ({ tenant, projectId }) => {
  const w = await requireStaffingWriter(tenant, projectId);
  const pending = await w.db.staffAssignment.findMany({
    where: { projectId, status: "PENDING", shifts: { some: { canceledAt: null } } },
    select: { id: true },
  });
  let queued = 0;
  let communication = true;
  for (const a of pending) {
    const r = await notifyAssignment({
      ...notifyTarget(w),
      assignmentId: a.id,
      kind: "ASSIGNED",
      occurrence: await scheduleVersion(a.id),
    });
    queued += r.queued;
    communication = r.communication;
  }
  await logEntry(w, "staffing.invites.send", "Project", projectId, {
    assignments: pending.length,
    queued,
  });
  return { people: pending.length, queued, communication };
});

// ---------------------------------------------------------------------------
// Turnos
// ---------------------------------------------------------------------------

export const saveShiftAction = defineAction(
  z.object({
    ...base,
    assignmentId: z.string(),
    id: z.string().nullable(),
    date: z.string(),
    start: z.string(),
    end: z.string(),
    location: text(160),
    meetingPoint: text(160),
    notes: text(500),
    acknowledge: z.boolean().default(false),
  }),
  async ({ tenant, projectId, assignmentId, id, date, start, end, acknowledge, ...rest }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const parsed = parseShiftInput({ date, start, end }, w.tz);
    if (!parsed.ok) throw invalidFields({ [parsed.field]: parsed.error });
    const r = await saveShift(
      prisma,
      w.scope,
      { id: id ?? undefined, assignmentId, ...parsed.interval, ...rest },
      { actor: w.actor, acknowledgeWarnings: acknowledge },
    );
    if (!r.ok) {
      if (r.needsConfirmation)
        return {
          status: "CONFIRM" as const,
          warnings: r.conflicts.map((c: Conflict) => c.message),
        };
      throw new AppError(r.error);
    }
    await logEntry(
      w,
      r.created ? "staffing.shift.create" : "staffing.shift.update",
      "StaffShift",
      r.shiftId,
      {
        assignmentId,
        startsAt: parsed.interval.startsAt.toISOString(),
        endsAt: parsed.interval.endsAt.toISOString(),
        acknowledgedWarnings: r.warnings.map((c) => c.kind),
      },
    );
    // Quem já tinha confirmado recebe a alteração e precisa reconfirmar
    if (r.reconfirm)
      await notifyAssignment({
        ...notifyTarget(w),
        assignmentId,
        kind: "CHANGED",
        occurrence: await scheduleVersion(assignmentId),
      });
    return {
      status: "SAVED" as const,
      reconfirm: r.reconfirm,
      warnings: r.warnings.map((c) => c.message),
    };
  },
);

export const cancelShift = defineAction(
  z.object({ ...base, id: z.string() }),
  async ({ tenant, projectId, id }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const s = await w.db.staffShift.findFirst({
      where: { id, projectId, canceledAt: null },
      include: { assignment: { select: { id: true, status: true } } },
    });
    if (!s) throw notFound("Turno não encontrado.");
    await w.db.staffShift.updateMany({ where: { id }, data: { canceledAt: new Date() } });
    await logEntry(w, "staffing.shift.cancel", "StaffShift", id, { assignmentId: s.assignmentId });
    if (s.assignment.status === "ACCEPTED" || s.assignment.status === "PENDING")
      await notifyAssignment({
        ...notifyTarget(w),
        assignmentId: s.assignment.id,
        kind: "CHANGED",
        occurrence: await scheduleVersion(s.assignment.id),
      });
    return null;
  },
);

// ---------------------------------------------------------------------------
// Check-in da equipe
// ---------------------------------------------------------------------------

export const registerCheck = defineAction(
  z.object({ ...base, shiftId: z.string() }),
  async ({ tenant, projectId, shiftId }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const r = await registerShiftCheck(
      prisma,
      { tenantId: w.tenantId, projectId, timeZone: w.tz },
      shiftId,
      w.viewer.user.name,
      new Date(),
    );
    if (!r.ok) throw new AppError(r.error);
    await logEntry(
      w,
      `staffing.${r.action === "CHECK_IN" ? "checkin" : "checkout"}`,
      "StaffShift",
      shiftId,
    );
    return r;
  },
);

export const scanCrewBadge = defineAction(
  z.object({ ...base, code: z.string().trim().min(1).max(500) }),
  async ({ tenant, projectId, code }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const r = await checkInCrew(
      prisma,
      { tenantId: w.tenantId, projectId, timeZone: w.tz },
      code,
      w.viewer.user.name,
      new Date(),
    );
    if (!r.ok) throw new AppError(r.error);
    await logEntry(
      w,
      `staffing.${r.action === "CHECK_IN" ? "checkin" : "checkout"}`,
      "Project",
      projectId,
      { via: "qr", name: r.name },
    );
    return r;
  },
);

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------

export const postStaffNotice = defineAction(
  z.object({
    ...base,
    assignmentId: z.string().nullable(),
    title: z.string().trim().min(2, "Dê um título ao aviso.").max(120),
    body: z.string().trim().min(2, "Escreva o aviso.").max(3000),
  }),
  async ({ tenant, projectId, assignmentId, title, body }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    if (
      assignmentId &&
      !(await w.db.staffAssignment.findFirst({ where: { id: assignmentId, projectId } }))
    )
      throw notFound("Pessoa não encontrada na escala.");
    const n = await w.db.staffNotice.create({
      data: {
        tenantId: w.tenantId,
        workspaceId: w.workspace.id,
        projectId,
        assignmentId,
        title,
        body,
        authorName: w.viewer.user.name,
        createdById: w.viewer.user.id,
      },
    });
    await logEntry(w, "staffing.notice.create", "StaffNotice", n.id, { title, assignmentId });
    const r = await notifyStaffNotice({ ...notifyTarget(w), noticeId: n.id });
    return r;
  },
);

export const deleteStaffNotice = defineAction(
  z.object({ ...base, id: z.string() }),
  async ({ tenant, projectId, id }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const r = await w.db.staffNotice.deleteMany({ where: { id, projectId } });
    if (!r.count) throw notFound("Aviso não encontrado.");
    await logEntry(w, "staffing.notice.delete", "StaffNotice", id);
    return null;
  },
);

// ---------------------------------------------------------------------------
// Recursos
// ---------------------------------------------------------------------------

export const bookResource = defineAction(
  z.object({
    ...base,
    resourceId: z.string(),
    date: z.string(),
    start: z.string(),
    endDate: z.string().default(""),
    end: z.string(),
    notes: text(300),
  }),
  async ({ tenant, projectId, resourceId, date, start, endDate, end, notes }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    // Reserva pode durar vários dias (diferente do turno)
    const startsAt = parseLocalDateTime(`${date}T${start}`, w.tz);
    const endsAt = parseLocalDateTime(`${endDate || date}T${end}`, w.tz);
    if (!startsAt) throw invalidFields({ date: "Informe a data e o horário de retirada." });
    if (!endsAt) throw invalidFields({ end: "Informe a data e o horário de devolução." });
    if (endsAt <= startsAt)
      throw invalidFields({ end: "A devolução precisa ser depois da retirada." });
    if (endsAt.getTime() - startsAt.getTime() > 45 * 86_400_000)
      throw invalidFields({ endDate: "Uma reserva vale por no máximo 45 dias." });
    const r = await saveBooking(prisma, w.scope, { resourceId, startsAt, endsAt, notes }, w.actor);
    if (!r.ok) throw new AppError(r.error);
    await logEntry(w, "staffing.resource.book", "ResourceBooking", r.bookingId, {
      resourceId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    });
    return { id: r.bookingId };
  },
);

export const cancelBooking = defineAction(
  z.object({ ...base, id: z.string() }),
  async ({ tenant, projectId, id }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const r = await w.db.resourceBooking.updateMany({
      where: { id, projectId, canceledAt: null },
      data: { canceledAt: new Date() },
    });
    if (!r.count) throw notFound("Reserva não encontrada.");
    await logEntry(w, "staffing.resource.cancel", "ResourceBooking", id);
    return null;
  },
);

// ---------------------------------------------------------------------------
// Configuração (lembretes)
// ---------------------------------------------------------------------------

export const saveStaffingSettings = defineAction(
  z.object({
    ...base,
    reminderDayBefore: z.boolean(),
    reminderHoursBefore: z.number().int().min(0).max(12),
  }),
  async ({ tenant, projectId, ...settings }) => {
    const w = await requireStaffingWriter(tenant, projectId);
    const staffing = staffingSettingsSchema.parse(settings);
    const current = (w.project.settings ?? {}) as Record<string, unknown>;
    await w.db.project.update({
      where: { id: projectId },
      data: { settings: { ...current, staffing } as Prisma.InputJsonValue },
    });
    await logEntry(w, "staffing.settings.update", "Project", projectId, staffing);
    return null;
  },
);
