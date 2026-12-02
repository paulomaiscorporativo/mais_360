import type { Metadata } from "next";
import { foldText, formatPhoneBR, toLocalDate } from "@mais/core";
import { CREW_KIND_LABEL, dateKeyOf } from "@mais/core/teams";
import { guard } from "@/server/auth";
import { crewManagers, crewTimeZone, requireCrew, userNames } from "@/server/teams";
import { CrewDirectory, type CrewRow } from "./directory";

export const metadata: Metadata = { title: "Equipes de eventos" };

export default async function CrewPage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<{ q?: string; funcao?: string; situacao?: string }>;
}) {
  const { ws } = await params;
  const sp = await searchParams;
  const c = await guard(requireCrew(ws));
  const situacao = sp.situacao === "inativos" || sp.situacao === "todos" ? sp.situacao : "ativos";
  const q = foldText(sp.q ?? "").trim();
  const now = new Date();
  const today = new Date(`${toLocalDate(now, crewTimeZone())}T00:00:00Z`);

  const [members, managers] = await Promise.all([
    c.db.crewMember.findMany({
      where: {
        archivedAt: null,
        ...(situacao === "ativos"
          ? { active: true }
          : situacao === "inativos"
            ? { active: false }
            : {}),
        ...(q ? { searchText: { contains: q } } : {}),
        ...(sp.funcao ? { skills: { has: sp.funcao } } : {}),
      },
      orderBy: { name: "asc" },
      include: {
        absences: { where: { startDate: { lte: today }, endDate: { gte: today } }, take: 1 },
        _count: {
          select: {
            shifts: {
              where: {
                canceledAt: null,
                startsAt: { gte: now },
                assignment: { status: { in: ["PENDING", "ACCEPTED"] } },
              },
            },
          },
        },
      },
    }),
    crewManagers(c.workspaceId),
  ]);
  const allSkills = await c.db.crewMember.findMany({
    where: { archivedAt: null },
    select: { skills: true },
  });
  const skills = [...new Set(allSkills.flatMap((m) => m.skills))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
  const owners = await userNames(members.map((m) => m.ownerUserId ?? ""));

  const rows: CrewRow[] = members.map((m) => ({
    id: m.id,
    name: m.name,
    contact: m.email || (m.phone ? formatPhoneBR(m.phone) : ""),
    kind: CREW_KIND_LABEL[m.kind],
    skills: m.skills,
    owner: m.ownerUserId ? (owners.get(m.ownerUserId) ?? "") : "",
    mine: c.isAdmin || !m.ownerUserId || m.ownerUserId === c.userId,
    active: m.active,
    upcoming: m._count.shifts,
    absentUntil: m.absences[0] ? dateKeyOf(m.absences[0].endDate) : null,
  }));

  return (
    <CrewDirectory
      ws={ws}
      rows={rows}
      skills={skills}
      filters={{ q: sp.q ?? "", funcao: sp.funcao ?? "", situacao }}
      isAdmin={c.isAdmin}
      managers={managers.filter((m) => m.manages).map((m) => ({ userId: m.userId, name: m.name }))}
    />
  );
}
