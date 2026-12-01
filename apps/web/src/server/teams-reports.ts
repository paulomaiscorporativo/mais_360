import "server-only";
import { hoursByMember, isMonthKey, shiftMonth } from "@mais/core/teams";
import { parseLocalDateTime } from "@mais/core";
import type { CrewDb } from "./teams";

/**
 * Horas por colaborador num mês (turnos de escalas pendentes ou confirmadas,
 * que começam no mês no fuso do assinante). "Realizadas" = só turnos com
 * chegada e saída registradas no check-in da equipe.
 */
export async function crewHoursReport(db: CrewDb, month: string, timeZone: string) {
  if (!isMonthKey(month)) return [];
  const from = parseLocalDateTime(`${month}-01`, timeZone)!;
  const to = parseLocalDateTime(`${shiftMonth(month, 1)}-01`, timeZone)!;
  const shifts = await db.staffShift.findMany({
    where: {
      canceledAt: null,
      startsAt: { gte: from, lt: to },
      assignment: { status: { in: ["PENDING", "ACCEPTED"] } },
    },
    include: {
      crewMember: { select: { id: true, name: true, kind: true } },
      assignment: { select: { project: { select: { name: true } } } },
    },
  });
  const totals = hoursByMember(shifts);
  const info = new Map(
    shifts.map((s) => [s.crewMemberId, { name: s.crewMember.name, kind: s.crewMember.kind }]),
  );
  const projects = new Map<string, Set<string>>();
  for (const s of shifts) {
    const set = projects.get(s.crewMemberId) ?? new Set();
    set.add(s.assignment.project.name);
    projects.set(s.crewMemberId, set);
  }
  return totals
    .map((t) => ({
      ...t,
      name: info.get(t.crewMemberId)?.name ?? "",
      kind: info.get(t.crewMemberId)?.kind ?? "FREELANCER",
      projects: [...(projects.get(t.crewMemberId) ?? [])].sort(),
    }))
    .sort(
      (a, b) => b.scheduledMinutes - a.scheduledMinutes || a.name.localeCompare(b.name, "pt-BR"),
    );
}
