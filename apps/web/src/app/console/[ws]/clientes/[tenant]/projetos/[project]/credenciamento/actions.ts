"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SAMPLE_REGISTRATION } from "@mais/core";
import {
  clampRetentionDays,
  labelStarter,
  looksLikeScan,
  searchDesk,
  FACE_RETENTION_RANGE,
} from "@mais/core/accreditation";
import { parseCrewScan } from "@mais/core/teams";
import { sendTransactional } from "@mais/messaging";
import { renderSvgPages, renderThermalHtml } from "@mais/documents";
import { defineAction } from "@/server/action";
import {
  deskRow,
  deskRows,
  deskStats,
  markPrintFailed,
  recordPrint,
  renderPrint,
  requireAccreditationWriter,
  resolvePrintTemplate,
  accreditationConfig,
} from "@/server/accreditation";
import { audit } from "@/server/audit";
import { checkInRegistrationById } from "@/server/checkin-core";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { checkInByScan, undoCheckIn } from "@/server/events";
import { checkInCrew } from "@/server/teams-core";
import { enrollFace, faceKey, purgeProjectFaces, removeFace } from "@/server/face";
import {
  hashStaffSecret,
  newStaffSecret,
  staffLinkExpiry,
  staffLinkUrl,
} from "@/server/staff-links";

/**
 * BALCÃO DE CREDENCIAMENTO — Server Actions. Toda action confere no servidor
 * a permissão de edição no projeto e o recurso ACCREDITATION ligado (e, para
 * biometria, FACE_RECOGNITION). Check-in é o mesmo de convites/inscrições.
 */

const base = { tenant: z.string(), projectId: z.string() };
const operatorName = (u: { name: string; email: string }) => u.name || u.email;

async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? "").trim();
}

// ── Busca e check-in ─────────────────────────────────────────────────────────

export const deskSearch = defineAction(
  z.object({ ...base, q: z.string().max(200) }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const rows = await deskRows(p.db, p.projectId);
    const q = i.q.trim();
    if (!q) {
      // Sem busca: os últimos credenciados (o que a recepção mais confere)
      return rows
        .filter((r) => r.checkedInAt)
        .sort((a, b) => (b.checkedInAt ?? "").localeCompare(a.checkedInAt ?? ""))
        .slice(0, 12);
    }
    return searchDesk(rows, q, 30);
  },
  { readOnly: true },
);

export const deskStatsAction = defineAction(
  z.object(base),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    return deskStats(p.db, p.projectId);
  },
  { readOnly: true },
);

/**
 * Check-in pelo balcão: pela inscrição escolhida na busca ou pelo que o leitor
 * USB/câmera "digitou" (QR ou código de 6 dígitos).
 */
export const deskCheckIn = defineAction(
  z.object({
    ...base,
    registrationId: z.string().max(40).optional(),
    raw: z.string().max(400).optional(),
  }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const scope = { tenantId: p.tenantId, projectId: p.projectId };
    const operator = operatorName(p.viewer.user);
    // Crachá da equipe ("EQ-…", módulo Equipes de eventos): registra chegada/saída
    // do turno no mesmo leitor. Só quando a escala está ligada no projeto.
    if (!i.registrationId && i.raw && parseCrewScan(i.raw)) {
      if (!p.features.has("STAFFING"))
        throw new AppError("Este é um crachá da equipe, e a escala não está ligada neste projeto.");
      const crew = await checkInCrew(
        prisma,
        { ...scope, timeZone: p.project.timezone ?? p.tenant.timezone },
        i.raw,
        operator,
      );
      if (!crew.ok) throw new AppError(crew.error);
      await audit({
        action: `staffing.${crew.action === "CHECK_IN" ? "checkin" : "checkout"}`,
        userId: p.viewer.user.id,
        tenantId: p.tenantId,
        projectId: p.projectId,
        entityType: "Project",
        entityId: p.projectId,
        data: { via: "desk", name: crew.name },
      });
      return { result: null, row: null, crew };
    }
    let result;
    if (i.registrationId)
      result = await checkInRegistrationById(prisma, scope, i.registrationId, operator);
    else if (i.raw && looksLikeScan(i.raw)) result = await checkInByScan(scope, i.raw, operator);
    else throw new AppError("Leia o QR do crachá ou escolha a pessoa na lista.");
    if (result.ok && !result.already)
      await audit({
        action: "registration.checkin",
        userId: p.viewer.user.id,
        tenantId: p.tenantId,
        projectId: p.projectId,
        entityType: "Registration",
        entityId: result.guest.id,
        data: { channel: "desk" },
      });
    const row = result.guest ? await deskRow(p.db, p.projectId, result.guest.id) : null;
    return { result, row, crew: null };
  },
);

export const deskUndoCheckIn = defineAction(
  z.object({ ...base, registrationId: z.string() }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const undone = await undoCheckIn(
      { tenantId: p.tenantId, projectId: p.projectId },
      i.registrationId,
    );
    if (undone)
      await audit({
        action: "registration.checkin.undo",
        userId: p.viewer.user.id,
        tenantId: p.tenantId,
        projectId: p.projectId,
        entityType: "Registration",
        entityId: i.registrationId,
        data: { channel: "desk" },
      });
    return deskRow(p.db, p.projectId, i.registrationId);
  },
);

// ── Impressão ────────────────────────────────────────────────────────────────

const driverSchema = z.enum(["WEBUSB_ZPL", "BROWSER", "PDF"]);
const FORMAT = { WEBUSB_ZPL: "svg", BROWSER: "html", PDF: "pdf" } as const;

/**
 * Gera a etiqueta/crachá e já conta a via (BadgePrint + printCount). Segunda
 * via no balcão é permitida, mas fica marcada como reimpressão com o motivo.
 * Se o aparelho não imprimir, `deskPrintFailed` devolve a via.
 */
export const deskPrint = defineAction(
  z.object({
    ...base,
    registrationId: z.string(),
    driver: driverSchema,
    reason: z.string().trim().max(300).default(""),
  }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const cfg = await accreditationConfig(p.db, p.projectId);
    const row = await deskRow(p.db, p.projectId, i.registrationId);
    if (!row) throw new AppError("Inscrição não encontrada neste evento.", "NOT_FOUND");
    if (row.printCount > 0 && !i.reason)
      throw new AppError("Informe o motivo da segunda via.", "INVALID", {
        reason: "Conte por que a etiqueta está sendo impressa de novo.",
      });
    const mode = cfg.deskPrintMode;
    const template = await resolvePrintTemplate(
      p.db,
      p.projectId,
      mode,
      mode === "BADGE" ? cfg.badgeTemplateId : cfg.labelTemplateId,
    );
    const operator = operatorName(p.viewer.user);
    const output = await renderPrint({
      tenantId: p.tenantId,
      projectId: p.projectId,
      registrationIds: [i.registrationId],
      template,
      format: FORMAT[i.driver],
      actor: { type: "USER", label: operator, userId: p.viewer.user.id },
      hideSeats: !p.features.has("TABLES"),
      darkness: cfg.zplDarkness,
    });
    const print = await recordPrint(prisma, {
      tenantId: p.tenantId,
      projectId: p.projectId,
      registrationId: i.registrationId,
      mode,
      channel: "DESK",
      driver: i.driver,
      templateId: template.id,
      printedBy: operator,
      reason: i.reason,
    });
    if (!print) throw new AppError("Inscrição cancelada: não é possível imprimir.");
    await audit({
      action: print.reprint ? "badge.reprint" : "badge.print",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Registration",
      entityId: i.registrationId,
      data: { printId: print.id, driver: i.driver, mode, reason: i.reason },
    });
    return { printId: print.id, reprint: print.reprint, output };
  },
);

export const deskPrintFailed = defineAction(
  z.object({ ...base, printId: z.string() }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const ok = await markPrintFailed(
      prisma,
      { tenantId: p.tenantId, projectId: p.projectId },
      i.printId,
    );
    if (ok)
      await audit({
        action: "badge.print.failed",
        userId: p.viewer.user.id,
        tenantId: p.tenantId,
        projectId: p.projectId,
        entityType: "BadgePrint",
        entityId: i.printId,
      });
    return ok;
  },
);

/** Etiqueta de teste com dados de exemplo (não conta impressão). */
export const testPrint = defineAction(
  z.object({ ...base, driver: driverSchema }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const cfg = await accreditationConfig(p.db, p.projectId);
    const template = await resolvePrintTemplate(
      p.db,
      p.projectId,
      cfg.deskPrintMode,
      cfg.deskPrintMode === "BADGE" ? cfg.badgeTemplateId : cfg.labelTemplateId,
    );
    const sample = {
      ...SAMPLE_REGISTRATION,
      project: { ...SAMPLE_REGISTRATION.project, name: p.project.name },
    };
    if (i.driver === "WEBUSB_ZPL")
      return {
        format: "svg" as const,
        pages: renderSvgPages(template.definition, [sample]),
        darkness: cfg.zplDarkness,
      };
    return {
      format: "html" as const,
      html: renderThermalHtml(template.definition, [sample], { title: "Etiqueta de teste" }).html,
    };
  },
  { readOnly: true },
);

// ── Crachá digital pela Comunicação (só com o módulo ativo) ──────────────────

const CREDENTIAL_TEMPLATE = {
  name: "Crachá digital (padrão)",
  emailSubject: "Seu crachá digital · {{projeto}}",
  emailBody: [
    "Olá, {{primeiro_nome}}!",
    "",
    "Este é o seu crachá digital para **{{projeto}}**.",
    "",
    "Na entrada, mostre o QR code ou informe o código **{{codigo}}** no totem ou na recepção.",
  ].join("\n"),
  whatsappBody: [
    "Olá, {{primeiro_nome}}! Seu crachá digital para *{{projeto}}*:",
    "",
    "{{link_cracha}}",
    "Código para o totem e a recepção: *{{codigo}}*",
  ].join("\n"),
  includeActions: true,
};

export const deskSendCredential = defineAction(
  z.object({ ...base, registrationId: z.string() }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    if (!p.modules.has("COMMUNICATION"))
      throw new AppError(
        "O envio automático depende do módulo de Comunicação. Informe o código à pessoa.",
        "FORBIDDEN",
      );
    const row = await deskRow(p.db, p.projectId, i.registrationId);
    if (!row) throw new AppError("Inscrição não encontrada neste evento.", "NOT_FOUND");
    const input = {
      tenantId: p.tenantId,
      projectId: p.projectId,
      registrationId: i.registrationId,
      channels: ["EMAIL", "WHATSAPP"] as ("EMAIL" | "WHATSAPP")[],
      reason: "accreditation.credential",
      // Reenvio intencional: uma ocorrência por janela de 10 minutos (evita toque duplo)
      occurrence: String(Math.floor(Date.now() / 600_000)),
    };
    let r = await sendTransactional(prisma, { ...input, purpose: "REGISTRATION_CONFIRMED" });
    if (!r.ok) r = await sendTransactional(prisma, { ...input, template: CREDENTIAL_TEMPLATE });
    if (!r.ok) throw new AppError(r.error);
    await audit({
      action: "registration.credential.send",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Registration",
      entityId: i.registrationId,
      data: { outcomes: r.data.map((o) => `${o.channel}:${o.status}`) },
    });
    const queued = r.data.filter((o) => o.status === "QUEUED").map((o) => o.channel);
    const skipped = r.data.filter((o) => o.status !== "QUEUED").map((o) => o.detail ?? o.status);
    return { queued, skipped };
  },
);

// ── Biometria no balcão ──────────────────────────────────────────────────────

export const deskEnrollFace = defineAction(
  z.object({
    ...base,
    registrationId: z.string(),
    descriptors: z.array(z.array(z.number()).length(128)).min(1).max(5),
    consent: z.literal(true, { message: "A pessoa precisa autorizar o uso da biometria." }),
  }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId, "FACE_RECOGNITION");
    const row = await deskRow(p.db, p.projectId, i.registrationId);
    if (!row) throw new AppError("Inscrição não encontrada neste evento.", "NOT_FOUND");
    const r = await enrollFace(
      prisma,
      { tenantId: p.tenantId, projectId: p.projectId },
      {
        personId: row.personId,
        descriptors: i.descriptors,
        consent: i.consent,
        source: "balcao",
        ip: await clientIp(),
        key: faceKey(),
      },
    );
    if (!r.ok) throw new AppError(r.error);
    await audit({
      action: "face.enroll",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Person",
      entityId: row.personId,
      data: { source: "balcao", replaced: r.replaced },
    });
    return { expiresAt: r.expiresAt.toISOString() };
  },
);

export const deskRemoveFace = defineAction(
  z.object({ ...base, registrationId: z.string() }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId, "FACE_RECOGNITION");
    const row = await deskRow(p.db, p.projectId, i.registrationId);
    if (!row) throw new AppError("Inscrição não encontrada neste evento.", "NOT_FOUND");
    const removed = await removeFace(
      prisma,
      { tenantId: p.tenantId, projectId: p.projectId },
      {
        personId: row.personId,
        source: "balcao",
        ip: await clientIp(),
      },
    );
    await audit({
      action: "face.remove",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Person",
      entityId: row.personId,
      data: { source: "balcao", removed },
    });
    return removed;
  },
);

export const faceStatusOf = defineAction(
  z.object({ ...base, registrationId: z.string() }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId, "FACE_RECOGNITION");
    const row = await deskRow(p.db, p.projectId, i.registrationId);
    if (!row) return null;
    const f = await p.db.faceEnrollment.findFirst({
      where: { projectId: p.projectId, personId: row.personId, expiresAt: { gt: new Date() } },
      select: { createdAt: true, source: true, expiresAt: true },
    });
    return f
      ? {
          createdAt: f.createdAt.toISOString(),
          source: f.source,
          expiresAt: f.expiresAt.toISOString(),
        }
      : null;
  },
  { readOnly: true },
);

export const purgeFaces = defineAction(
  z.object({ ...base, confirm: z.literal("APAGAR") }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId, "FACE_RECOGNITION");
    if (p.role !== "ADMIN" && p.role !== "MANAGER")
      throw new AppError("Só gestores podem apagar a biometria do projeto.", "FORBIDDEN");
    const count = await purgeProjectFaces(prisma, { tenantId: p.tenantId, projectId: p.projectId });
    await audit({
      action: "face.purge",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Project",
      entityId: p.projectId,
      data: { count, by: "operator" },
    });
    revalidatePath("/console", "layout");
    return count;
  },
);

// ── Configuração (etiqueta, biometria) ───────────────────────────────────────

export const saveAccreditationSettings = defineAction(
  z.object({
    ...base,
    labelTemplateId: z.string().nullable(),
    badgeTemplateId: z.string().nullable(),
    deskPrintMode: z.enum(["LABEL", "BADGE"]),
    zplDarkness: z.number().int().min(-30).max(30),
    faceRetentionDays: z
      .number()
      .int()
      .min(FACE_RETENTION_RANGE.min, "Mínimo de 1 dia após o evento.")
      .max(FACE_RETENTION_RANGE.max, "Máximo de 90 dias após o evento."),
    faceSelfEnrollment: z.boolean(),
  }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    for (const [id, kind] of [
      [i.labelTemplateId, "LABEL"],
      [i.badgeTemplateId, "BADGE"],
    ] as const) {
      if (!id) continue;
      const ok = await p.db.documentTemplate.count({
        where: {
          id,
          kind,
          archivedAt: null,
          OR: [{ projectId: p.projectId }, { projectId: null }],
        },
      });
      if (!ok) throw new AppError("Modelo não encontrado neste cliente.", "NOT_FOUND");
    }
    const data = {
      labelTemplateId: i.labelTemplateId,
      badgeTemplateId: i.badgeTemplateId,
      deskPrintMode: i.deskPrintMode,
      zplDarkness: i.zplDarkness,
      faceRetentionDays: clampRetentionDays(i.faceRetentionDays),
      faceSelfEnrollment: i.faceSelfEnrollment,
      updatedBy: operatorName(p.viewer.user),
    };
    await p.db.accreditationSettings.upsert({
      where: { projectId: p.projectId },
      create: { ...data, projectId: p.projectId, tenantId: p.tenantId },
      update: data,
    });
    // O prazo novo vale também para quem já cadastrou o rosto
    if (p.features.has("FACE_RECOGNITION") && (p.project.endsAt || p.project.startsAt)) {
      const end = (p.project.endsAt ?? p.project.startsAt)!;
      await p.db.faceEnrollment.updateMany({
        where: { projectId: p.projectId },
        data: { expiresAt: new Date(end.getTime() + data.faceRetentionDays * 86_400_000) },
      });
    }
    await audit({
      action: "accreditation.settings.update",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Project",
      entityId: p.projectId,
      data,
    });
    revalidatePath("/console", "layout");
    return null;
  },
);

/** Cria um modelo de etiqueta do projeto no tamanho escolhido e o põe em uso. */
export const createLabelTemplate = defineAction(
  z.object({
    ...base,
    width: z.number().min(30).max(120),
    height: z.number().min(20).max(160),
    qr: z.boolean().default(true),
  }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    if (!p.modules.has("DOCUMENTS"))
      throw new AppError("Modelos personalizados dependem do módulo de Documentos.", "FORBIDDEN");
    const definition = labelStarter(i.width, i.height, { qr: i.qr });
    const t = await p.db.documentTemplate.create({
      data: {
        tenantId: p.tenantId,
        projectId: p.projectId,
        kind: "LABEL",
        name: `Etiqueta ${i.width} × ${i.height} mm`,
        description: `Credenciamento de ${p.project.name}`,
        definition,
        createdBy: operatorName(p.viewer.user),
      },
    });
    await p.db.accreditationSettings.upsert({
      where: { projectId: p.projectId },
      create: { projectId: p.projectId, tenantId: p.tenantId, labelTemplateId: t.id },
      update: { labelTemplateId: t.id },
    });
    await audit({
      action: "documents.template.create",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "DocumentTemplate",
      entityId: t.id,
      data: { from: "accreditation", width: i.width, height: i.height },
    });
    revalidatePath("/console", "layout");
    return { id: t.id };
  },
);

// ── Links da recepção ────────────────────────────────────────────────────────

export const createStaffLink = defineAction(
  z.object({
    ...base,
    label: z.string().trim().min(1, "Dê um nome ao link (ex.: Recepção — entrada).").max(80),
    hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 14),
    allowCheckIn: z.boolean(),
    allowExport: z.boolean(),
  }),
  async (i) => {
    const p = await requireAccreditationWriter(i.tenant, i.projectId);
    const secret = newStaffSecret();
    const link = await p.db.staffAccessLink.create({
      data: {
        tenantId: p.tenantId,
        projectId: p.projectId,
        label: i.label,
        tokenHash: hashStaffSecret(secret),
        allowCheckIn: i.allowCheckIn,
        allowExport: i.allowExport,
        expiresAt: staffLinkExpiry(i.hours),
        createdBy: operatorName(p.viewer.user),
      },
    });
    await audit({
      action: "accreditation.staff_link.create",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "StaffAccessLink",
      entityId: link.id,
      data: {
        label: i.label,
        hours: i.hours,
        allowCheckIn: i.allowCheckIn,
        allowExport: i.allowExport,
      },
    });
    revalidatePath("/console", "layout");
    // O endereço completo só aparece agora: no banco fica o hash
    return { id: link.id, url: await staffLinkUrl(p.tenant, secret) };
  },
);

export const revokeStaffLink = defineAction(z.object({ ...base, id: z.string() }), async (i) => {
  const p = await requireAccreditationWriter(i.tenant, i.projectId);
  const r = await p.db.staffAccessLink.updateMany({
    where: { id: i.id, projectId: p.projectId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (r.count)
    await audit({
      action: "accreditation.staff_link.revoke",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "StaffAccessLink",
      entityId: i.id,
    });
  revalidatePath("/console", "layout");
  return null;
});
