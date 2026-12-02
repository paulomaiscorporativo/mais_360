import { zonedParts } from "../messaging/timezone";
import { parseLocalDateTime } from "../travel/datetime";

/**
 * Tempo da escala. Turnos são instantes UTC; o gestor digita data e horário
 * LOCAIS do projeto (Project.timezone ou o fuso do cliente). Afastamentos são
 * dias inteiros de calendário ("2026-12-10" a "2026-12-20", inclusivos).
 */

export type Interval = { startsAt: Date; endsAt: Date };

/** Máximo de um turno: acima disso, divida em mais turnos. */
export const MAX_SHIFT_HOURS = 24;
/** Turno longo: avisa (não bloqueia). */
export const LONG_SHIFT_HOURS = 12;
/** Descanso mínimo entre jornadas do colaborador fixo (CLT, art. 66): avisa. */
export const MIN_REST_HOURS = 11;

const HOUR = 3_600_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Sobreposição estrita: um turno que termina às 12h não conflita com outro que começa às 12h. */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

export const durationMinutes = (i: Interval) =>
  Math.max(0, Math.round((i.endsAt.getTime() - i.startsAt.getTime()) / 60_000));

/** Problema do intervalo do turno (ou null). */
export function shiftProblem(i: Interval): string | null {
  const ms = i.endsAt.getTime() - i.startsAt.getTime();
  if (!Number.isFinite(ms)) return "Data ou horário inválido.";
  if (ms <= 0) return "O fim do turno precisa ser depois do início.";
  if (ms > MAX_SHIFT_HOURS * HOUR)
    return `Um turno pode ter no máximo ${MAX_SHIFT_HOURS} horas. Divida em mais turnos.`;
  return null;
}

export function isDateKey(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!;
}

/** "2026-12-31" + 1 → "2027-01-01". */
export function addDaysToDateKey(key: string, days: number): string {
  const m = DATE_RE.exec(key);
  if (!m) return key;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + days));
  return d.toISOString().slice(0, 10);
}

/** Date (meia-noite UTC de uma coluna @db.Date) → "2026-12-10". */
export const dateKeyOf = (d: Date) => d.toISOString().slice(0, 10);

/** "2026-12-10" → Date à meia-noite UTC (para colunas @db.Date). */
export function dateFromKey(key: string): Date | null {
  return isDateKey(key) ? new Date(`${key}T00:00:00.000Z`) : null;
}

/**
 * Turno a partir do que o gestor digita: data, início e fim no fuso do
 * projeto. Fim menor ou igual ao início = vira a noite (termina no dia seguinte).
 */
export function parseShiftInput(
  input: { date: string; start: string; end: string },
  timeZone: string,
):
  { ok: true; interval: Interval } | { ok: false; field: "date" | "start" | "end"; error: string } {
  if (!isDateKey(input.date))
    return { ok: false, field: "date", error: "Informe a data do turno." };
  if (!TIME_RE.test(input.start))
    return { ok: false, field: "start", error: "Informe o horário de início (HH:MM)." };
  if (!TIME_RE.test(input.end))
    return { ok: false, field: "end", error: "Informe o horário de término (HH:MM)." };
  const overnight = input.end <= input.start;
  const endDate = overnight ? addDaysToDateKey(input.date, 1) : input.date;
  const startsAt = parseLocalDateTime(`${input.date}T${input.start}`, timeZone);
  const endsAt = parseLocalDateTime(`${endDate}T${input.end}`, timeZone);
  if (!startsAt || !endsAt) return { ok: false, field: "date", error: "Data ou horário inválido." };
  const problem = shiftProblem({ startsAt, endsAt });
  if (problem) return { ok: false, field: "end", error: problem };
  return { ok: true, interval: { startsAt, endsAt } };
}

/** Primeiro e último dia de calendário (no fuso) tocados pelo intervalo. */
export function localDateSpan(i: Interval, timeZone: string): { first: string; last: string } {
  const first = zonedParts(i.startsAt, timeZone).day;
  // O instante final é exclusivo: um turno até 00:00 não "toca" o dia seguinte
  const lastInstant = new Date(Math.max(i.startsAt.getTime(), i.endsAt.getTime() - 1));
  return { first, last: zonedParts(lastInstant, timeZone).day };
}

/** Faixas de datas inclusivas ("AAAA-MM-DD") se cruzam? */
export function dateRangesIntersect(
  a: { first: string; last: string },
  b: { first: string; last: string },
): boolean {
  return a.first <= b.last && b.first <= a.last;
}

/** Dias de calendário entre duas datas, inclusivo ("2026-12-01".."2026-12-03" → 3 dias). */
export function dateKeysBetween(first: string, last: string, max = 400): string[] {
  const out: string[] = [];
  let k = first;
  while (k <= last && out.length < max) {
    out.push(k);
    k = addDaysToDateKey(k, 1);
  }
  return out;
}

/** "HH:MM" local de um instante. */
export function localTime(d: Date, timeZone: string): string {
  const p = zonedParts(d, timeZone);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/** "sáb., 12 de dez. · 08:00–17:00" (com "+1" quando vira a noite). */
export function describeShift(i: Interval, timeZone: string): string {
  const day = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(i.startsAt);
  const span = localDateSpan(i, timeZone);
  const plus = span.last !== span.first ? " (+1)" : "";
  return `${day} · ${localTime(i.startsAt, timeZone)}–${localTime(i.endsAt, timeZone)}${plus}`;
}

/** "8h30" / "45 min". */
export function formatMinutes(min: number): string {
  if (min <= 0) return "0h";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}
