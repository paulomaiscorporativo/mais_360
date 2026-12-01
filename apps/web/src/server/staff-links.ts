import "server-only";
import { createHash, randomInt } from "node:crypto";
import { enabledProjectFeatures, makeToken } from "@mais/core";
import { clampStaffLinkHours, isStaffLinkSecret, staffLinkState } from "@mais/core/accreditation";
import { modulesForTenant } from "./modules";
import { tenantPublicBase } from "./public-links";
import { tenantDb, type TenantDb } from "./tenant-db";
import { resolvePublicTenant } from "./tenant-resolve";

/**
 * LISTA DA RECEPÇÃO POR LINK — equipe terceirizada sem login. O segredo vai
 * só no link (mostrado uma vez); no banco fica o hash. Expira, é revogável e
 * só funciona com o credenciamento ligado no projeto.
 */

export const hashStaffSecret = (secret: string) =>
  createHash("sha256").update(`staff-link:${secret}`).digest("hex");

export function newStaffSecret() {
  // Só letras e números (cabe em QR e em mensagem sem quebrar)
  return makeToken(randomInt, 32);
}

export async function staffLinkUrl(tenant: { id: string; slug: string }, secret: string) {
  return `${await tenantPublicBase(tenant)}/recepcao/${secret}`;
}

export function staffLinkExpiry(hours: number, now = new Date()) {
  return new Date(now.getTime() + clampStaffLinkHours(hours) * 3600_000);
}

/** Link válido → cliente, projeto e permissões; senão null (não revela o motivo). */
export async function resolveStaffLink(tenantSlug: string, secret: string) {
  if (!isStaffLinkSecret(secret)) return null;
  const tenant = await resolvePublicTenant(tenantSlug);
  if (!tenant || tenant.status !== "ACTIVE") return null;
  const db = tenantDb({ tenantId: tenant.id });
  const link = await db.staffAccessLink.findFirst({
    where: { tokenHash: hashStaffSecret(secret) },
    include: { project: { include: { features: true } } },
  });
  if (!link || link.project.archivedAt) return null;
  if (staffLinkState(link, new Date()) !== "ACTIVE") return null;
  const modules = await modulesForTenant(tenant);
  const features = enabledProjectFeatures(link.project.features, modules);
  if (!features.has("ACCREDITATION")) return null;
  return {
    tenant,
    db,
    link,
    project: link.project,
    features,
    scope: { tenantId: tenant.id, projectId: link.projectId },
  };
}

/** Marca o uso (sem bloquear a página se falhar). */
export async function touchStaffLink(db: TenantDb, id: string) {
  await db.staffAccessLink
    .updateMany({ where: { id }, data: { lastUsedAt: new Date(), useCount: { increment: 1 } } })
    .catch(() => {});
}
