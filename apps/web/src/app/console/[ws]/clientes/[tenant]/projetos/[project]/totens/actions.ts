"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  clampMargin,
  clampMaxAttempts,
  clampThreshold,
  makePairingCode,
  normalizePairingCode,
  PAIRING_TTL_MS,
} from "@mais/core/accreditation";
import { defineAction } from "@/server/action";
import { requireAccreditationWriter } from "@/server/accreditation";
import { audit } from "@/server/audit";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { hashPairingCode } from "@/server/kiosk";

/**
 * TOTENS — cadastro, pareamento e configuração. Tudo exige o recurso
 * SELF_SERVICE ligado (módulo de autoatendimento contratado).
 */

const base = { tenant: z.string(), projectId: z.string() };
const refresh = () => revalidatePath("/console", "layout");

const configSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome ao totem.").max(80),
  location: z.string().trim().max(120).default(""),
  welcomeTitle: z.string().trim().max(120).default(""),
  methods: z
    .array(z.enum(["FACE", "QR", "LOGIN"]))
    .min(1, "Ligue ao menos uma forma de identificação."),
  printEnabled: z.boolean(),
  printMode: z.enum(["LABEL", "BADGE"]),
  printerDriver: z.enum(["AUTO", "WEBUSB_ZPL", "BROWSER_KIOSK", "PDF"]),
  labelTemplateId: z.string().nullable(),
  badgeTemplateId: z.string().nullable(),
  faceThreshold: z.number().min(0.3).max(0.6),
  faceMargin: z.number().min(0).max(0.2),
  livenessRequired: z.boolean(),
  confirmBeforePrint: z.boolean(),
  allowReprint: z.boolean(),
  idleSeconds: z.number().int().min(10, "Mínimo de 10 segundos.").max(300),
  maxCodeFailures: z.number().int().min(3).max(50),
});

export type KioskConfigInput = z.input<typeof configSchema>;

async function writer(tenant: string, projectId: string) {
  return requireAccreditationWriter(tenant, projectId, "SELF_SERVICE");
}

async function checkTemplates(p: Awaited<ReturnType<typeof writer>>, ids: (string | null)[]) {
  for (const id of ids) {
    if (!id) continue;
    const ok = await p.db.documentTemplate.count({
      where: { id, archivedAt: null, OR: [{ projectId: p.projectId }, { projectId: null }] },
    });
    if (!ok) throw new AppError("Modelo de etiqueta não encontrado neste cliente.", "NOT_FOUND");
  }
}

function normalize(i: z.infer<typeof configSchema>, faceOn: boolean) {
  const methods = faceOn ? i.methods : i.methods.filter((m) => m !== "FACE");
  // Sem o reconhecimento facial ligado, o totem não oferece o rosto
  if (!methods.length) throw new AppError("Ligue o QR ou o código para este totem.");
  return {
    ...i,
    methods,
    faceThreshold: clampThreshold(i.faceThreshold),
    faceMargin: clampMargin(i.faceMargin),
    maxCodeFailures: clampMaxAttempts(i.maxCodeFailures),
  };
}

export const createKiosk = defineAction(
  configSchema.extend(base),
  async ({ tenant, projectId, ...cfg }) => {
    const p = await writer(tenant, projectId);
    await checkTemplates(p, [cfg.labelTemplateId, cfg.badgeTemplateId]);
    const data = normalize(cfg, p.features.has("FACE_RECOGNITION"));
    const k = await p.db.kioskDevice.create({
      data: { ...data, tenantId: p.tenantId, projectId: p.projectId },
    });
    await audit({
      action: "kiosk.create",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "KioskDevice",
      entityId: k.id,
      data: { name: k.name },
    });
    refresh();
    return { id: k.id };
  },
);

export const updateKiosk = defineAction(
  configSchema.extend({ ...base, id: z.string() }),
  async ({ tenant, projectId, id, ...cfg }) => {
    const p = await writer(tenant, projectId);
    await checkTemplates(p, [cfg.labelTemplateId, cfg.badgeTemplateId]);
    const data = normalize(cfg, p.features.has("FACE_RECOGNITION"));
    const r = await p.db.kioskDevice.updateMany({ where: { id, projectId: p.projectId }, data });
    if (!r.count) throw new AppError("Totem não encontrado.", "NOT_FOUND");
    await audit({
      action: "kiosk.update",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "KioskDevice",
      entityId: id,
      data,
    });
    refresh();
    return null;
  },
);

/** Novo código de pareamento (vale 15 min). Só o hash vai ao banco. */
export const newPairingCode = defineAction(z.object({ ...base, id: z.string() }), async (i) => {
  const p = await writer(i.tenant, i.projectId);
  const code = makePairingCode(randomInt);
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  const r = await p.db.kioskDevice.updateMany({
    where: { id: i.id, projectId: p.projectId, status: { not: "DISABLED" } },
    data: {
      pairingCodeHash: hashPairingCode(normalizePairingCode(code) ?? code),
      pairingExpiresAt: expiresAt,
    },
  });
  if (!r.count) throw new AppError("Totem não encontrado ou desativado.", "NOT_FOUND");
  await audit({
    action: "kiosk.pairing_code",
    userId: p.viewer.user.id,
    tenantId: p.tenantId,
    projectId: p.projectId,
    entityType: "KioskDevice",
    entityId: i.id,
  });
  return { code, expiresAt: expiresAt.toISOString() };
});

async function revokeDevice(tenantId: string, kioskId: string) {
  await prisma.session.updateMany({
    where: { kind: "KIOSK", tenantId, subjectId: kioskId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Desfaz o pareamento: o aparelho cai na hora e volta a pedir código. */
export const unpairKiosk = defineAction(z.object({ ...base, id: z.string() }), async (i) => {
  const p = await writer(i.tenant, i.projectId);
  const k = await p.db.kioskDevice.findFirst({ where: { id: i.id, projectId: p.projectId } });
  if (!k) throw new AppError("Totem não encontrado.", "NOT_FOUND");
  await revokeDevice(p.tenantId, k.id);
  await p.db.kioskDevice.updateMany({
    where: { id: k.id },
    data: {
      status: k.status === "DISABLED" ? "DISABLED" : "PENDING_PAIRING",
      pairedAt: null,
      deviceSecretHash: null,
      pairingCodeHash: null,
      pairingExpiresAt: null,
    },
  });
  await audit({
    action: "kiosk.unpair",
    userId: p.viewer.user.id,
    tenantId: p.tenantId,
    projectId: p.projectId,
    entityType: "KioskDevice",
    entityId: k.id,
  });
  refresh();
  return null;
});

export const setKioskEnabled = defineAction(
  z.object({ ...base, id: z.string(), enabled: z.boolean() }),
  async (i) => {
    const p = await writer(i.tenant, i.projectId);
    const k = await p.db.kioskDevice.findFirst({ where: { id: i.id, projectId: p.projectId } });
    if (!k) throw new AppError("Totem não encontrado.", "NOT_FOUND");
    await p.db.kioskDevice.updateMany({
      where: { id: k.id },
      data: { status: i.enabled ? (k.pairedAt ? "ACTIVE" : "PENDING_PAIRING") : "DISABLED" },
    });
    await audit({
      action: i.enabled ? "kiosk.enable" : "kiosk.disable",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "KioskDevice",
      entityId: k.id,
    });
    refresh();
    return null;
  },
);

export const deleteKiosk = defineAction(z.object({ ...base, id: z.string() }), async (i) => {
  const p = await writer(i.tenant, i.projectId);
  const k = await p.db.kioskDevice.findFirst({ where: { id: i.id, projectId: p.projectId } });
  if (!k) throw new AppError("Totem não encontrado.", "NOT_FOUND");
  await revokeDevice(p.tenantId, k.id);
  await p.db.kioskDevice.deleteMany({ where: { id: k.id } });
  await audit({
    action: "kiosk.delete",
    userId: p.viewer.user.id,
    tenantId: p.tenantId,
    projectId: p.projectId,
    entityType: "KioskDevice",
    entityId: k.id,
    data: { name: k.name },
  });
  refresh();
  return null;
});
