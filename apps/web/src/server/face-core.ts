import {
  FACE_CONSENT_VERSION,
  FACE_MODEL,
  averageDescriptors,
  descriptorFromBytes,
  descriptorToBytes,
  faceRetentionUntil,
  matchFace,
  type FaceCandidate,
  type FaceMatch,
} from "@mais/core/accreditation";
import { decryptSecret, encryptSecret } from "@mais/core/crypto";
import type { PrismaClient } from "@mais/db";

/**
 * BIOMETRIA FACIAL — núcleo com banco, sem dependências do Next (testado
 * contra PostgreSQL real em face.itest.ts).
 *
 *  • Guardamos só a assinatura (128 números), CIFRADA com ENCRYPTION_KEY.
 *    Nenhuma foto é guardada: a selfie existe só no navegador da pessoa.
 *  • O consentimento específico (LGPD art. 11) vira um registro Consent
 *    BIOMETRIC; retirar o consentimento apaga o cadastro na hora.
 *  • A comparação 1:N é sempre restrita ao projeto e a inscrições ativas.
 *  • Toda consulta leva `tenantId` explícito.
 */

type Scope = { tenantId: string; projectId: string };

function sealVector(bytes: Uint8Array, key: Buffer): Uint8Array<ArrayBuffer> {
  const text = encryptSecret(Buffer.from(bytes).toString("base64"), key);
  return new Uint8Array(Buffer.from(text, "utf8"));
}

function openVector(sealed: Uint8Array, key: Buffer): Uint8Array | null {
  try {
    const b64 = decryptSecret(Buffer.from(sealed).toString("utf8"), key);
    return new Uint8Array(Buffer.from(b64, "base64"));
  } catch {
    return null;
  }
}

export type EnrollResult =
  | { ok: true; enrollmentId: string; expiresAt: Date; replaced: boolean }
  | { ok: false; error: string };

/**
 * Cadastra (ou refaz) o rosto da pessoa no projeto. Exige o consentimento
 * explícito e leituras coerentes entre si (evita cadastrar uma leitura ruim).
 */
export async function enrollFace(
  db: PrismaClient,
  scope: Scope,
  input: {
    personId: string;
    descriptors: unknown;
    consent: boolean;
    source: "inscricao" | "convite" | "balcao" | "totem";
    ip?: string;
    key: Buffer;
    now?: Date;
  },
): Promise<EnrollResult> {
  if (!input.consent)
    return { ok: false, error: "Para cadastrar o rosto, é preciso aceitar o uso da biometria." };
  const avg = averageDescriptors(input.descriptors, { requireCoherent: true });
  if (!avg)
    return {
      ok: false,
      error: "Não conseguimos uma leitura firme do rosto. Tente de novo, com boa luz e de frente.",
    };
  const now = input.now ?? new Date();
  const [project, settings] = await Promise.all([
    db.project.findFirst({
      where: { id: scope.projectId, tenantId: scope.tenantId },
      select: { startsAt: true, endsAt: true },
    }),
    db.accreditationSettings.findFirst({
      where: { projectId: scope.projectId, tenantId: scope.tenantId },
      select: { faceRetentionDays: true },
    }),
  ]);
  if (!project) return { ok: false, error: "Projeto não encontrado." };
  const expiresAt = faceRetentionUntil({
    startsAt: project.startsAt,
    endsAt: project.endsAt,
    retentionDays: settings?.faceRetentionDays ?? 7,
    enrolledAt: now,
  });

  const consent = await db.consent.create({
    data: {
      tenantId: scope.tenantId,
      personId: input.personId,
      projectId: scope.projectId,
      purpose: "BIOMETRIC",
      granted: true,
      textVersion: FACE_CONSENT_VERSION,
      source: input.source,
      ip: (input.ip ?? "").slice(0, 60),
    },
  });
  const embedding = sealVector(descriptorToBytes(avg), input.key);
  const existing = await db.faceEnrollment.findFirst({
    where: { tenantId: scope.tenantId, projectId: scope.projectId, personId: input.personId },
    select: { id: true },
  });
  const row = await db.faceEnrollment.upsert({
    where: { personId_projectId: { personId: input.personId, projectId: scope.projectId } },
    create: {
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      personId: input.personId,
      embedding,
      model: FACE_MODEL,
      quality: 1,
      consentId: consent.id,
      source: input.source,
      expiresAt,
    },
    update: { embedding, consentId: consent.id, source: input.source, expiresAt, createdAt: now },
  });
  invalidateFaceCache(scope.projectId);
  return { ok: true, enrollmentId: row.id, expiresAt, replaced: !!existing };
}

/** Retira o consentimento e apaga o cadastro facial da pessoa no projeto. */
export async function removeFace(
  db: PrismaClient,
  scope: Scope,
  input: { personId: string; source: string; ip?: string },
): Promise<boolean> {
  const r = await db.faceEnrollment.deleteMany({
    where: { tenantId: scope.tenantId, projectId: scope.projectId, personId: input.personId },
  });
  await db.consent.create({
    data: {
      tenantId: scope.tenantId,
      personId: input.personId,
      projectId: scope.projectId,
      purpose: "BIOMETRIC",
      granted: false,
      textVersion: FACE_CONSENT_VERSION,
      source: input.source,
      ip: (input.ip ?? "").slice(0, 60),
    },
  });
  invalidateFaceCache(scope.projectId);
  return r.count > 0;
}

/** Apaga todos os cadastros do projeto (botão da organização e exclusão automática). */
export async function purgeProjectFaces(db: PrismaClient, scope: Scope): Promise<number> {
  const r = await db.faceEnrollment.deleteMany({
    where: { tenantId: scope.tenantId, projectId: scope.projectId },
  });
  invalidateFaceCache(scope.projectId);
  return r.count;
}

// ── Comparação 1:N ──────────────────────────────────────────────────────────

/**
 * Cache em memória por projeto: milhares de rostos comparados em poucos ms.
 * Há mais de um processo em produção, então o cache é validado a cada busca
 * por uma assinatura barata da tabela (cadastro feito em outro processo
 * também é visto).
 */
type CacheEntry = { signature: string; candidates: FaceCandidate[] };
const cache = new Map<string, CacheEntry>();

export function invalidateFaceCache(projectId?: string) {
  if (projectId) cache.delete(projectId);
  else cache.clear();
}

async function projectCandidates(
  db: PrismaClient,
  scope: Scope,
  key: Buffer,
  now: Date,
): Promise<FaceCandidate[]> {
  const where = {
    tenantId: scope.tenantId,
    projectId: scope.projectId,
    expiresAt: { gt: now },
  };
  const [stats, canceled] = await Promise.all([
    db.faceEnrollment.aggregate({ where, _count: { _all: true }, _max: { createdAt: true } }),
    db.registration.count({
      where: { tenantId: scope.tenantId, projectId: scope.projectId, status: "CANCELED" },
    }),
  ]);
  const signature = `${stats._count._all}|${stats._max.createdAt?.toISOString() ?? ""}|${canceled}`;
  const hit = cache.get(scope.projectId);
  if (hit && hit.signature === signature) return hit.candidates;

  const rows = await db.faceEnrollment.findMany({
    where,
    select: { personId: true, embedding: true },
  });
  const regs = await db.registration.findMany({
    where: {
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      personId: { in: rows.map((r) => r.personId) },
      status: { not: "CANCELED" },
    },
    select: { id: true, personId: true },
    orderBy: { createdAt: "asc" },
  });
  const regOf = new Map<string, string>();
  for (const r of regs) if (!regOf.has(r.personId)) regOf.set(r.personId, r.id);
  const candidates: FaceCandidate[] = [];
  for (const row of rows) {
    const id = regOf.get(row.personId);
    const bytes = id ? openVector(row.embedding, key) : null;
    const descriptor = bytes ? descriptorFromBytes(bytes) : null;
    if (id && descriptor) candidates.push({ id, descriptor });
  }
  cache.set(scope.projectId, { signature, candidates });
  return candidates;
}

/** Procura a inscrição do rosto lido. `id` do resultado = Registration.id. */
export async function identifyFace(
  db: PrismaClient,
  scope: Scope,
  input: { descriptors: unknown; threshold: number; margin: number; key: Buffer; now?: Date },
): Promise<FaceMatch | { ok: false; reason: "INVALID"; distance: null }> {
  const probe = averageDescriptors(input.descriptors);
  if (!probe) return { ok: false, reason: "INVALID", distance: null };
  const candidates = await projectCandidates(db, scope, input.key, input.now ?? new Date());
  return matchFace(probe, candidates, { threshold: input.threshold, margin: input.margin });
}

/** Quantos inscritos ativos têm rosto cadastrado (painel da organização). */
export async function faceStats(db: PrismaClient, scope: Scope, now = new Date()) {
  const [enrolled, active] = await Promise.all([
    db.faceEnrollment.count({
      where: { tenantId: scope.tenantId, projectId: scope.projectId, expiresAt: { gt: now } },
    }),
    db.registration.count({
      where: { tenantId: scope.tenantId, projectId: scope.projectId, status: { not: "CANCELED" } },
    }),
  ]);
  return { enrolled, active };
}
