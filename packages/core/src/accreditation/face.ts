/**
 * RECONHECIMENTO FACIAL — regras puras (sem I/O).
 *
 * O navegador (face-api, servido pela própria aplicação) transforma o rosto
 * numa "assinatura" de 128 números. Aqui ficam a validação dessa assinatura,
 * a média de várias leituras, a comparação 1:N com os cadastros do projeto e
 * o prazo de exclusão. A cifra e o banco ficam no servidor.
 *
 * Medida: distância euclidiana entre assinaturas (quanto MENOR, mais parecido).
 * O face-api considera 0,6 o limite "solto"; usamos valores mais exigentes.
 */

export const FACE_DIM = 128;
export const FACE_MODEL = "face-api-1.7.15/recognition-128";

/** Limiares prontos (distância máxima para aceitar o rosto). */
export const FACE_STRICTNESS = {
  NORMAL: 0.5,
  STRICT: 0.42,
} as const;
export type FaceStrictness = keyof typeof FACE_STRICTNESS;

/** Folga mínima entre o mais parecido e o segundo — evita confundir pessoas parecidas. */
export const FACE_DEFAULT_MARGIN = 0.06;
/** Máximo de leituras consideradas por cadastro/identificação. */
export const FACE_MAX_SAMPLES = 5;
/** Leituras do mesmo rosto devem ficar próximas entre si (senão houve leitura ruim). */
export const FACE_COHERENCE_MAX = 0.42;

/** Limites aceitos na configuração (o operador não consegue "desligar" a checagem). */
export const FACE_THRESHOLD_RANGE = { min: 0.3, max: 0.6 } as const;
export const FACE_MARGIN_RANGE = { min: 0, max: 0.2 } as const;

export type FaceDescriptor = Float32Array;

/** Valida a assinatura vinda do navegador → vetor de 128 números, ou null. */
export function parseDescriptor(raw: unknown): FaceDescriptor | null {
  if (!Array.isArray(raw) || raw.length !== FACE_DIM) return null;
  const v = new Float32Array(FACE_DIM);
  let norm = 0;
  for (let i = 0; i < FACE_DIM; i++) {
    const n = Number(raw[i]);
    if (!Number.isFinite(n) || Math.abs(n) > 2) return null;
    v[i] = n;
    norm += n * n;
  }
  // Vetor praticamente nulo não é rosto
  return norm > 0.05 ? v : null;
}

export function faceDistance(a: FaceDescriptor, b: FaceDescriptor): number {
  let s = 0;
  for (let i = 0; i < FACE_DIM; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    s += d * d;
  }
  return Math.sqrt(s);
}

/** As leituras são do mesmo rosto? (todas as distâncias par a par abaixo do limite) */
export function descriptorsCoherent(list: FaceDescriptor[], max = FACE_COHERENCE_MAX): boolean {
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++)
      if (faceDistance(list[i]!, list[j]!) > max) return false;
  return true;
}

/**
 * Média de até 5 leituras válidas (mais estável que um quadro só). Devolve
 * null se nenhuma leitura for válida ou se as leituras forem incoerentes.
 */
export function averageDescriptors(
  raw: unknown,
  opts: { requireCoherent?: boolean } = {},
): FaceDescriptor | null {
  if (!Array.isArray(raw)) return null;
  const valid = raw
    .slice(0, FACE_MAX_SAMPLES)
    .map(parseDescriptor)
    .filter((v): v is FaceDescriptor => v !== null);
  if (!valid.length) return null;
  if (opts.requireCoherent && !descriptorsCoherent(valid)) return null;
  const m = new Float32Array(FACE_DIM);
  for (const v of valid) for (let i = 0; i < FACE_DIM; i++) m[i]! += v[i]! / valid.length;
  return m;
}

export type FaceCandidate<Id extends string = string> = { id: Id; descriptor: FaceDescriptor };

export type FaceMatch<Id extends string = string> =
  | { ok: true; id: Id; distance: number; secondDistance: number | null }
  | {
      ok: false;
      reason: "NO_ENROLLMENTS" | "NO_MATCH" | "AMBIGUOUS";
      distance: number | null;
    };

export function clampThreshold(value: number): number {
  if (!Number.isFinite(value)) return FACE_STRICTNESS.NORMAL;
  return Math.min(FACE_THRESHOLD_RANGE.max, Math.max(FACE_THRESHOLD_RANGE.min, value));
}

export function clampMargin(value: number): number {
  if (!Number.isFinite(value)) return FACE_DEFAULT_MARGIN;
  return Math.min(FACE_MARGIN_RANGE.max, Math.max(FACE_MARGIN_RANGE.min, value));
}

/**
 * Comparação 1:N. Só aceita se o mais parecido estiver abaixo do limiar E bem
 * à frente do segundo (na dúvida, o totem pede o QR ou o código).
 * Vários cadastros da MESMA pessoa não contam como ambiguidade.
 */
export function matchFace<Id extends string>(
  probe: FaceDescriptor,
  candidates: readonly FaceCandidate<Id>[],
  opts: { threshold?: number; margin?: number } = {},
): FaceMatch<Id> {
  const threshold = clampThreshold(opts.threshold ?? FACE_STRICTNESS.NORMAL);
  const margin = clampMargin(opts.margin ?? FACE_DEFAULT_MARGIN);
  let best: { id: Id; d: number } | null = null;
  let second = Infinity;
  for (const c of candidates) {
    const d = faceDistance(probe, c.descriptor);
    if (!best || d < best.d) {
      if (best && best.id !== c.id) second = Math.min(second, best.d);
      best = { id: c.id, d };
    } else if (c.id !== best.id && d < second) second = d;
  }
  if (!best) return { ok: false, reason: "NO_ENROLLMENTS", distance: null };
  if (best.d > threshold) return { ok: false, reason: "NO_MATCH", distance: best.d };
  if (second - best.d < margin) return { ok: false, reason: "AMBIGUOUS", distance: best.d };
  return {
    ok: true,
    id: best.id,
    distance: best.d,
    secondDistance: Number.isFinite(second) ? second : null,
  };
}

/** Confiança aproximada (0–100) para exibir à equipe — nunca para decidir. */
export function faceConfidence(distance: number): number {
  return Math.max(0, Math.min(100, Math.round((1 - distance) * 100)));
}

// ── Serialização (o vetor é cifrado no servidor; aqui só bytes ↔ números) ──

export function descriptorToBytes(v: FaceDescriptor): Uint8Array {
  return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
}

export function descriptorFromBytes(bytes: Uint8Array): FaceDescriptor | null {
  if (bytes.byteLength !== FACE_DIM * 4) return null;
  // Cópia alinhada (o Buffer do Node pode vir com deslocamento ímpar)
  const copy = new Uint8Array(bytes);
  return new Float32Array(copy.buffer);
}

// ── Retenção (LGPD) ──

export const FACE_RETENTION_DEFAULT_DAYS = 7;
export const FACE_RETENTION_RANGE = { min: 1, max: 90 } as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export function clampRetentionDays(days: number): number {
  if (!Number.isFinite(days)) return FACE_RETENTION_DEFAULT_DAYS;
  return Math.min(FACE_RETENTION_RANGE.max, Math.max(FACE_RETENTION_RANGE.min, Math.round(days)));
}

/**
 * Até quando a biometria pode ficar guardada: N dias após o FIM do projeto
 * (ou do início, se não houver fim). Sem datas no projeto, conta a partir do
 * cadastro — nunca fica guardada sem prazo.
 */
export function faceRetentionUntil(input: {
  startsAt: Date | null;
  endsAt: Date | null;
  retentionDays: number;
  enrolledAt: Date;
}): Date {
  const days = clampRetentionDays(input.retentionDays);
  const base = input.endsAt ?? input.startsAt ?? input.enrolledAt;
  // Um cadastro tardio (depois do fim) também ganha o prazo inteiro? Não: o
  // prazo é do evento. Mas garantimos ao menos 1 dia para o totem funcionar.
  const until = new Date(base.getTime() + days * DAY_MS);
  const floor = new Date(input.enrolledAt.getTime() + DAY_MS);
  return until > floor ? until : floor;
}

/**
 * Prazo do PROJETO (sem o piso por cadastro): fim (ou início) + N dias. É o
 * que a exclusão automática usa — evento encurtado também apaga antes. Sem
 * datas no projeto, null (vale o prazo gravado em cada cadastro).
 */
export function projectFaceDeadline(input: {
  startsAt: Date | null;
  endsAt: Date | null;
  retentionDays: number;
}): Date | null {
  const base = input.endsAt ?? input.startsAt;
  return base ? new Date(base.getTime() + clampRetentionDays(input.retentionDays) * DAY_MS) : null;
}

/** Já passou do prazo de guarda? */
export function faceRetentionExpired(until: Date, now: Date): boolean {
  return until.getTime() <= now.getTime();
}

/** Versão do texto de consentimento apresentado (guardada em Consent.textVersion). */
export const FACE_CONSENT_VERSION = "biometria-v1";
