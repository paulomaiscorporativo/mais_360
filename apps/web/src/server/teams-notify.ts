import "server-only";
import { crewMessage, describeShift, type CrewNoticeKind } from "@mais/core/teams";
import { queueCrewMessage } from "@mais/messaging";
import { prisma } from "./db";
import { env } from "./env";
import { modulesForTenant } from "./modules";

/**
 * Notificações da escala pelo módulo Comunicação — SÓ quando ele está ativo no
 * cliente do projeto (checado aqui, no servidor). Sem Comunicação, nada é
 * enviado: a escala, as mudanças e os avisos continuam visíveis na área do
 * colaborador (/escala/<assinante>). Falha de enfileiramento nunca derruba a
 * ação do gestor: registra e segue.
 */

export const crewAreaUrl = (wsSlug: string) =>
  `${env.APP_URL.replace(/\/+$/, "")}/escala/${wsSlug}`;

export type NotifyOutcome = { queued: number; communication: boolean };

async function communicationActive(tenant: { id: string; workspaceId: string }) {
  return (await modulesForTenant(tenant)).has("COMMUNICATION");
}

export async function notifyAssignment(input: {
  tenant: { id: string; workspaceId: string };
  workspaceSlug: string;
  assignmentId: string;
  kind: Extract<CrewNoticeKind, "ASSIGNED" | "CHANGED" | "CANCELED">;
  /** Ocorrência (alterações e reconvites geram mensagens novas) */
  occurrence?: string;
}): Promise<NotifyOutcome> {
  try {
    if (!(await communicationActive(input.tenant))) return { queued: 0, communication: false };
    const a = await prisma.staffAssignment.findFirst({
      where: { id: input.assignmentId, tenantId: input.tenant.id },
      include: {
        crewMember: true,
        project: {
          select: { id: true, name: true, timezone: true, tenant: { select: { timezone: true } } },
        },
        shifts: { where: { canceledAt: null }, orderBy: { startsAt: "asc" } },
      },
    });
    if (!a || !a.crewMember.active) return { queued: 0, communication: true };
    const tz = a.project.timezone || a.project.tenant.timezone;
    const shifts = a.shifts.map((s) => {
      const where = [s.location, s.meetingPoint && `encontro: ${s.meetingPoint}`]
        .filter(Boolean)
        .join(" · ");
      return `${describeShift(s, tz)}${where ? ` — ${where}` : ""}`;
    });
    const r = await queueCrewMessage(prisma, {
      tenantId: input.tenant.id,
      projectId: a.project.id,
      recipient: { crewMemberId: a.crewMember.id, ...a.crewMember },
      kind: input.kind,
      entityId: a.id,
      occurrence: input.occurrence,
      message: crewMessage(input.kind, {
        firstName: a.crewMember.name.split(/\s+/)[0] ?? "",
        projectName: a.project.name,
        role: a.role,
        shifts,
        areaUrl: crewAreaUrl(input.workspaceSlug),
      }),
    });
    return { queued: r.filter((x) => x.status === "QUEUED").length, communication: true };
  } catch (err) {
    console.error("[equipes] falha ao enfileirar aviso da escala", err);
    return { queued: 0, communication: true };
  }
}

export async function notifyStaffNotice(input: {
  tenant: { id: string; workspaceId: string };
  workspaceSlug: string;
  noticeId: string;
}): Promise<NotifyOutcome> {
  try {
    if (!(await communicationActive(input.tenant))) return { queued: 0, communication: false };
    const n = await prisma.staffNotice.findFirst({
      where: { id: input.noticeId, tenantId: input.tenant.id },
      include: { project: { select: { id: true, name: true } } },
    });
    if (!n) return { queued: 0, communication: true };
    const targets = await prisma.staffAssignment.findMany({
      where: {
        tenantId: input.tenant.id,
        projectId: n.projectId,
        status: { in: ["PENDING", "ACCEPTED"] },
        ...(n.assignmentId ? { id: n.assignmentId } : {}),
        crewMember: { active: true },
      },
      include: { crewMember: true },
    });
    let queued = 0;
    for (const a of targets) {
      const r = await queueCrewMessage(prisma, {
        tenantId: input.tenant.id,
        projectId: n.projectId,
        recipient: { crewMemberId: a.crewMember.id, ...a.crewMember },
        kind: "NOTICE",
        entityId: n.id,
        occurrence: a.id,
        message: crewMessage("NOTICE", {
          firstName: a.crewMember.name.split(/\s+/)[0] ?? "",
          projectName: n.project.name,
          role: a.role,
          shifts: [],
          areaUrl: crewAreaUrl(input.workspaceSlug),
          notice: { title: n.title, body: n.body },
        }),
      });
      queued += r.filter((x) => x.status === "QUEUED").length;
    }
    return { queued, communication: true };
  } catch (err) {
    console.error("[equipes] falha ao enfileirar aviso", err);
    return { queued: 0, communication: true };
  }
}
