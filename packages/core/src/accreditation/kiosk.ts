import type { RandomInt } from "../registrations";

/**
 * TOTEM DE AUTOCREDENCIAMENTO — regras puras: pareamento, limite de
 * tentativas, bilhete de confirmação e antifraude de reimpressão.
 * Aleatoriedade e assinatura são injetadas (o core não depende de node:crypto).
 */

// ── Pareamento ────────────────────────────────────────────────────────────────

/** Sem letras/números que se confundem na tela de um tablet (0/O, 1/I/L). */
const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;
export const PAIRING_TTL_MS = 15 * 60 * 1000;

/** Código curto exibido no console e digitado no totem: "K7QM-2XPA". */
export function makePairingCode(randomInt: RandomInt): string {
  let raw = "";
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++)
    raw += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  return formatPairingCode(raw);
}

/** Aceita minúsculas, espaços e hífen; devolve só os 8 caracteres, ou null. */
export function normalizePairingCode(input: string): string | null {
  const s = String(input ?? "")
    .toUpperCase()
    .replace(/[\s-]/g, "");
  if (s.length !== PAIRING_CODE_LENGTH) return null;
  for (const ch of s) if (!PAIRING_ALPHABET.includes(ch)) return null;
  return s;
}

export function formatPairingCode(raw: string): string {
  const s = raw.replace(/-/g, "");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function pairingExpired(expiresAt: Date | null, now: Date): boolean {
  return !expiresAt || expiresAt.getTime() <= now.getTime();
}

// ── Limite de tentativas ─────────────────────────────────────────────────────

/**
 * Limites por aparelho em janela de 10 minutos. Código e QR errados são
 * suspeitos ("chute"); rosto não reconhecido é comum (gente sem cadastro), por
 * isso tem limite bem mais alto e separado.
 */
export const KIOSK_ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
export const KIOSK_CODE_FAILURES_DEFAULT = 12;
export const KIOSK_FACE_FAILURES_DEFAULT = 150;
export const KIOSK_MAX_ATTEMPTS_RANGE = { min: 3, max: 50 } as const;

export function clampMaxAttempts(n: number): number {
  if (!Number.isFinite(n)) return KIOSK_CODE_FAILURES_DEFAULT;
  return Math.min(
    KIOSK_MAX_ATTEMPTS_RANGE.max,
    Math.max(KIOSK_MAX_ATTEMPTS_RANGE.min, Math.round(n)),
  );
}

export type AttemptVerdict = { allowed: true } | { allowed: false; retryAfterMs: number };

/**
 * Bloqueia quando as falhas recentes (dentro da janela) chegam ao limite.
 * `failures` são os horários das falhas; a mais antiga da janela define
 * quando o aparelho volta a aceitar.
 */
export function attemptVerdict(input: {
  failures: readonly Date[];
  limit: number;
  now: Date;
  windowMs?: number;
}): AttemptVerdict {
  const windowMs = input.windowMs ?? KIOSK_ATTEMPT_WINDOW_MS;
  const since = input.now.getTime() - windowMs;
  const recent = input.failures
    .map((d) => d.getTime())
    .filter((t) => t > since)
    .sort((a, b) => a - b);
  if (recent.length < input.limit) return { allowed: true };
  // Libera quando falhas suficientes saírem da janela
  const unlockAt = recent[recent.length - input.limit]! + windowMs;
  return { allowed: false, retryAfterMs: Math.max(1000, unlockAt - input.now.getTime()) };
}

// ── Bilhete de confirmação ───────────────────────────────────────────────────

/**
 * A identificação devolve um bilhete assinado, válido por poucos minutos e
 * preso ao totem: só com ele a confirmação faz o check-in e imprime. Assim o
 * passo "É você?" não pode ser pulado nem reaproveitado em outro aparelho.
 */
export const KIOSK_TICKET_TTL_MS = 3 * 60 * 1000;

export type KioskTicket = {
  kioskId: string;
  registrationId: string;
  method: "FACE" | "QR" | "LOGIN";
  expiresAt: number;
};

export function encodeKioskTicket(t: KioskTicket, sign: (payload: string) => string): string {
  const payload = `${t.registrationId}.${t.method}.${t.expiresAt}`;
  return `${payload}.${sign(`${t.kioskId}|${payload}`)}`;
}

export function decodeKioskTicket(
  raw: string,
  kioskId: string,
  now: Date,
  sign: (payload: string) => string,
  safeEqual: (a: string, b: string) => boolean = (a, b) => a === b,
): KioskTicket | null {
  const parts = String(raw ?? "").split(".");
  if (parts.length !== 4) return null;
  const [registrationId, method, exp, sig] = parts as [string, string, string, string];
  if (!registrationId || !sig || (method !== "FACE" && method !== "QR" && method !== "LOGIN"))
    return null;
  const expiresAt = Number(exp);
  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return null;
  const expected = sign(`${kioskId}|${registrationId}.${method}.${exp}`);
  if (expected.length !== sig.length || !safeEqual(expected, sig)) return null;
  return { kioskId, registrationId, method, expiresAt };
}

// ── Antifraude de reimpressão ────────────────────────────────────────────────

export type KioskPrintDecision =
  | { print: true; reprint: boolean }
  | { print: false; reason: "PRINT_OFF" | "ALREADY_PRINTED" | "REPRINT_NEEDS_CONFIRMATION" };

/**
 * No totem: primeira impressão sai direto. Segunda via só se o totem permitir
 * reimpressão E a pessoa confirmar de novo ("Imprimir outra etiqueta?");
 * caso contrário, vai para o balcão. Limite rígido de vias pelo totem.
 */
export function kioskPrintDecision(input: {
  printEnabled: boolean;
  printCount: number;
  allowReprint: boolean;
  reprintConfirmed: boolean;
  maxKioskPrints?: number;
}): KioskPrintDecision {
  if (!input.printEnabled) return { print: false, reason: "PRINT_OFF" };
  if (input.printCount <= 0) return { print: true, reprint: false };
  const max = Math.max(1, input.maxKioskPrints ?? 2);
  if (!input.allowReprint || input.printCount >= max)
    return { print: false, reason: "ALREADY_PRINTED" };
  if (!input.reprintConfirmed) return { print: false, reason: "REPRINT_NEEDS_CONFIRMATION" };
  return { print: true, reprint: true };
}

/** Dados mínimos exibidos na confirmação (LGPD): primeiro nome + sobrenome e empresa. */
export function kioskDisplayName(firstName: string, lastName: string, badgeName = ""): string {
  const name = (badgeName || `${firstName} ${lastName}`).replace(/\s+/g, " ").trim();
  return name || "Participante";
}
