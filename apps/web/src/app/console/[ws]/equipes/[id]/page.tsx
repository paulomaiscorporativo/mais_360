import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatPhoneBR } from "@mais/core";
import {
  ABSENCE_KIND_LABEL,
  ASSIGNMENT_STATUS_LABEL,
  CREW_KIND_LABEL,
  dateKeyOf,
  describeShift,
  LOAN_STATUS_LABEL,
} from "@mais/core/teams";
import { guard } from "@/server/auth";
import { prisma } from "@/server/db";
import { crewAreaUrl } from "@/server/teams-notify";
import { crewManagers, requireCrew, userNames } from "@/server/teams";
import { MemberDetail } from "./member";

export const metadata: Metadata = { title: "Colaborador" };

export default async function CrewMemberPage({
  params,
}: {
  params: Promise<{ ws: string; id: string }>;
}) {
  const { ws, id } = await params;
  const c = await guard(requireCrew(ws));
  const m = await c.db.crewMember.findFirst({ where: { id, archivedAt: null } });
  if (!m) notFound();
  const now = new Date();
  const since = new Date(now.getTime() - 90 * 86_400_000);
  const [absences, assignments, loans, managers] = await Promise.all([
    c.db.crewAbsence.findMany({
      where: { crewMemberId: m.id, endDate: { gte: since } },
      orderBy: { startDate: "asc" },
    }),
    c.db.staffAssignment.findMany({
      where: { crewMemberId: m.id },
      include: {
        project: {
          select: {
            id: true,
            tenantId: true,
            name: true,
            slug: true,
            timezone: true,
            startsAt: true,
            tenant: { select: { slug: true, name: true, timezone: true } },
          },
        },
        shifts: { where: { canceledAt: null }, orderBy: { startsAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    c.db.crewLoan.findMany({
      where: { crewMemberId: m.id, endDate: { gte: since } },
      orderBy: { startDate: "desc" },
    }),
    crewManagers(c.workspaceId),
  ]);
  const names = await userNames([
    m.ownerUserId ?? "",
    ...loans.flatMap((l) => [l.requesterUserId, l.ownerUserId]),
  ]);
  const canEdit = c.isAdmin || !m.ownerUserId || m.ownerUserId === c.userId;

  // O gestor de equipe vê todas as escalas da pessoa, mas só ganha link para os
  // projetos que pode abrir (cliente e projeto com acesso); os demais ficam só como texto.
  const v = c.viewer;
  const seesAll = v.isPlatformStaff || c.role === "OWNER" || c.role === "ADMIN";
  const restricted = seesAll
    ? []
    : v.user.memberships.filter((ms) => !ms.allProjects && ms.role !== "ADMIN");
  const grants = restricted.length
    ? await prisma.projectAccess.findMany({
        where: { membershipId: { in: restricted.map((ms) => ms.id) } },
        select: { projectId: true },
      })
    : [];
  const granted = new Set(grants.map((g) => g.projectId));
  const canOpen = (project: { id: string; tenantId: string }) => {
    if (seesAll) return true;
    const ms = v.user.memberships.find((x) => x.tenantId === project.tenantId);
    if (!ms) return false;
    return ms.allProjects || ms.role === "ADMIN" || granted.has(project.id);
  };

  const escalas = assignments
    .map((a) => {
      const tz = a.project.timezone || a.project.tenant.timezone;
      const last = a.shifts.at(-1);
      return {
        id: a.id,
        project: a.project.name,
        client: a.project.tenant.name,
        href: canOpen(a.project)
          ? `/console/${ws}/clientes/${a.project.tenant.slug}/projetos/${a.project.slug}/escala`
          : null,
        role: a.role,
        status: a.status,
        statusLabel: ASSIGNMENT_STATUS_LABEL[a.status],
        shifts: a.shifts.map((s) => describeShift(s, tz)),
        past: !!last && last.endsAt < now,
        sortKey: a.shifts[0]?.startsAt.getTime() ?? a.project.startsAt?.getTime() ?? 0,
      };
    })
    .sort((a, b) => Number(a.past) - Number(b.past) || a.sortKey - b.sortKey);

  return (
    <MemberDetail
      ws={ws}
      areaUrl={crewAreaUrl(ws)}
      canEdit={canEdit}
      isAdmin={c.isAdmin}
      isOwnedByOther={!!m.ownerUserId && m.ownerUserId !== c.userId}
      managers={managers.filter((x) => x.manages).map((x) => ({ userId: x.userId, name: x.name }))}
      member={{
        form: {
          id: m.id,
          name: m.name,
          email: m.email,
          phone: m.phone ? formatPhoneBR(m.phone) : "",
          kind: m.kind,
          skills: m.skills,
          city: m.city,
          notes: m.notes,
          active: m.active,
          ownerUserId: m.ownerUserId,
          dailyRate:
            m.dailyRateCents != null
              ? (m.dailyRateCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })
              : "",
        },
        kindLabel: CREW_KIND_LABEL[m.kind],
        owner: m.ownerUserId ? (names.get(m.ownerUserId) ?? "") : "",
        lastLogin: m.lastLoginAt
          ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(m.lastLoginAt)
          : "",
      }}
      absences={absences.map((a) => ({
        id: a.id,
        label: ABSENCE_KIND_LABEL[a.kind],
        kind: a.kind,
        startDate: dateKeyOf(a.startDate),
        endDate: dateKeyOf(a.endDate),
        notes: a.notes,
      }))}
      escalas={escalas}
      loans={loans.map((l) => ({
        id: l.id,
        status: l.status,
        statusLabel: LOAN_STATUS_LABEL[l.status],
        requester: names.get(l.requesterUserId) ?? "",
        startDate: dateKeyOf(l.startDate),
        endDate: dateKeyOf(l.endDate),
        projectLabel: l.projectLabel,
      }))}
    />
  );
}
