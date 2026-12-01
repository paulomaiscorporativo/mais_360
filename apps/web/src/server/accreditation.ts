import "server-only";
import { inviteStatus, LABEL_80X40, parseDefinition, type InviteStatus } from "@mais/core";
import { indexRow, type DeskSearchIndex } from "@mais/core/accreditation";
import { companyOf } from "@mais/core/sorting";
import { renderPdf, renderSvgPages, renderThermalHtml, type SvgPage } from "@mais/documents";
import type { ActorType, BadgePrintChannel, PrintMode, Prisma, PrismaClient } from "@mais/db";
import { prisma } from "./db";
import { registrationData, readStoredFile } from "./documents";
import { AppError } from "./errors";
import { requireProjectWriter } from "./projects";
import type { TenantDb } from "./tenant-db";

/**
 * CREDENCIAMENTO — serviços de servidor do balcão, da lista da recepção e da
 * impressão de etiquetas. O check-in é o MESMO de convites e inscrições
 * (checkin-core.ts); a etiqueta sai do motor único de documentos.
 */

type Db = TenantDb;

/**
 * Para Server Actions: permissão de edição no projeto + recurso ligado.
 * Checado no servidor (a tela esconder não basta — CLAUDE.md).
 */
export async function requireAccreditationWriter(
  tenantSlug: string,
  projectId: string,
  feature: "ACCREDITATION" | "SELF_SERVICE" | "FACE_RECOGNITION" = "ACCREDITATION",
) {
  const p = await requireProjectWriter(tenantSlug, projectId);
  if (!p.features.has("ACCREDITATION") || !p.features.has(feature))
    throw new AppError("Este recurso não está ligado no projeto.", "FORBIDDEN");
  return p;
}

// ── Configurações ────────────────────────────────────────────────────────────

export type AccreditationConfig = {
  labelTemplateId: string | null;
  badgeTemplateId: string | null;
  deskPrintMode: PrintMode;
  zplDarkness: number;
  faceRetentionDays: number;
  faceSelfEnrollment: boolean;
};

export const DEFAULT_ACCREDITATION: AccreditationConfig = {
  labelTemplateId: null,
  badgeTemplateId: null,
  deskPrintMode: "LABEL",
  zplDarkness: 0,
  faceRetentionDays: 7,
  faceSelfEnrollment: true,
};

export async function accreditationConfig(db: Db, projectId: string): Promise<AccreditationConfig> {
  const s = await db.accreditationSettings.findFirst({ where: { projectId } });
  return s
    ? {
        labelTemplateId: s.labelTemplateId,
        badgeTemplateId: s.badgeTemplateId,
        deskPrintMode: s.deskPrintMode,
        zplDarkness: s.zplDarkness,
        faceRetentionDays: s.faceRetentionDays,
        faceSelfEnrollment: s.faceSelfEnrollment,
      }
    : DEFAULT_ACCREDITATION;
}

// ── Modelo de etiqueta/crachá ────────────────────────────────────────────────

export type ResolvedTemplate = {
  id: string | null;
  name: string;
  version: number;
  definition: ReturnType<typeof parseDefinition>;
  builtin: boolean;
};

const BUILTIN_LABEL: ResolvedTemplate = {
  id: null,
  name: "Etiqueta 80 × 40 (padrão da plataforma)",
  version: 1,
  definition: parseDefinition(LABEL_80X40),
  builtin: true,
};

/**
 * Qual modelo imprimir: o escolhido no projeto (ou no totem) → o padrão do
 * tipo no projeto → o padrão do cliente → a etiqueta 80 × 40 da plataforma
 * (o balcão nunca fica sem etiqueta).
 */
export async function resolvePrintTemplate(
  db: Db,
  projectId: string,
  mode: PrintMode,
  preferredId?: string | null,
): Promise<ResolvedTemplate> {
  const kind = mode === "BADGE" ? "BADGE" : "LABEL";
  const base = { archivedAt: null, OR: [{ projectId }, { projectId: null }] };
  const picked = preferredId
    ? await db.documentTemplate.findFirst({ where: { ...base, id: preferredId } })
    : null;
  const t =
    picked ??
    (await db.documentTemplate.findFirst({
      where: { ...base, kind },
      orderBy: [{ projectId: { sort: "desc", nulls: "last" } }, { isDefault: "desc" }],
    }));
  if (!t) {
    if (kind === "LABEL") return BUILTIN_LABEL;
    throw new AppError("Crie um modelo de crachá em Documentos antes de imprimir.");
  }
  return {
    id: t.id,
    name: t.name,
    version: t.version,
    definition: parseDefinition(t.definition),
    builtin: false,
  };
}

// ── Geração do arquivo de impressão ──────────────────────────────────────────

export type PrintFormat = "svg" | "html" | "pdf";

export type PrintOutput =
  | { format: "svg"; pages: SvgPage[]; darkness: number }
  | { format: "html"; html: string }
  | { format: "pdf"; base64: string; fileName: string };

async function imageUrls(tenantId: string, ids: Set<string>) {
  const urls = new Map<string, string>();
  for (const id of ids) {
    const hit = await readStoredFile(id, tenantId);
    if (hit && hit.file.mimeType.startsWith("image/"))
      urls.set(id, `data:${hit.file.mimeType};base64,${Buffer.from(hit.bytes).toString("base64")}`);
  }
  return urls;
}

/**
 * Gera a etiqueta/crachá das inscrições no formato do caminho de impressão
 * (SVG para rasterizar em ZPL, HTML no tamanho exato, ou PDF) e registra a
 * emissão em DocumentRender. Não conta a impressão — isso é `recordPrint`.
 */
export async function renderPrint(opts: {
  tenantId: string;
  projectId: string;
  registrationIds: string[];
  template: ResolvedTemplate;
  format: PrintFormat;
  actor: { type: ActorType; label: string; userId?: string | null; kioskId?: string | null };
  hideSeats: boolean;
  darkness?: number;
}): Promise<PrintOutput> {
  if (!opts.registrationIds.length) throw new AppError("Escolha ao menos uma inscrição.");
  if (opts.registrationIds.length > 200)
    throw new AppError("Imprima no máximo 200 etiquetas por vez.");
  const data = await registrationData(opts.tenantId, opts.registrationIds);
  const records = opts.registrationIds.map((id) => {
    const rec = data.get(id);
    if (!rec) throw new AppError("Inscrição não encontrada neste cliente.", "NOT_FOUND");
    return opts.hideSeats && rec.registration
      ? { ...rec, registration: { ...rec.registration, table: undefined, seat: undefined } }
      : rec;
  });
  const def = opts.template.definition;
  const ids = new Set<string>();
  for (const el of def.elements)
    if (el.type === "image" && el.source.kind === "file") ids.add(el.source.fileId);
  for (const r of records)
    for (const id of [r.tenant?.logoFileId, r.project?.logoFileId, r.person?.photoFileId])
      if (id) ids.add(id);

  let out: PrintOutput;
  let pages = 0;
  if (opts.format === "pdf") {
    const r = await renderPdf(def, records, {
      loadAsset: async (fileId) => {
        const hit = await readStoredFile(fileId, opts.tenantId);
        return hit ? { bytes: hit.bytes, mimeType: hit.file.mimeType } : null;
      },
      title: opts.template.name,
      author: "Mais 360",
    });
    pages = r.pageCount;
    out = {
      format: "pdf",
      base64: Buffer.from(r.bytes).toString("base64"),
      fileName: r.fileName || "etiqueta",
    };
  } else {
    const urls = await imageUrls(opts.tenantId, ids);
    const assetUrl = (id: string) => urls.get(id) ?? null;
    if (opts.format === "svg") {
      const svgPages = renderSvgPages(def, records, { assetUrl });
      pages = svgPages.length;
      out = { format: "svg", pages: svgPages, darkness: opts.darkness ?? 0 };
    } else {
      const r = renderThermalHtml(def, records, { assetUrl, title: opts.template.name });
      pages = r.pageCount;
      out = { format: "html", html: r.html };
    }
  }

  await prisma.documentRender.create({
    data: {
      tenantId: opts.tenantId,
      projectId: opts.projectId,
      templateId: opts.template.id,
      templateVersion: opts.template.version,
      purpose: "PRINT",
      format: opts.format === "pdf" ? "PDF" : "THERMAL_HTML",
      pages,
      recordCount: records.length,
      registrationIds: opts.registrationIds,
      actorType: opts.actor.type,
      actorLabel: opts.actor.label.slice(0, 120),
      userId: opts.actor.userId ?? null,
      kioskId: opts.actor.kioskId ?? null,
      warnings: [],
    },
  });
  return out;
}

// ── Registro das impressões (antifraude) ─────────────────────────────────────

/**
 * Conta uma via: cria o BadgePrint e incrementa printCount. Com
 * `maxPrints`, a gravação é condicional (corrida entre dois toques no totem
 * não gera duas vias). Devolve null se o limite já foi atingido.
 */
export async function recordPrint(
  db: PrismaClient,
  input: {
    tenantId: string;
    projectId: string;
    registrationId: string;
    mode: PrintMode;
    channel: BadgePrintChannel;
    driver: string;
    templateId: string | null;
    printedBy: string;
    kioskId?: string | null;
    reason?: string;
    maxPrints?: number;
    now?: Date;
  },
): Promise<{ id: string; reprint: boolean; printCount: number } | null> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const where: Prisma.RegistrationWhereInput = {
      id: input.registrationId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      status: { not: "CANCELED" },
      ...(input.maxPrints !== undefined ? { printCount: { lt: input.maxPrints } } : {}),
    };
    const won = await tx.registration.updateMany({
      where,
      data: { printCount: { increment: 1 }, lastPrintAt: now },
    });
    if (won.count === 0) return null;
    const reg = await tx.registration.findFirstOrThrow({
      where: { id: input.registrationId, tenantId: input.tenantId },
      select: { printCount: true },
    });
    const reprint = reg.printCount > 1;
    const row = await tx.badgePrint.create({
      data: {
        tenantId: input.tenantId,
        projectId: input.projectId,
        registrationId: input.registrationId,
        mode: input.mode,
        channel: input.channel,
        driver: input.driver.slice(0, 20),
        templateId: input.templateId,
        printedBy: input.printedBy.slice(0, 120),
        kioskId: input.kioskId ?? null,
        reprint,
        reason: (input.reason ?? "").slice(0, 300),
        printedAt: now,
      },
    });
    return { id: row.id, reprint, printCount: reg.printCount };
  });
}

/** O aparelho avisou que não imprimiu: a via não conta (só uma vez por impressão). */
export async function markPrintFailed(
  db: PrismaClient,
  scope: { tenantId: string; projectId: string },
  printId: string,
  kioskId?: string,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const r = await tx.badgePrint.updateMany({
      where: {
        id: printId,
        tenantId: scope.tenantId,
        projectId: scope.projectId,
        failedAt: null,
        ...(kioskId ? { kioskId } : {}),
      },
      data: { failedAt: new Date() },
    });
    if (r.count === 0) return false;
    const p = await tx.badgePrint.findFirstOrThrow({
      where: { id: printId, tenantId: scope.tenantId },
      select: { registrationId: true },
    });
    await tx.registration.updateMany({
      where: { id: p.registrationId, tenantId: scope.tenantId, printCount: { gt: 0 } },
      data: { printCount: { decrement: 1 } },
    });
    return true;
  });
}

// ── Lista do balcão ──────────────────────────────────────────────────────────

const DESK_SELECT = {
  id: true,
  status: true,
  shortCode: true,
  checkedInAt: true,
  checkedInBy: true,
  printCount: true,
  lastPrintAt: true,
  displayCompany: true,
  displayJobTitle: true,
  role: true,
  person: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      badgeName: true,
      email: true,
      phone: true,
      jobTitle: true,
      organizations: {
        select: { primary: true, organization: { select: { name: true } } },
      },
    },
  },
  category: { select: { name: true, color: true } },
  invite: { select: { sentAt: true, companyQuota: { select: { companyName: true } } } },
} satisfies Prisma.RegistrationSelect;

type DeskRaw = Prisma.RegistrationGetPayload<{ select: typeof DESK_SELECT }>;

export type DeskRow = DeskSearchIndex & {
  status: InviteStatus;
  checkedInAt: string | null;
  checkedInBy: string;
  printCount: number;
  categoryColor: string;
  personId: string;
};

function toDeskRow(r: DeskRaw): DeskRow {
  const p = r.person;
  const org = p.organizations.find((o) => o.primary) ?? p.organizations[0];
  const name = `${p.firstName} ${p.lastName}`.trim();
  return {
    ...indexRow({
      id: r.id,
      name,
      badgeName: p.badgeName && p.badgeName !== name ? p.badgeName : undefined,
      email: p.email,
      phone: p.phone,
      jobTitle: r.displayJobTitle || p.jobTitle,
      company:
        r.invite?.companyQuota?.companyName || companyOf(r.displayCompany, org?.organization.name),
      shortCode: r.shortCode,
      category: r.category?.name ?? "",
    }),
    status: inviteStatus({ ...r, sentAt: r.invite?.sentAt }),
    checkedInAt: r.checkedInAt?.toISOString() ?? null,
    checkedInBy: r.checkedInBy,
    printCount: r.printCount,
    categoryColor: r.category?.color ?? "",
    personId: p.id,
  };
}

/** Linhas enxutas do projeto para a busca do balcão (filtradas em memória). */
export async function deskRows(
  db: Db,
  projectId: string,
  opts: { includeCanceled?: boolean } = {},
): Promise<DeskRow[]> {
  const rows = await db.registration.findMany({
    where: { projectId, ...(opts.includeCanceled ? {} : { status: { not: "CANCELED" } }) },
    select: DESK_SELECT,
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toDeskRow);
}

export async function deskRow(db: Db, projectId: string, id: string): Promise<DeskRow | null> {
  const r = await db.registration.findFirst({ where: { projectId, id }, select: DESK_SELECT });
  return r ? toDeskRow(r) : null;
}

/** Contadores do painel (todas as inscrições ativas, qualquer papel). */
export async function deskStats(db: Db, projectId: string) {
  const where = { projectId, status: { not: "CANCELED" as const } };
  const [total, checked, printed] = await Promise.all([
    db.registration.count({ where }),
    db.registration.count({ where: { ...where, checkedInAt: { not: null } } }),
    db.registration.count({ where: { ...where, printCount: { gt: 0 } } }),
  ]);
  return { total, checked, printed };
}
