import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { enabledProjectFeatures } from "@mais/core";
import {
  decodeKioskTicket,
  encodeKioskTicket,
  normalizePairingCode,
  KIOSK_TICKET_TTL_MS,
  type KioskTicket,
} from "@mais/core/accreditation";
import type { IdentificationMethod, IdentificationOutcome, Prisma } from "@mais/db";
import { prisma } from "./db";
import { env, isProd } from "./env";
import { AppError } from "./errors";
import { modulesForTenant } from "./modules";
import { rateLimit } from "./rate-limit";
import { tenantDb } from "./tenant-db";
import { resolvePublicTenant } from "./tenant-resolve";

/**
 * TOTEM DE AUTOCREDENCIAMENTO — sessão do aparelho e bilhete de confirmação.
 *
 * O totem é pareado por um código curto exibido no console (só o hash vai ao
 * banco, vale 15 minutos). Pareado, o aparelho ganha uma sessão própria
 * (Session KIOSK, subjectId = KioskDevice) num cookie separado do console:
 * revogar no console derruba o totem na hora. Nada de CPF como senha.
 *
 * Tudo só funciona com o módulo de autoatendimento ativo e o recurso
 * SELF_SERVICE ligado no projeto — checado a cada requisição.
 */

const COOKIE = "mais_kiosk";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const key = new TextEncoder().encode(env.AUTH_SECRET);

export const hashPairingCode = (normalized: string) =>
  createHash("sha256").update(`kiosk-pairing:${normalized}`).digest("hex");

async function meta() {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim(),
    userAgent: (h.get("user-agent") ?? "").slice(0, 300),
  };
}

/** Pareia o aparelho com o código digitado. Limite de tentativas por IP. */
export async function pairKiosk(tenantSlug: string, rawCode: string) {
  const m = await meta();
  if (!(await rateLimit(`kiosk-pair:${m.ip}`, 10, 15 * 60_000)).allowed)
    throw new AppError("Muitas tentativas. Aguarde alguns minutos e gere um novo código.");
  const code = normalizePairingCode(rawCode);
  if (!code) throw new AppError("O código tem 8 letras e números, como K7QM-2XPA.");
  const tenant = await resolvePublicTenant(tenantSlug);
  if (!tenant || tenant.status !== "ACTIVE") throw new AppError("Código inválido ou vencido.");
  const db = tenantDb({ tenantId: tenant.id });
  const kiosk = await db.kioskDevice.findFirst({
    where: {
      pairingCodeHash: hashPairingCode(code),
      pairingExpiresAt: { gt: new Date() },
      status: { not: "DISABLED" },
      project: { archivedAt: null },
    },
  });
  if (!kiosk) throw new AppError("Código inválido ou vencido. Gere um novo no console.");

  // Um aparelho por totem: sessões anteriores deste totem caem
  await prisma.session.updateMany({
    where: { kind: "KIOSK", subjectId: kiosk.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  const session = await prisma.session.create({
    data: {
      kind: "KIOSK",
      tenantId: tenant.id,
      subjectId: kiosk.id,
      ip: m.ip,
      userAgent: m.userAgent,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  await db.kioskDevice.update({
    where: { id: kiosk.id },
    data: {
      status: "ACTIVE",
      pairingCodeHash: null,
      pairingExpiresAt: null,
      pairedAt: new Date(),
      deviceSecretHash: createHash("sha256").update(session.id).digest("hex"),
      lastSeenAt: new Date(),
    },
  });
  const token = await new SignJWT({ sid: session.id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(session.expiresAt)
    .sign(key);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
  return { kiosk, tenant };
}

async function sessionId(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return typeof payload.sid === "string" ? payload.sid : null;
  } catch {
    return null;
  }
}

export async function forgetKioskCookie() {
  (await cookies()).delete(COOKIE);
}

export type KioskState =
  | { state: "UNPAIRED" }
  | { state: "DISABLED"; name: string }
  | { state: "OFF"; name: string }
  | { state: "READY"; ctx: KioskContext };

/**
 * Totem pareado neste aparelho e cliente, com o projeto e os recursos ligados.
 * Memoizado por requisição.
 */
export const currentKiosk = cache(async (tenantSlug: string): Promise<KioskState> => {
  const sid = await sessionId();
  if (!sid) return { state: "UNPAIRED" };
  const tenant = await resolvePublicTenant(tenantSlug);
  if (!tenant || tenant.status !== "ACTIVE") return { state: "UNPAIRED" };
  const session = await prisma.session.findUnique({ where: { id: sid } });
  if (
    !session ||
    session.kind !== "KIOSK" ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.tenantId !== tenant.id ||
    !session.subjectId
  )
    return { state: "UNPAIRED" };
  const db = tenantDb({ tenantId: tenant.id });
  const kiosk = await db.kioskDevice.findFirst({
    where: { id: session.subjectId },
    include: { project: { include: { features: true, accreditation: true } } },
  });
  if (!kiosk || kiosk.project.archivedAt) return { state: "UNPAIRED" };
  if (kiosk.status === "DISABLED") return { state: "DISABLED", name: kiosk.name };
  if (kiosk.status !== "ACTIVE") return { state: "UNPAIRED" };
  const modules = await modulesForTenant(tenant);
  const features = enabledProjectFeatures(kiosk.project.features, modules);
  if (!features.has("ACCREDITATION") || !features.has("SELF_SERVICE"))
    return { state: "OFF", name: kiosk.name };
  return {
    state: "READY",
    ctx: {
      tenant,
      db,
      kiosk,
      project: kiosk.project,
      features,
      modules,
      sessionId: session.id,
      scope: { tenantId: tenant.id, projectId: kiosk.projectId },
      /** Facial só com o recurso ligado E o método habilitado no totem. */
      faceOn: features.has("FACE_RECOGNITION") && kiosk.methods.includes("FACE"),
    },
  };
});

type KioskRow = Prisma.KioskDeviceGetPayload<{
  include: { project: { include: { features: true; accreditation: true } } };
}>;

export type KioskContext = {
  tenant: NonNullable<Awaited<ReturnType<typeof resolvePublicTenant>>>;
  db: ReturnType<typeof tenantDb>;
  kiosk: KioskRow;
  project: KioskRow["project"];
  features: ReturnType<typeof enabledProjectFeatures>;
  modules: Awaited<ReturnType<typeof modulesForTenant>>;
  sessionId: string;
  scope: { tenantId: string; projectId: string };
  faceOn: boolean;
};

/**
 * Versão da configuração do totem (sem telemetria): muda quando a
 * organização altera algo no console — o aparelho recarrega sozinho.
 */
export function kioskConfigVersion(k: KioskRow): string {
  const relevant = {
    status: k.status,
    name: k.name,
    welcomeTitle: k.welcomeTitle,
    methods: k.methods,
    printEnabled: k.printEnabled,
    printMode: k.printMode,
    printerDriver: k.printerDriver,
    labelTemplateId: k.labelTemplateId,
    badgeTemplateId: k.badgeTemplateId,
    faceThreshold: k.faceThreshold,
    faceMargin: k.faceMargin,
    livenessRequired: k.livenessRequired,
    confirmBeforePrint: k.confirmBeforePrint,
    allowReprint: k.allowReprint,
    idleSeconds: k.idleSeconds,
    maxCodeFailures: k.maxCodeFailures,
  };
  return createHash("sha256").update(JSON.stringify(relevant)).digest("hex").slice(0, 16);
}

/** Para as actions do totem: exige o totem pronto (senão, erro claro). */
export async function requireKiosk(tenantSlug: string): Promise<KioskContext> {
  const s = await currentKiosk(tenantSlug);
  if (s.state === "READY") return s.ctx;
  if (s.state === "DISABLED") throw new AppError("Totem desativado. Procure a recepção.");
  if (s.state === "OFF")
    throw new AppError("O autoatendimento não está ligado neste evento. Procure a recepção.");
  throw new AppError("Este aparelho não está pareado. Peça um código à organização.");
}

// ── Bilhete de confirmação (HMAC com AUTH_SECRET) ────────────────────────────

const sign = (payload: string) =>
  createHmac("sha256", env.AUTH_SECRET).update(`kiosk-ticket|${payload}`).digest("base64url");
const safeEqual = (a: string, b: string) => timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function issueTicket(
  kioskId: string,
  registrationId: string,
  method: KioskTicket["method"],
): string {
  return encodeKioskTicket(
    { kioskId, registrationId, method, expiresAt: Date.now() + KIOSK_TICKET_TTL_MS },
    sign,
  );
}

export function readTicket(raw: string, kioskId: string): KioskTicket | null {
  return decodeKioskTicket(raw, kioskId, new Date(), sign, safeEqual);
}

// ── Registro das tentativas (sem imagem, só métricas) ────────────────────────

export async function logAttempt(
  ctx: KioskContext,
  a: {
    method: IdentificationMethod;
    outcome: IdentificationOutcome;
    registrationId?: string | null;
    score?: number | null;
    durationMs?: number | null;
    errorCode?: string;
  },
) {
  await ctx.db.kioskIdentificationAttempt.create({
    data: {
      tenantId: ctx.scope.tenantId,
      projectId: ctx.scope.projectId,
      kioskId: ctx.kiosk.id,
      method: a.method,
      outcome: a.outcome,
      registrationId: a.registrationId ?? null,
      score: a.score ?? null,
      durationMs: a.durationMs ?? null,
      errorCode: (a.errorCode ?? "").slice(0, 60),
    },
  });
}

/** Horários das falhas recentes do aparelho (para o limite de tentativas). */
export async function recentFailures(
  ctx: KioskContext,
  kind: "CODE" | "FACE",
  since: Date,
): Promise<Date[]> {
  const rows = await ctx.db.kioskIdentificationAttempt.findMany({
    where: {
      kioskId: ctx.kiosk.id,
      createdAt: { gt: since },
      outcome: { in: ["NO_MATCH", "LOW_CONFIDENCE", "LIVENESS_FAILED"] },
      method: kind === "FACE" ? "FACE" : { in: ["QR", "LOGIN"] },
    },
    select: { createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((r) => r.createdAt);
}
