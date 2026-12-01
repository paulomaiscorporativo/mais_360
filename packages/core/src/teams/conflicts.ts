import {
  ABSENCE_KIND_LABEL,
  type AbsenceKind,
  type AssignmentStatus,
  type CrewKind,
} from "./labels";
import {
  dateRangesIntersect,
  describeShift,
  durationMinutes,
  formatMinutes,
  localDateSpan,
  LONG_SHIFT_HOURS,
  MIN_REST_HOURS,
  overlaps,
  type Interval,
} from "./time";

/**
 * Conflitos automáticos da escala e dos recursos. `block` impede a gravação;
 * `warn` pede confirmação explícita do gestor (fica registrado na auditoria).
 *
 *   • pessoa em turnos sobrepostos (qualquer projeto)        → bloqueia
 *   • férias ou atestado no dia do turno                      → bloqueia
 *   • folga ou outro afastamento no dia do turno              → avisa
 *   • colaborador inativo ou removido                         → bloqueia
 *   • descanso menor que 11h entre jornadas (colaborador fixo) → avisa
 *   • turno com mais de 12h                                    → avisa
 *   • recurso já reservado no período                          → bloqueia
 *   • recurso em manutenção ou fora de uso                     → bloqueia
 */

export type ConflictKind =
  | "ARCHIVED"
  | "INACTIVE"
  | "OVERLAP"
  | "ABSENCE"
  | "REST"
  | "LONG_SHIFT"
  | "RESOURCE_OVERLAP"
  | "RESOURCE_UNAVAILABLE";

export type Conflict = {
  kind: ConflictKind;
  severity: "block" | "warn";
  message: string;
  /** Id do turno, afastamento ou reserva em conflito. */
  ref?: string;
};

export type ExistingShift = Interval & { id: string; projectId: string; projectName: string };
export type AbsenceRange = {
  id?: string;
  kind: AbsenceKind;
  /** "AAAA-MM-DD", inclusivo */
  startDate: string;
  endDate: string;
};

/** Afastamentos que bloqueiam (os demais só avisam). */
const BLOCKING_ABSENCES: ReadonlySet<AbsenceKind> = new Set(["VACATION", "MEDICAL_LEAVE"]);

/** Um turno ocupa a pessoa enquanto a escala está pendente ou confirmada e o turno não foi cancelado. */
export function shiftOccupies(s: {
  canceledAt: Date | null;
  assignmentStatus: AssignmentStatus;
}): boolean {
  return !s.canceledAt && (s.assignmentStatus === "PENDING" || s.assignmentStatus === "ACCEPTED");
}

/** "2026-12-10" → "10/12". */
export const shortDate = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

function rangeLabel(a: { startDate: string; endDate: string }) {
  return a.startDate === a.endDate
    ? `em ${shortDate(a.startDate)}`
    : `de ${shortDate(a.startDate)} a ${shortDate(a.endDate)}`;
}

export function shiftConflicts(input: {
  shift: Interval & { id?: string; projectId: string };
  timeZone: string;
  member: { name: string; active: boolean; archived: boolean; kind: CrewKind };
  /** Turnos que ocupam a pessoa (já filtrados por `shiftOccupies`), em qualquer projeto. */
  otherShifts: readonly ExistingShift[];
  absences: readonly AbsenceRange[];
}): Conflict[] {
  const { shift, timeZone, member } = input;
  const out: Conflict[] = [];
  const first = member.name.split(/\s+/)[0] || member.name;

  if (member.archived)
    out.push({
      kind: "ARCHIVED",
      severity: "block",
      message: `${member.name} foi removido do banco de equipe.`,
    });
  else if (!member.active)
    out.push({
      kind: "INACTIVE",
      severity: "block",
      message: `${member.name} está inativo. Reative o cadastro para escalar.`,
    });

  const others = input.otherShifts.filter((s) => s.id !== shift.id);
  for (const o of others) {
    if (overlaps(shift, o)) {
      out.push({
        kind: "OVERLAP",
        severity: "block",
        ref: o.id,
        message:
          o.projectId === shift.projectId
            ? `${first} já tem um turno neste projeto que se sobrepõe (${describeShift(o, timeZone)}).`
            : `${first} já está escalado em ${o.projectName} no mesmo horário (${describeShift(o, timeZone)}).`,
      });
    } else if (member.kind === "EMPLOYEE") {
      const gap =
        o.endsAt <= shift.startsAt
          ? shift.startsAt.getTime() - o.endsAt.getTime()
          : o.startsAt.getTime() - shift.endsAt.getTime();
      if (gap < MIN_REST_HOURS * 3_600_000)
        out.push({
          kind: "REST",
          severity: "warn",
          ref: o.id,
          message: `Descanso de só ${formatMinutes(Math.round(gap / 60_000))} entre este turno e o de ${o.projectName} (${describeShift(o, timeZone)}). O mínimo para colaborador fixo é ${MIN_REST_HOURS}h.`,
        });
    }
  }

  const span = localDateSpan(shift, timeZone);
  for (const a of input.absences) {
    if (!dateRangesIntersect(span, { first: a.startDate, last: a.endDate })) continue;
    const blocks = BLOCKING_ABSENCES.has(a.kind);
    out.push({
      kind: "ABSENCE",
      severity: blocks ? "block" : "warn",
      ref: a.id,
      message: `${first} está afastado (${ABSENCE_KIND_LABEL[a.kind].toLowerCase()}) ${rangeLabel(a)}.`,
    });
  }

  if (durationMinutes(shift) > LONG_SHIFT_HOURS * 60)
    out.push({
      kind: "LONG_SHIFT",
      severity: "warn",
      message: `Turno de ${formatMinutes(durationMinutes(shift))}: acima de ${LONG_SHIFT_HOURS}h.`,
    });

  return out;
}

export function resourceConflicts(input: {
  booking: Interval & { id?: string };
  timeZone: string;
  resource: { name: string; status: "AVAILABLE" | "MAINTENANCE" | "RETIRED" };
  /** Reservas ativas (não canceladas) do mesmo recurso, em qualquer projeto. */
  otherBookings: readonly (Interval & { id: string; projectName: string })[];
}): Conflict[] {
  const { booking, resource, timeZone } = input;
  const out: Conflict[] = [];
  if (resource.status !== "AVAILABLE")
    out.push({
      kind: "RESOURCE_UNAVAILABLE",
      severity: "block",
      message:
        resource.status === "MAINTENANCE"
          ? `${resource.name} está em manutenção.`
          : `${resource.name} está fora de uso.`,
    });
  for (const o of input.otherBookings) {
    if (o.id === booking.id || !overlaps(booking, o)) continue;
    out.push({
      kind: "RESOURCE_OVERLAP",
      severity: "block",
      ref: o.id,
      message: `${resource.name} já está reservado para ${o.projectName} (${describeShift(o, timeZone)}).`,
    });
  }
  return out;
}

export const blockingConflicts = (c: readonly Conflict[]) =>
  c.filter((x) => x.severity === "block");
export const warningConflicts = (c: readonly Conflict[]) => c.filter((x) => x.severity === "warn");

/** Disponibilidade de uma pessoa num período (lista e calendário). */
export type Availability = "AVAILABLE" | "BUSY" | "ABSENT" | "INACTIVE";

export function availabilityFor(input: {
  period: Interval;
  timeZone: string;
  member: { active: boolean; archived: boolean };
  shifts: readonly Interval[];
  absences: readonly AbsenceRange[];
}): Availability {
  if (input.member.archived || !input.member.active) return "INACTIVE";
  const span = localDateSpan(input.period, input.timeZone);
  if (
    input.absences.some((a) => dateRangesIntersect(span, { first: a.startDate, last: a.endDate }))
  )
    return "ABSENT";
  if (input.shifts.some((s) => overlaps(s, input.period))) return "BUSY";
  return "AVAILABLE";
}

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  AVAILABLE: "Disponível",
  BUSY: "Escalado em outro projeto",
  ABSENT: "Afastado",
  INACTIVE: "Inativo",
};
