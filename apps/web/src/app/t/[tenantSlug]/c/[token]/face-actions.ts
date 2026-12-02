"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { defineAction } from "@/server/action";
import { audit } from "@/server/audit";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { enrollFace, faceKey, removeFace } from "@/server/face";
import { selfEnrollment } from "@/server/face-public";
import { loadCredential } from "@/server/invite-public";
import { rateLimit } from "@/server/rate-limit";

/**
 * Cadastro facial pela própria pessoa, na credencial digital. O token do link
 * é o segredo; consentimento específico obrigatório (LGPD art. 11).
 */

async function context(tenantSlug: string, token: string) {
  const h = await headers();
  const ip = (h.get("x-forwarded-for")?.split(",")[0] ?? "local").trim();
  if (!(await rateLimit(`face-self:${ip}`, 20, 10 * 60_000)).allowed)
    throw new AppError("Muitas tentativas seguidas. Aguarde alguns minutos.");
  const c = await loadCredential(tenantSlug, token);
  if (!c || !(await selfEnrollment(c)))
    throw new AppError("O cadastro do rosto não está disponível para esta inscrição.");
  return { c, ip, scope: { tenantId: c.tenant.id, projectId: c.project.id } };
}

export const enrollMyFace = defineAction(
  z.object({
    tenantSlug: z.string().max(80),
    token: z.string().max(64),
    descriptors: z.array(z.array(z.number()).length(128)).min(1).max(5),
    consent: z.literal(true, { message: "Para cadastrar o rosto, aceite o uso da biometria." }),
  }),
  async (i) => {
    const { c, ip, scope } = await context(i.tenantSlug, i.token);
    const r = await enrollFace(prisma, scope, {
      personId: c.registration.personId,
      descriptors: i.descriptors,
      consent: i.consent,
      source: c.isInvite ? "convite" : "inscricao",
      ip,
      key: faceKey(),
    });
    if (!r.ok) throw new AppError(r.error);
    await audit({
      action: "face.enroll",
      actorType: "PERSON",
      actorLabel: `${c.registration.person.firstName} ${c.registration.person.lastName}`.trim(),
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      entityType: "Person",
      entityId: c.registration.personId,
      data: { source: c.isInvite ? "convite" : "inscricao", replaced: r.replaced },
    });
    return { expiresAt: r.expiresAt.toISOString() };
  },
);

export const removeMyFace = defineAction(
  z.object({ tenantSlug: z.string().max(80), token: z.string().max(64) }),
  async (i) => {
    const { c, ip, scope } = await context(i.tenantSlug, i.token);
    const removed = await removeFace(prisma, scope, {
      personId: c.registration.personId,
      source: c.isInvite ? "convite" : "inscricao",
      ip,
    });
    await audit({
      action: "face.remove",
      actorType: "PERSON",
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      entityType: "Person",
      entityId: c.registration.personId,
      data: { removed, by: "self" },
    });
    return removed;
  },
);
