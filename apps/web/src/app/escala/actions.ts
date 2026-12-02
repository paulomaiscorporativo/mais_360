"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { consoleAccess } from "@mais/core/workspaces";
import { defineAction } from "@/server/action";
import { audit } from "@/server/audit";
import {
  consumeCrewLink,
  crewLogout,
  currentCrewMember,
  requestCrewAccess,
  verifyCrewCode,
} from "@/server/crew-session";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { changeAssignmentStatus } from "@/server/teams-core";

/** Área do colaborador: pedir código, entrar, responder à escala, sair. */

export const askCrewCode = defineAction(
  z.object({
    ws: z.string(),
    contact: z.string().trim().min(3, "Informe seu e-mail ou celular.").max(160),
  }),
  async ({ ws, contact }) => requestCrewAccess(ws, contact),
);

export const enterWithCode = defineAction(
  z.object({
    ws: z.string(),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "O código tem 6 números."),
  }),
  async ({ ws, code }) => {
    await verifyCrewCode(ws, code);
    return { href: `/escala/${ws}` };
  },
);

export async function enterWithLink(token: string) {
  let slug: string;
  try {
    slug = await consumeCrewLink(token);
  } catch (err) {
    if (err instanceof AppError) redirect(`/escala/acesso/${token}?erro=1`);
    throw err;
  }
  redirect(`/escala/${slug}`);
}

export const respondToStaffing = defineAction(
  z.object({
    ws: z.string(),
    assignmentId: z.string(),
    accept: z.boolean(),
    reason: z.string().trim().max(500).default(""),
  }),
  async ({ ws, assignmentId, accept, reason }) => {
    const me = await currentCrewMember(ws);
    if (!me) throw new AppError("Sua sessão expirou. Entre de novo.", "UNAUTHENTICATED");
    if (consoleAccess(me.workspace.status) !== "full")
      throw new AppError("A escala está somente para consulta no momento.");
    const a = await prisma.staffAssignment.findFirst({
      where: { id: assignmentId, workspaceId: me.workspace.id, crewMemberId: me.member.id },
      select: { tenantId: true, projectId: true },
    });
    if (!a) throw new AppError("Escala não encontrada.", "NOT_FOUND");
    const r = await changeAssignmentStatus(prisma, {
      workspaceId: me.workspace.id,
      assignmentId,
      crewMemberId: me.member.id,
      to: accept ? "ACCEPTED" : "DECLINED",
      actor: "CREW",
      reason,
      now: new Date(),
    });
    if (!r.ok) throw new AppError(r.error);
    if (r.changed)
      await audit({
        action: accept ? "staffing.assignment.accept" : "staffing.assignment.decline",
        actorType: "PERSON",
        actorLabel: me.member.name,
        tenantId: a.tenantId,
        projectId: a.projectId,
        entityType: "StaffAssignment",
        entityId: assignmentId,
        data: { crewMemberId: me.member.id, reason },
      });
    return null;
  },
);

export async function leaveCrewArea(ws: string) {
  await crewLogout();
  redirect(`/escala/${ws}/entrar`);
}
