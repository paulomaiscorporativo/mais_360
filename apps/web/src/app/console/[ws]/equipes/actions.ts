"use server";

import { z } from "zod";
import {
  crewManagerDesignationProblem,
  foldText,
  normalizeEmail,
  normalizePhone,
} from "@mais/core";
import {
  ABSENCE_KINDS,
  CREW_KINDS,
  dateFromKey,
  loanRequestProblem,
  normalizeSkills,
  RESOURCE_KINDS,
  RESOURCE_STATUSES,
} from "@mais/core/teams";
import { defineAction } from "@/server/action";
import { audit } from "@/server/audit";
import { revokeCrewSessions } from "@/server/crew-session";
import { prisma } from "@/server/db";
import { AppError, forbidden, invalidFields, notFound } from "@/server/errors";
import { requireCrew } from "@/server/teams";
import { decideLoan } from "@/server/teams-core";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data.");

// ---------------------------------------------------------------------------
// Pessoas da equipe
// ---------------------------------------------------------------------------

export const saveCrewMember = defineAction(
  z.object({
    ws: z.string(),
    id: z.string().nullable(),
    name: z.string().trim().min(2, "Informe o nome completo.").max(120),
    email: z.string().trim().max(160).default(""),
    phone: z.string().trim().max(40).default(""),
    kind: z.enum(CREW_KINDS),
    skills: z.array(z.string()).max(30).default([]),
    city: z.string().trim().max(80).default(""),
    notes: z.string().trim().max(2000).default(""),
    active: z.boolean(),
    ownerUserId: z.string().nullable(),
    dailyRate: z.string().trim().max(20).default(""),
  }),
  async (input) => {
    const c = await requireCrew(input.ws);
    const email = input.email ? normalizeEmail(input.email) : "";
    if (input.email && !z.string().email().safeParse(email).success)
      throw invalidFields({ email: "Informe um e-mail válido." });
    const phone = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && !phone) throw invalidFields({ phone: "Informe o celular com DDD." });
    if (!email && !phone)
      throw invalidFields({
        email: "Informe e-mail ou celular: é por eles que a pessoa recebe o acesso à escala.",
      });
    let dailyRateCents: number | null = null;
    if (input.dailyRate) {
      const n = Number(input.dailyRate.replace(/\./g, "").replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 100_000)
        throw invalidFields({ dailyRate: "Informe um valor como 350,00." });
      dailyRateCents = Math.round(n * 100);
    }
    // Responsável: gestor do próprio assinante. Gestor designado só atribui a si mesmo.
    let ownerUserId = input.ownerUserId;
    if (ownerUserId) {
      const ok = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: c.workspaceId, userId: ownerUserId } },
      });
      if (!ok) throw invalidFields({ ownerUserId: "Escolha um gestor deste assinante." });
    }
    if (!c.isAdmin) {
      if (input.id) {
        const cur = await c.db.crewMember.findFirst({ where: { id: input.id } });
        if (!cur) throw notFound("Colaborador não encontrado.");
        if (cur.ownerUserId && cur.ownerUserId !== c.userId)
          throw forbidden("Só o gestor responsável (ou um administrador) edita este cadastro.");
      }
      ownerUserId = c.userId;
    }
    const skills = normalizeSkills(input.skills);
    const data = {
      name: input.name,
      email,
      emailNorm: email,
      phone: phone?.e164 ?? "",
      kind: input.kind,
      skills,
      city: input.city,
      notes: input.notes,
      active: input.active,
      ownerUserId,
      dailyRateCents,
      currency: "BRL",
      searchText: foldText([input.name, email, input.city, ...skills].join(" ")),
    };
    // Contato único dentro do assinante
    const dup = await c.db.crewMember.findFirst({
      where: {
        archivedAt: null,
        ...(input.id ? { NOT: { id: input.id } } : {}),
        OR: [...(email ? [{ emailNorm: email }] : []), ...(phone ? [{ phone: phone.e164 }] : [])],
      },
      select: { name: true },
    });
    if (dup) throw new AppError(`${dup.name} já está cadastrado com este e-mail ou celular.`);

    let id = input.id;
    if (id) {
      const r = await c.db.crewMember.updateMany({ where: { id, archivedAt: null }, data });
      if (!r.count) throw notFound("Colaborador não encontrado.");
      if (!input.active) await revokeCrewSessions(id);
    } else {
      id = (await c.db.crewMember.create({ data: { ...data, workspaceId: c.workspaceId } })).id;
    }
    await audit({
      action: input.id ? "crew.member.update" : "crew.member.create",
      userId: c.userId,
      entityType: "CrewMember",
      entityId: id,
      data: { workspaceId: c.workspaceId, name: input.name, active: input.active, ownerUserId },
    });
    return { id };
  },
);

export const archiveCrewMember = defineAction(
  z.object({ ws: z.string(), id: z.string() }),
  async ({ ws, id }) => {
    const c = await requireCrew(ws);
    const m = await c.db.crewMember.findFirst({ where: { id, archivedAt: null } });
    if (!m) throw notFound("Colaborador não encontrado.");
    if (!c.isAdmin && m.ownerUserId && m.ownerUserId !== c.userId)
      throw forbidden("Só o gestor responsável (ou um administrador) remove este cadastro.");
    const future = await c.db.staffShift.count({
      where: {
        crewMemberId: id,
        canceledAt: null,
        startsAt: { gt: new Date() },
        assignment: { status: { in: ["PENDING", "ACCEPTED"] } },
      },
    });
    if (future)
      throw new AppError(
        `${m.name} tem ${future} turno(s) futuro(s). Retire da escala antes de remover o cadastro.`,
      );
    await c.db.crewMember.updateMany({
      where: { id },
      data: { archivedAt: new Date(), active: false },
    });
    await revokeCrewSessions(id);
    await audit({
      action: "crew.member.archive",
      userId: c.userId,
      entityType: "CrewMember",
      entityId: id,
      data: { workspaceId: c.workspaceId, name: m.name },
    });
    return null;
  },
);

export const endCrewSessions = defineAction(
  z.object({ ws: z.string(), id: z.string() }),
  async ({ ws, id }) => {
    const c = await requireCrew(ws);
    const m = await c.db.crewMember.findFirst({ where: { id } });
    if (!m) throw notFound("Colaborador não encontrado.");
    await revokeCrewSessions(id);
    await audit({
      action: "crew.member.sessions.revoke",
      userId: c.userId,
      entityType: "CrewMember",
      entityId: id,
      data: { workspaceId: c.workspaceId },
    });
    return null;
  },
);

// ---------------------------------------------------------------------------
// Afastamentos
// ---------------------------------------------------------------------------

export const saveAbsence = defineAction(
  z.object({
    ws: z.string(),
    crewMemberId: z.string(),
    kind: z.enum(ABSENCE_KINDS),
    startDate: dateKey,
    endDate: dateKey,
    notes: z.string().trim().max(500).default(""),
  }),
  async (input) => {
    const c = await requireCrew(input.ws);
    const m = await c.db.crewMember.findFirst({ where: { id: input.crewMemberId } });
    if (!m) throw notFound("Colaborador não encontrado.");
    const start = dateFromKey(input.startDate);
    const end = dateFromKey(input.endDate);
    if (!start) throw invalidFields({ startDate: "Data inválida." });
    if (!end) throw invalidFields({ endDate: "Data inválida." });
    if (end < start)
      throw invalidFields({ endDate: "A volta precisa ser igual ou depois da saída." });
    const a = await c.db.crewAbsence.create({
      data: {
        workspaceId: c.workspaceId,
        crewMemberId: m.id,
        kind: input.kind,
        startDate: start,
        endDate: end,
        notes: input.notes,
        createdById: c.userId,
      },
    });
    // Escalas já marcadas no período: o gestor precisa saber
    const clashes = await c.db.staffShift.count({
      where: {
        crewMemberId: m.id,
        canceledAt: null,
        assignment: { status: { in: ["PENDING", "ACCEPTED"] } },
        startsAt: { lt: new Date(end.getTime() + 2 * 86_400_000) },
        endsAt: { gt: new Date(start.getTime() - 86_400_000) },
      },
    });
    await audit({
      action: "crew.absence.create",
      userId: c.userId,
      entityType: "CrewAbsence",
      entityId: a.id,
      data: {
        workspaceId: c.workspaceId,
        crewMemberId: m.id,
        kind: input.kind,
        startDate: input.startDate,
        endDate: input.endDate,
      },
    });
    return { id: a.id, clashes };
  },
);

export const deleteAbsence = defineAction(
  z.object({ ws: z.string(), id: z.string() }),
  async ({ ws, id }) => {
    const c = await requireCrew(ws);
    const a = await c.db.crewAbsence.findFirst({ where: { id } });
    if (!a) throw notFound("Afastamento não encontrado.");
    await c.db.crewAbsence.deleteMany({ where: { id } });
    await audit({
      action: "crew.absence.delete",
      userId: c.userId,
      entityType: "CrewAbsence",
      entityId: id,
      data: { workspaceId: c.workspaceId, crewMemberId: a.crewMemberId },
    });
    return null;
  },
);

// ---------------------------------------------------------------------------
// Recursos
// ---------------------------------------------------------------------------

export const saveResource = defineAction(
  z.object({
    ws: z.string(),
    id: z.string().nullable(),
    name: z.string().trim().min(2, "Dê um nome ao recurso.").max(120),
    kind: z.enum(RESOURCE_KINDS),
    identifier: z.string().trim().max(80).default(""),
    notes: z.string().trim().max(1000).default(""),
    status: z.enum(RESOURCE_STATUSES),
    kioskDeviceId: z.string().nullable().default(null),
  }),
  async ({ ws, id, kioskDeviceId, ...data }) => {
    const c = await requireCrew(ws);
    // Vínculo opcional com totem: só se o aparelho for de um cliente deste assinante
    // com Autoatendimento ativo. Sem o módulo, o campo simplesmente não aparece.
    let kiosk: string | null = null;
    if (kioskDeviceId) {
      const device = await prisma.kioskDevice.findFirst({
        where: { id: kioskDeviceId, project: { tenant: { workspaceId: c.workspaceId } } },
        select: { id: true },
      });
      if (!device) throw invalidFields({ kioskDeviceId: "Totem não encontrado neste assinante." });
      kiosk = device.id;
    }
    let rid = id;
    if (id) {
      const r = await c.db.crewResource.updateMany({
        where: { id },
        data: { ...data, kioskDeviceId: kiosk },
      });
      if (!r.count) throw notFound("Recurso não encontrado.");
    } else {
      rid = (
        await c.db.crewResource.create({
          data: { ...data, kioskDeviceId: kiosk, workspaceId: c.workspaceId },
        })
      ).id;
    }
    await audit({
      action: id ? "crew.resource.update" : "crew.resource.create",
      userId: c.userId,
      entityType: "CrewResource",
      entityId: rid ?? "",
      data: { workspaceId: c.workspaceId, name: data.name, status: data.status },
    });
    return { id: rid };
  },
);

// ---------------------------------------------------------------------------
// Empréstimos entre gestores
// ---------------------------------------------------------------------------

export const requestLoan = defineAction(
  z.object({
    ws: z.string(),
    crewMemberId: z.string(),
    startDate: dateKey,
    endDate: dateKey,
    projectLabel: z.string().trim().max(160).default(""),
    message: z.string().trim().max(500).default(""),
  }),
  async (input) => {
    const c = await requireCrew(input.ws);
    const m = await c.db.crewMember.findFirst({
      where: { id: input.crewMemberId, archivedAt: null },
    });
    if (!m) throw notFound("Colaborador não encontrado.");
    const problem = loanRequestProblem({
      actorUserId: c.userId,
      ownerUserId: m.ownerUserId,
      memberName: m.name,
      startDate: input.startDate,
      endDate: input.endDate,
    });
    if (problem) throw new AppError(problem);
    const open = await c.db.crewLoan.findFirst({
      where: {
        crewMemberId: m.id,
        requesterUserId: c.userId,
        status: "PENDING",
        startDate: { lte: dateFromKey(input.endDate)! },
        endDate: { gte: dateFromKey(input.startDate)! },
      },
    });
    if (open) throw new AppError("Você já tem um pedido aberto para este período.");
    const loan = await c.db.crewLoan.create({
      data: {
        workspaceId: c.workspaceId,
        crewMemberId: m.id,
        requesterUserId: c.userId,
        ownerUserId: m.ownerUserId!,
        startDate: dateFromKey(input.startDate)!,
        endDate: dateFromKey(input.endDate)!,
        projectLabel: input.projectLabel,
        message: input.message,
      },
    });
    await audit({
      action: "crew.loan.request",
      userId: c.userId,
      entityType: "CrewLoan",
      entityId: loan.id,
      data: {
        workspaceId: c.workspaceId,
        crewMemberId: m.id,
        ownerUserId: m.ownerUserId,
        startDate: input.startDate,
        endDate: input.endDate,
        projectLabel: input.projectLabel,
      },
    });
    return { id: loan.id };
  },
);

export const answerLoan = defineAction(
  z.object({
    ws: z.string(),
    id: z.string(),
    action: z.enum(["APPROVE", "REJECT", "CANCEL"]),
    note: z.string().trim().max(500).default(""),
  }),
  async ({ ws, id, action, note }) => {
    const c = await requireCrew(ws);
    const r = await decideLoan(prisma, {
      workspaceId: c.workspaceId,
      loanId: id,
      action,
      actor: { userId: c.userId, authority: c.authority },
      note,
      now: new Date(),
    });
    if (!r.ok) throw new AppError(r.error);
    await audit({
      action: `crew.loan.${action.toLowerCase()}`,
      userId: c.userId,
      entityType: "CrewLoan",
      entityId: id,
      data: {
        workspaceId: c.workspaceId,
        crewMemberId: r.loan.crewMemberId,
        requesterUserId: r.loan.requesterUserId,
        ownerUserId: r.loan.ownerUserId,
        note,
      },
    });
    return null;
  },
);

// ---------------------------------------------------------------------------
// Gestores de equipe
// ---------------------------------------------------------------------------

export const setCrewManager = defineAction(
  z.object({ ws: z.string(), userId: z.string(), designated: z.boolean() }),
  async ({ ws, userId, designated }) => {
    const c = await requireCrew(ws);
    const target = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: c.workspaceId, userId } },
    });
    if (!target) throw notFound("Membro não encontrado neste assinante.");
    const problem = crewManagerDesignationProblem({ actorRole: c.role, targetRole: target.role });
    if (problem) throw new AppError(problem);
    if (designated)
      await prisma.crewManager.upsert({
        where: { workspaceId_userId: { workspaceId: c.workspaceId, userId } },
        create: { workspaceId: c.workspaceId, userId },
        update: {},
      });
    else await prisma.crewManager.deleteMany({ where: { workspaceId: c.workspaceId, userId } });
    await audit({
      action: designated ? "crew.manager.grant" : "crew.manager.revoke",
      userId: c.userId,
      entityType: "User",
      entityId: userId,
      data: { workspaceId: c.workspaceId },
    });
    return null;
  },
);
