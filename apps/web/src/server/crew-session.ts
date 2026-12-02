import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { normalizeEmail, normalizePhone } from "@mais/core";
import { consoleAccess } from "@mais/core/workspaces";
import {
  ACCESS_CODE_TTL_MS,
  accessCodeState,
  CREW_ACCESS_QUEUE,
  CREW_SESSION_TTL_MS,
  makeAccessCode,
  MAX_CODE_ATTEMPTS,
  type CrewAccessPayload,
} from "@mais/core/teams";
import { enqueueJob } from "@mais/messaging";
import { PRODUCT } from "@/config/product";
import { prisma } from "./db";
import { env, isProd } from "./env";
import { AppError } from "./errors";
import { modulesForWorkspace } from "./modules";
import { rateLimit } from "./rate-limit";

/**
 * ÁREA DO COLABORADOR (/escala/<assinante>) — entrada SEM senha: código de 6
 * dígitos ou link mágico, por e-mail ou WhatsApp (nunca CPF como senha).
 *
 *  • a resposta ao pedido é sempre a mesma (não revela se o contato existe);
 *  • o código e o link são guardados só como hash; uso único; 15 minutos;
 *    5 tentativas erradas invalidam o código;
 *  • o link mágico abre uma página com o botão "Entrar" (POST): pré-visualização
 *    de link do WhatsApp/e-mail não consome o acesso;
 *  • sessão revogável (Session kind CREW) num cookie próprio, separado do
 *    console — o gestor e o colaborador podem usar o mesmo navegador.
 */

const COOKIE = "mais_crew";
const TICKET = "mais_crew_ticket";
const key = new TextEncoder().encode(env.AUTH_SECRET);

const hashCode = (codeId: string, code: string) =>
  createHmac("sha256", env.AUTH_SECRET).update(`${codeId}:${code}`).digest("hex");
const hashLink = (raw: string) => createHash("sha256").update(raw).digest("hex");

async function meta() {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim(),
    userAgent: (h.get("user-agent") ?? "").slice(0, 300),
  };
}

/** Assinante com a área do colaborador disponível (plano com o módulo, não cancelado). */
export const crewWorkspace = cache(async (slug: string) => {
  const ws = await prisma.workspace.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true, status: true, whiteLabel: true },
  });
  if (!ws || consoleAccess(ws.status) === "blocked") return null;
  if (!(await modulesForWorkspace(ws.id)).has("EVENT_TEAMS")) return null;
  return ws;
});

async function signed(value: Record<string, string>, expires: Date) {
  return new SignJWT(value)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(key);
}

async function readSigned(name: string): Promise<Record<string, unknown> | null> {
  const token = (await cookies()).get(name)?.value;
  if (!token) return null;
  try {
    return (await jwtVerify(token, key, { algorithms: ["HS256"] })).payload;
  } catch {
    return null;
  }
}

/**
 * Pede o código. Sempre "deu certo" para quem pede; se o contato for de um
 * colaborador ativo, cria o código e enfileira a entrega (fila crew.access).
 */
export async function requestCrewAccess(wsSlug: string, contact: string) {
  const m = await meta();
  const email = contact.includes("@") ? normalizeEmail(contact) : "";
  const phone = email ? null : normalizePhone(contact);
  if (!email && !phone) throw new AppError("Informe um e-mail ou um celular com DDD.");
  const id = email || phone!.e164;
  if (
    !(await rateLimit(`crew-access:${m.ip}`, 20, 15 * 60_000)).allowed ||
    !(await rateLimit(`crew-access:${wsSlug}:${id}`, 5, 15 * 60_000)).allowed
  )
    throw new AppError("Muitos pedidos seguidos. Aguarde alguns minutos e tente de novo.");

  const ws = await crewWorkspace(wsSlug);
  const member = ws
    ? await prisma.crewMember.findFirst({
        where: {
          workspaceId: ws.id,
          active: true,
          archivedAt: null,
          ...(email ? { emailNorm: email } : { phone: phone!.e164 }),
        },
      })
    : null;

  const now = new Date();
  let codeId = `x${randomBytes(12).toString("hex")}`; // fictício: a tela é a mesma
  if (ws && member) {
    const code = makeAccessCode(randomInt);
    const raw = randomBytes(32).toString("base64url");
    const row = await prisma.$transaction(async (tx) => {
      // Um código aberto por vez: os anteriores deixam de valer
      await tx.crewAccessCode.updateMany({
        where: { crewMemberId: member.id, usedAt: null },
        data: { usedAt: now },
      });
      const c = await tx.crewAccessCode.create({
        data: {
          workspaceId: ws.id,
          crewMemberId: member.id,
          codeHash: "",
          linkHash: hashLink(raw),
          channel: email ? "EMAIL" : "WHATSAPP",
          expiresAt: new Date(now.getTime() + ACCESS_CODE_TTL_MS),
        },
      });
      await tx.crewAccessCode.update({
        where: { id: c.id },
        data: { codeHash: hashCode(c.id, code) },
      });
      const payload: CrewAccessPayload = {
        codeId: c.id,
        channel: email ? "EMAIL" : "WHATSAPP",
        to: email ? member.email : member.phone,
        name: member.name,
        code,
        link: `${env.APP_URL.replace(/\/+$/, "")}/escala/acesso/${raw}`,
        workspaceName: ws.whiteLabel ? ws.name : `${ws.name} · ${PRODUCT.name}`,
        brandColor: PRODUCT.brandColor,
      };
      await enqueueJob(tx, {
        queue: CREW_ACCESS_QUEUE,
        payload,
        uniqueKey: `crew.access:${c.id}`,
        maxAttempts: 4,
      });
      return c;
    });
    codeId = row.id;
  }
  (await cookies()).set(
    TICKET,
    await signed({ codeId, ws: wsSlug }, new Date(now.getTime() + ACCESS_CODE_TTL_MS)),
    {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      path: "/escala",
      maxAge: ACCESS_CODE_TTL_MS / 1000,
    },
  );
  return { channel: email ? ("EMAIL" as const) : ("WHATSAPP" as const) };
}

async function startSession(crewMemberId: string, wsSlug: string) {
  const m = await meta();
  const session = await prisma.session.create({
    data: {
      kind: "CREW",
      subjectId: crewMemberId,
      ip: m.ip,
      userAgent: m.userAgent,
      expiresAt: new Date(Date.now() + CREW_SESSION_TTL_MS),
    },
  });
  await prisma.crewMember.update({
    where: { id: crewMemberId },
    data: { lastLoginAt: new Date() },
  });
  (await cookies()).set(COOKIE, await signed({ sid: session.id, ws: wsSlug }, session.expiresAt), {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
  (await cookies()).delete({ name: TICKET, path: "/escala" });
}

/** Confere o código digitado (do pedido guardado no cookie de etapa). */
export async function verifyCrewCode(wsSlug: string, code: string) {
  const m = await meta();
  if (!(await rateLimit(`crew-code:${m.ip}`, 30, 15 * 60_000)).allowed)
    throw new AppError("Muitas tentativas. Aguarde alguns minutos.");
  const ticket = await readSigned(TICKET);
  const codeId = typeof ticket?.codeId === "string" ? ticket.codeId : "";
  if (!codeId || ticket?.ws !== wsSlug) throw new AppError("O código expirou. Peça um novo.");
  const row = await prisma.crewAccessCode.findUnique({
    where: { id: codeId },
    include: { crewMember: { include: { workspace: { select: { slug: true } } } } },
  });
  const now = new Date();
  if (!row || row.crewMember.workspace.slug !== wsSlug)
    throw new AppError("Código incorreto. Confira a mensagem e tente de novo.");
  const state = accessCodeState(row, now);
  if (state !== "VALID")
    throw new AppError(
      state === "LOCKED"
        ? "Tentativas demais com este código. Peça um novo."
        : "Este código não vale mais. Peça um novo.",
    );
  const expected = Buffer.from(row.codeHash, "hex");
  const given = Buffer.from(hashCode(row.id, code.replace(/\D/g, "")), "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    await prisma.crewAccessCode.updateMany({
      where: { id: row.id, attempts: { lt: MAX_CODE_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    const left = MAX_CODE_ATTEMPTS - row.attempts - 1;
    throw new AppError(
      left > 0
        ? `Código incorreto. ${left === 1 ? "Resta 1 tentativa" : `Restam ${left} tentativas`}.`
        : "Tentativas demais com este código. Peça um novo.",
    );
  }
  const used = await prisma.crewAccessCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: now },
  });
  if (!used.count) throw new AppError("Este código acabou de ser usado. Peça um novo.");
  if (!row.crewMember.active || row.crewMember.archivedAt)
    throw new AppError("Seu cadastro está inativo. Fale com o gestor da equipe.");
  await startSession(row.crewMemberId, wsSlug);
}

/** Link mágico: dados para a página de confirmação (sem consumir). */
export async function peekCrewLink(raw: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(raw)) return null;
  const row = await prisma.crewAccessCode.findUnique({
    where: { linkHash: hashLink(raw) },
    include: {
      crewMember: { include: { workspace: { select: { slug: true, name: true } } } },
    },
  });
  if (!row) return null;
  return {
    valid: accessCodeState(row, new Date()) === "VALID" && row.crewMember.active,
    name: row.crewMember.name,
    workspace: row.crewMember.workspace,
  };
}

/** Link mágico: consome e abre a sessão (POST do botão "Entrar"). */
export async function consumeCrewLink(raw: string): Promise<string> {
  const row = /^[A-Za-z0-9_-]{20,100}$/.test(raw)
    ? await prisma.crewAccessCode.findUnique({
        where: { linkHash: hashLink(raw) },
        include: { crewMember: { include: { workspace: { select: { slug: true } } } } },
      })
    : null;
  const now = new Date();
  if (!row || accessCodeState(row, now) !== "VALID" || !row.crewMember.active)
    throw new AppError("Este link não vale mais. Peça um novo código.");
  if (!(await crewWorkspace(row.crewMember.workspace.slug)))
    throw new AppError("A área da equipe não está disponível.");
  const used = await prisma.crewAccessCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: now },
  });
  if (!used.count) throw new AppError("Este link acabou de ser usado. Peça um novo código.");
  await startSession(row.crewMemberId, row.crewMember.workspace.slug);
  return row.crewMember.workspace.slug;
}

/** Colaborador logado neste assinante (ou null). Memoizado por requisição. */
export const currentCrewMember = cache(async (wsSlug: string) => {
  const payload = await readSigned(COOKIE);
  const sid = typeof payload?.sid === "string" ? payload.sid : null;
  if (!sid) return null;
  const ws = await crewWorkspace(wsSlug);
  if (!ws) return null;
  const session = await prisma.session.findUnique({ where: { id: sid } });
  if (
    !session ||
    session.kind !== "CREW" ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    !session.subjectId
  )
    return null;
  const member = await prisma.crewMember.findFirst({
    where: { id: session.subjectId, workspaceId: ws.id, active: true, archivedAt: null },
  });
  if (!member) return null;
  return { member, workspace: ws, sessionId: session.id };
});

export async function crewLogout() {
  const payload = await readSigned(COOKIE);
  if (typeof payload?.sid === "string")
    await prisma.session.updateMany({
      where: { id: payload.sid, kind: "CREW", revokedAt: null },
      data: { revokedAt: new Date() },
    });
  (await cookies()).delete(COOKIE);
}

/** O gestor encerra todas as sessões do colaborador (ex.: celular perdido, desligamento). */
export async function revokeCrewSessions(crewMemberId: string) {
  await prisma.session.updateMany({
    where: { kind: "CREW", subjectId: crewMemberId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
