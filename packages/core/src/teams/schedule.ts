import { z } from "zod";
import { addDaysToDateKey, durationMinutes, localDateSpan, type Interval } from "./time";

// ---------------------------------------------------------------------------
// Configuração da escala no projeto (Project.settings.staffing)
// ---------------------------------------------------------------------------

export const staffingSettingsSchema = z.object({
  /** Lembrete na véspera (24h antes do turno). */
  reminderDayBefore: z.boolean().default(true),
  /** Lembrete N horas antes do turno (0 = desligado). */
  reminderHoursBefore: z.number().int().min(0).max(12).default(3),
});

export type StaffingSettings = z.infer<typeof staffingSettingsSchema>;

/** Lê `settings.staffing` do projeto, com padrão seguro para valores ausentes ou inválidos. */
export function staffingSettings(projectSettings: unknown): StaffingSettings {
  const raw =
    projectSettings && typeof projectSettings === "object"
      ? (projectSettings as Record<string, unknown>).staffing
      : undefined;
  const parsed = staffingSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : staffingSettingsSchema.parse({});
}

// ---------------------------------------------------------------------------
// Lembretes do turno (D-1 e H-x)
// ---------------------------------------------------------------------------

export type ReminderKind = "DAY" | "HOURS";

/**
 * Decide o lembrete de um turno agora. Regras:
 *  • nunca depois que o turno começou, nem para turno cancelado;
 *  • não lembra de um momento anterior à criação do turno (turno criado na
 *    véspera não recebe o "D-1" atrasado — o aviso de escala nova já basta);
 *  • se os dois venceram juntos (worker parado), manda só o mais próximo e
 *    marca os dois.
 */
export function reminderDecision(
  shift: {
    startsAt: Date;
    createdAt: Date;
    canceledAt: Date | null;
    remindedDayAt: Date | null;
    remindedHourAt: Date | null;
  },
  settings: StaffingSettings,
  now: Date,
): { send: ReminderKind | null; mark: ReminderKind[] } {
  const none = { send: null, mark: [] };
  if (shift.canceledAt || now >= shift.startsAt) return none;
  const start = shift.startsAt.getTime();
  const h = settings.reminderHoursBefore;
  const hourAt = h > 0 ? new Date(start - h * 3_600_000) : null;
  const dayAt = settings.reminderDayBefore ? new Date(start - 24 * 3_600_000) : null;

  if (hourAt && !shift.remindedHourAt && now >= hourAt && shift.createdAt <= hourAt) {
    const mark: ReminderKind[] = ["HOURS"];
    if (!shift.remindedDayAt) mark.push("DAY");
    return { send: "HOURS", mark };
  }
  if (dayAt && !shift.remindedDayAt && now >= dayAt && shift.createdAt <= dayAt)
    return { send: "DAY", mark: ["DAY"] };
  return none;
}

/** Até quanto tempo à frente a varredura precisa olhar. */
export const REMINDER_LOOKAHEAD_MS = 25 * 3_600_000;

// ---------------------------------------------------------------------------
// Horas por colaborador
// ---------------------------------------------------------------------------

export type HoursShift = Interval & {
  crewMemberId: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
};

export type HoursTotal = {
  crewMemberId: string;
  shifts: number;
  scheduledMinutes: number;
  /** Só turnos com chegada e saída registradas. */
  workedMinutes: number;
  checkedShifts: number;
};

export function hoursByMember(shifts: readonly HoursShift[]): HoursTotal[] {
  const map = new Map<string, HoursTotal>();
  for (const s of shifts) {
    const t = map.get(s.crewMemberId) ?? {
      crewMemberId: s.crewMemberId,
      shifts: 0,
      scheduledMinutes: 0,
      workedMinutes: 0,
      checkedShifts: 0,
    };
    t.shifts += 1;
    t.scheduledMinutes += durationMinutes(s);
    if (s.checkInAt && s.checkOutAt && s.checkOutAt > s.checkInAt) {
      t.workedMinutes += durationMinutes({ startsAt: s.checkInAt, endsAt: s.checkOutAt });
      t.checkedShifts += 1;
    }
    map.set(s.crewMemberId, t);
  }
  return [...map.values()];
}

// ---------------------------------------------------------------------------
// Calendário mensal
// ---------------------------------------------------------------------------

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonthKey(v: string): boolean {
  return MONTH_RE.test(v);
}

export function shiftMonth(month: string, delta: number): string {
  const m = MONTH_RE.exec(month);
  if (!m) return month;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** Semanas do mês (domingo a sábado), com os dias das bordas dos meses vizinhos. */
export function monthGrid(month: string): string[][] {
  const m = MONTH_RE.exec(month);
  if (!m) return [];
  const first = new Date(Date.UTC(+m[1]!, +m[2]! - 1, 1));
  const start = addDaysToDateKey(first.toISOString().slice(0, 10), -first.getUTCDay());
  const weeks: string[][] = [];
  let k = start;
  do {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(k);
      k = addDaysToDateKey(k, 1);
    }
    weeks.push(week);
  } while (k.slice(0, 7) === month);
  return weeks;
}

export const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

export function monthLabel(month: string): string {
  const m = MONTH_RE.exec(month);
  if (!m) return month;
  return `${MONTH_NAMES[+m[2]! - 1]} de ${m[1]}`;
}

/**
 * Distribui itens com intervalo pelos dias locais que eles tocam (um turno
 * que vira a noite aparece nos dois dias).
 */
export function bucketByDay<T extends Interval>(
  items: readonly T[],
  timeZone: string,
): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const span = localDateSpan(it, timeZone);
    let k = span.first;
    for (let i = 0; k <= span.last && i < 62; i++) {
      const list = out.get(k) ?? [];
      list.push(it);
      out.set(k, list);
      k = addDaysToDateKey(k, 1);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Check-in da equipe no turno
// ---------------------------------------------------------------------------

/** Tolerância antes do início e depois do fim para registrar chegada/saída. */
export const CHECKIN_WINDOW_MS = 3 * 3_600_000;

type CheckinShift = Interval & {
  id: string;
  canceledAt: Date | null;
  checkInAt: Date | null;
  checkOutAt: Date | null;
};

/** O turno a registrar agora: o que está aberto (chegou e não saiu) ou o da janela atual. */
export function pickShiftForCheckin<T extends CheckinShift>(
  shifts: readonly T[],
  now: Date,
): T | null {
  const active = shifts.filter((s) => !s.canceledAt);
  const open = active.find((s) => s.checkInAt && !s.checkOutAt);
  if (open) return open;
  const t = now.getTime();
  return (
    [...active]
      .filter(
        (s) =>
          !s.checkInAt &&
          t >= s.startsAt.getTime() - CHECKIN_WINDOW_MS &&
          t <= s.endsAt.getTime() + CHECKIN_WINDOW_MS,
      )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0] ?? null
  );
}

export function nextCheckinAction(s: {
  checkInAt: Date | null;
  checkOutAt: Date | null;
}): "CHECK_IN" | "CHECK_OUT" | "DONE" {
  if (!s.checkInAt) return "CHECK_IN";
  if (!s.checkOutAt) return "CHECK_OUT";
  return "DONE";
}

const CHECKIN_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Código do QR da equipe: "EQ-" + 8 caracteres sem ambiguidade (sem 0/O, 1/I). */
export function makeCheckinCode(randomInt: (max: number) => number): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += CHECKIN_ALPHABET[randomInt(CHECKIN_ALPHABET.length)];
  return `EQ-${s}`;
}

/** Extrai o código da equipe de uma leitura (texto cru do leitor, com ou sem URL). */
export function parseCrewScan(raw: string): string | null {
  const m = /EQ-([23456789A-HJ-NP-Z]{8})/i.exec(raw.trim());
  return m ? `EQ-${m[1]!.toUpperCase()}` : null;
}
