import "server-only";
import { cache } from "react";
import { crewAuthority, type CrewAuthority } from "@mais/core";
import { requireWorkspace } from "./auth";
import { prisma } from "./db";
import { forbidden, notFound } from "./errors";
import { env } from "./env";
import { modulesForWorkspace } from "./modules";
import { requireProjectWriter } from "./projects";

/**
 * EQUIPES DE EVENTOS — acesso no nível do ASSINANTE (docs/EQUIPES.md).
 *
 * A equipe, os recursos, os afastamentos e os empréstimos pertencem ao
 * assinante. `crewDb(ctx)` faz para eles o que `tenantDb` faz para os dados de
 * cliente: injeta `workspaceId` em toda leitura/escrita dos modelos do módulo.
 * Um assinante nunca enxerga a equipe de outro, mesmo com um id adivinhado.
 *
 * Os dados ligados a projeto (escala, turnos, reservas, avisos) também levam
 * `tenantId` e, nas telas do projeto, passam por `tenantDb` (server/projects.ts).
 */

/** Modelos com `workspaceId` próprios do módulo (escopo injetado por crewDb). */
const CREW_MODELS = new Set([
  "CrewMember",
  "CrewManager",
  "CrewAccessCode",
  "CrewAbsence",
  "CrewLoan",
  "CrewResource",
  "StaffAssignment",
  "StaffShift",
  "StaffNotice",
  "ResourceBooking",
]);

const WHERE_OPS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "delete",
  "deleteMany",
  "upsert",
]);

type AnyArgs = Record<string, unknown> & {
  where?: Record<string, unknown>;
  data?: unknown;
  create?: Record<string, unknown>;
};

export function crewDb(ctx: { workspaceId: string }) {
  const { workspaceId } = ctx;
  return prisma.$extends({
    name: "crew-scope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!model || !CREW_MODELS.has(model)) return query(args);
          const a = (args ?? {}) as AnyArgs;
          if (WHERE_OPS.has(operation)) a.where = { ...(a.where ?? {}), workspaceId };
          if (operation === "create")
            a.data = { ...(a.data as Record<string, unknown>), workspaceId };
          if (operation === "createMany" || operation === "createManyAndReturn") {
            const rows = Array.isArray(a.data) ? a.data : [a.data];
            a.data = rows.map((r) => ({ ...(r as Record<string, unknown>), workspaceId }));
          }
          if (operation === "upsert") a.create = { ...(a.create ?? {}), workspaceId };
          return query(a as typeof args);
        },
      },
    },
  });
}

export type CrewDb = ReturnType<typeof crewDb>;

async function loadCrewContext(wsSlug: string) {
  const ctx = await requireWorkspace(wsSlug, "OPERATOR");
  const modules = await modulesForWorkspace(ctx.workspace.id);
  if (!modules.has("EVENT_TEAMS"))
    throw notFound("Equipes de eventos não faz parte do plano deste assinante.");
  const designated = !!(await prisma.crewManager.findUnique({
    where: {
      workspaceId_userId: { workspaceId: ctx.workspace.id, userId: ctx.viewer.user.id },
    },
    select: { userId: true },
  }));
  const authority = crewAuthority({ workspaceRole: ctx.role, designated });
  if (!authority) throw forbidden("Você não é gestor de equipe neste assinante.");
  return {
    ...ctx,
    workspaceId: ctx.workspace.id,
    userId: ctx.viewer.user.id,
    authority: authority as CrewAuthority,
    isAdmin: authority === "admin",
    modules,
    db: crewDb({ workspaceId: ctx.workspace.id }),
  };
}

/** Gestor de equipe do assinante (admin ou designado). Memoizado por requisição. */
export const requireCrew = cache(loadCrewContext);

export type CrewContext = Awaited<ReturnType<typeof loadCrewContext>>;

/**
 * Autoridade sobre a equipe sem lançar erro (para telas do projeto decidirem
 * se mostram edição). null = não gerencia equipe.
 */
export async function crewAuthorityFor(
  workspace: { id: string },
  viewer: {
    user: { id: string; workspaces: { workspaceId: string; role: string }[] };
    isSuperadmin: boolean;
    isPlatformStaff: boolean;
  },
): Promise<CrewAuthority | null> {
  if (viewer.isSuperadmin) return "admin";
  const role = viewer.isPlatformStaff
    ? "ADMIN"
    : (viewer.user.workspaces.find((w) => w.workspaceId === workspace.id)?.role ?? null);
  if (!role) return null;
  const designated = !!(await prisma.crewManager.findUnique({
    where: { workspaceId_userId: { workspaceId: workspace.id, userId: viewer.user.id } },
    select: { userId: true },
  }));
  return crewAuthority({
    workspaceRole: role as "OWNER" | "ADMIN" | "OPERATOR" | "FINANCE",
    designated,
  });
}

export function crewBase(ws: string) {
  return `/console/${ws}/equipes`;
}

/** Nomes dos usuários (gestores) por id, para exibir o "dono" de cada pessoa. */
export async function userNames(ids: Iterable<string>): Promise<Map<string, string>> {
  const list = [...new Set(ids)].filter(Boolean);
  if (!list.length) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: list } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Gestores possíveis (dono/admin + designados), para o seletor de responsável. */
export async function crewManagers(workspaceId: string) {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, user: { active: true } },
    include: { user: { select: { id: true, name: true, email: true } }, crewManager: true },
    orderBy: { createdAt: "asc" },
  });
  return members.map((m) => ({
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    designated: !!m.crewManager,
    manages: m.role === "OWNER" || m.role === "ADMIN" || !!m.crewManager,
  }));
}

// ---------------------------------------------------------------------------
// Escala dentro do projeto
// ---------------------------------------------------------------------------

/**
 * Para Server Actions da aba "Escala": exige o recurso STAFFING ligado no
 * projeto (módulo Equipes de eventos ativo no cliente), papel de edição no
 * projeto E autoridade sobre a equipe do assinante.
 */
export async function requireStaffingWriter(tenantSlug: string, projectId: string) {
  const p = await requireProjectWriter(tenantSlug, projectId);
  if (!p.features.has("STAFFING")) throw notFound("A escala não está ligada neste projeto.");
  const authority = await crewAuthorityFor(p.workspace, p.viewer);
  if (!authority) throw forbidden("Só gestores de equipe montam a escala.");
  const tz = p.project.timezone ?? p.tenant.timezone;
  return {
    ...p,
    tz,
    authority,
    actor: { userId: p.viewer.user.id, authority, name: p.viewer.user.name },
    scope: {
      workspaceId: p.workspace.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      timeZone: tz,
      startsAt: p.project.startsAt,
      endsAt: p.project.endsAt,
    },
  };
}

/**
 * Fuso das telas do assinante (calendário geral, "afastado hoje"): o
 * assinante não tem fuso próprio, vale o padrão da plataforma. Turnos são
 * sempre exibidos no fuso do PROJETO.
 */
export const crewTimeZone = () => env.DEFAULT_TIMEZONE;
