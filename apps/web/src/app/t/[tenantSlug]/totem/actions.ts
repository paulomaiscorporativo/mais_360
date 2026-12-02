"use server";

import { z } from "zod";
import { parseScan } from "@mais/core";
import {
  attemptVerdict,
  clampMargin,
  clampThreshold,
  faceConfidence,
  kioskDisplayName,
  kioskPrintDecision,
  KIOSK_ATTEMPT_WINDOW_MS,
  KIOSK_FACE_FAILURES_DEFAULT,
} from "@mais/core/accreditation";
import { retryAfterMinutes } from "@mais/core/ops";
import { defineAction } from "@/server/action";
import { markPrintFailed, renderPrint, resolvePrintTemplate } from "@/server/accreditation";
import { audit } from "@/server/audit";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { faceKey, identifyFace } from "@/server/face";
import {
  issueTicket,
  kioskConfigVersion,
  logAttempt,
  pairKiosk,
  readTicket,
  recentFailures,
  requireKiosk,
  type KioskContext,
} from "@/server/kiosk";
import { KIOSK_MAX_PRINTS, kioskConfirm } from "@/server/kiosk-core";

/**
 * TOTEM — actions públicas, protegidas pela sessão do aparelho pareado.
 * Identificar devolve só nome e empresa (LGPD: o mínimo) e um bilhete
 * assinado; só com ele a confirmação faz o check-in e imprime.
 */

const slug = z.string().max(80);

export const pairKioskAction = defineAction(
  z.object({ tenantSlug: slug, code: z.string().max(20) }),
  async (i) => {
    const { kiosk, tenant } = await pairKiosk(i.tenantSlug, i.code);
    await audit({
      action: "kiosk.pair",
      actorType: "KIOSK",
      actorLabel: kiosk.name,
      tenantId: tenant.id,
      projectId: kiosk.projectId,
      entityType: "KioskDevice",
      entityId: kiosk.id,
    });
    return { name: kiosk.name };
  },
);

type Identified = {
  ticket: string;
  name: string;
  company: string;
  alreadyCheckedIn: boolean;
  /** O que acontece com a etiqueta ao confirmar. */
  print: "WILL_PRINT" | "REPRINT_OFFER" | "ALREADY_PRINTED" | "OFF";
  confidence: number | null;
};

async function identified(
  ctx: KioskContext,
  registrationId: string,
  method: "FACE" | "QR" | "LOGIN",
  confidence: number | null,
): Promise<Identified> {
  const r = await ctx.db.registration.findFirst({
    where: { id: registrationId, projectId: ctx.scope.projectId },
    select: {
      displayCompany: true,
      checkedInAt: true,
      printCount: true,
      person: {
        select: {
          firstName: true,
          lastName: true,
          badgeName: true,
          organizations: { select: { primary: true, organization: { select: { name: true } } } },
        },
      },
      invite: { select: { companyQuota: { select: { companyName: true } } } },
    },
  });
  if (!r) throw new AppError("Não encontramos sua inscrição. Procure a recepção.");
  const org = r.person.organizations.find((o) => o.primary) ?? r.person.organizations[0];
  const decision = kioskPrintDecision({
    printEnabled: ctx.kiosk.printEnabled,
    printCount: r.printCount,
    allowReprint: ctx.kiosk.allowReprint,
    reprintConfirmed: false,
    maxKioskPrints: KIOSK_MAX_PRINTS,
  });
  return {
    ticket: issueTicket(ctx.kiosk.id, registrationId, method),
    name: kioskDisplayName(r.person.firstName, r.person.lastName, r.person.badgeName),
    company:
      r.invite?.companyQuota?.companyName || r.displayCompany || org?.organization.name || "",
    alreadyCheckedIn: !!r.checkedInAt,
    print: decision.print
      ? "WILL_PRINT"
      : decision.reason === "REPRINT_NEEDS_CONFIRMATION"
        ? "REPRINT_OFFER"
        : decision.reason === "ALREADY_PRINTED"
          ? "ALREADY_PRINTED"
          : "OFF",
    confidence,
  };
}

async function guardAttempts(ctx: KioskContext, kind: "CODE" | "FACE") {
  const now = new Date();
  const failures = await recentFailures(
    ctx,
    kind,
    new Date(now.getTime() - KIOSK_ATTEMPT_WINDOW_MS),
  );
  const v = attemptVerdict({
    failures,
    limit: kind === "FACE" ? KIOSK_FACE_FAILURES_DEFAULT : ctx.kiosk.maxCodeFailures,
    now,
  });
  if (!v.allowed)
    throw new AppError(
      `Muitas tentativas sem sucesso. Procure a recepção ou tente de novo em ${retryAfterMinutes(v.retryAfterMs)} min.`,
    );
}

/** QR do crachá digital ou código de 6 dígitos. */
export const kioskIdentify = defineAction(
  z.object({ tenantSlug: slug, method: z.enum(["QR", "LOGIN"]), value: z.string().max(400) }),
  async (i): Promise<Identified | { error: string }> => {
    const ctx = await requireKiosk(i.tenantSlug);
    if (!ctx.kiosk.methods.includes(i.method))
      throw new AppError("Esta forma de identificação está desligada neste totem.");
    await guardAttempts(ctx, "CODE");
    const target = parseScan(i.value);
    const valid = target && (i.method === "LOGIN" ? target.kind === "code" : true);
    const reg = valid
      ? await ctx.db.registration.findFirst({
          where: {
            projectId: ctx.scope.projectId,
            ...(target.kind === "token" ? { token: target.token } : { shortCode: target.code }),
          },
          select: { id: true, status: true },
        })
      : null;
    if (!reg) {
      await logAttempt(ctx, { method: i.method, outcome: "NO_MATCH" });
      return {
        error:
          i.method === "LOGIN"
            ? "Código não encontrado neste evento. Confira os 6 dígitos do seu crachá digital."
            : "Não reconhecemos este QR neste evento. Use o crachá digital enviado pela organização.",
      };
    }
    if (reg.status === "CANCELED") {
      await logAttempt(ctx, { method: i.method, outcome: "NOT_ALLOWED", registrationId: reg.id });
      return { error: "Esta inscrição está cancelada. Por favor, procure a recepção." };
    }
    await logAttempt(ctx, { method: i.method, outcome: "MATCHED", registrationId: reg.id });
    return identified(ctx, reg.id, i.method, null);
  },
);

/** Reconhecimento facial: 1 a 5 leituras (assinaturas), comparação 1:N no servidor. */
export const kioskIdentifyFace = defineAction(
  z.object({
    tenantSlug: slug,
    descriptors: z.array(z.array(z.number()).length(128)).min(1).max(5),
    liveness: z.boolean(),
    durationMs: z.number().int().min(0).max(600_000),
  }),
  async (i): Promise<Identified | { error: string; reason: string }> => {
    const ctx = await requireKiosk(i.tenantSlug);
    if (!ctx.faceOn) throw new AppError("Reconhecimento facial desligado neste totem.");
    await guardAttempts(ctx, "FACE");
    if (ctx.kiosk.livenessRequired && !i.liveness) {
      await logAttempt(ctx, {
        method: "FACE",
        outcome: "LIVENESS_FAILED",
        durationMs: i.durationMs,
      });
      return {
        error: "Não conseguimos confirmar a leitura. Pisque devagar olhando para a câmera.",
        reason: "LIVENESS",
      };
    }
    const m = await identifyFace(prisma, ctx.scope, {
      descriptors: i.descriptors,
      threshold: clampThreshold(ctx.kiosk.faceThreshold),
      margin: clampMargin(ctx.kiosk.faceMargin),
      key: faceKey(),
    });
    if (!m.ok) {
      await logAttempt(ctx, {
        method: "FACE",
        outcome:
          m.reason === "AMBIGUOUS"
            ? "LOW_CONFIDENCE"
            : m.reason === "INVALID"
              ? "ERROR"
              : "NO_MATCH",
        score: m.distance,
        durationMs: i.durationMs,
        errorCode: m.reason,
      });
      return {
        error:
          m.reason === "NO_ENROLLMENTS" || m.reason === "NO_MATCH"
            ? "Não reconhecemos seu rosto. Use o QR do crachá digital ou o seu código."
            : "Não tivemos certeza. Para sua segurança, use o QR do crachá digital ou o código.",
        reason: m.reason,
      };
    }
    await logAttempt(ctx, {
      method: "FACE",
      outcome: "MATCHED",
      registrationId: m.id,
      score: m.distance,
      durationMs: i.durationMs,
    });
    return identified(ctx, m.id, "FACE", faceConfidence(m.distance));
  },
);

/** "Não sou eu": registra e volta ao início (nada é gravado na inscrição). */
export const kioskReject = defineAction(
  z.object({ tenantSlug: slug, ticket: z.string().max(300) }),
  async (i) => {
    const ctx = await requireKiosk(i.tenantSlug);
    const t = readTicket(i.ticket, ctx.kiosk.id);
    if (t)
      await logAttempt(ctx, {
        method: t.method,
        outcome: "REJECTED_BY_USER",
        registrationId: t.registrationId,
      });
    return null;
  },
);

const FORMAT = { WEBUSB_ZPL: "svg", BROWSER: "html", PDF: "pdf" } as const;

/** "Sou eu": check-in + etiqueta (com o antifraude de reimpressão). */
export const kioskConfirmAction = defineAction(
  z.object({
    tenantSlug: slug,
    ticket: z.string().max(300),
    reprint: z.boolean().default(false),
    driver: z.enum(["WEBUSB_ZPL", "BROWSER", "PDF"]),
  }),
  async (i) => {
    const ctx = await requireKiosk(i.tenantSlug);
    const t = readTicket(i.ticket, ctx.kiosk.id);
    if (!t) throw new AppError("O tempo para confirmar acabou. Faça a leitura de novo.");
    const settings = ctx.project.accreditation;
    const mode = ctx.kiosk.printMode;
    const template = ctx.kiosk.printEnabled
      ? await resolvePrintTemplate(
          ctx.db,
          ctx.scope.projectId,
          mode,
          mode === "BADGE"
            ? (ctx.kiosk.badgeTemplateId ?? settings?.badgeTemplateId)
            : (ctx.kiosk.labelTemplateId ?? settings?.labelTemplateId),
        )
      : null;
    const r = await kioskConfirm(prisma, ctx.scope, ctx.kiosk, {
      registrationId: t.registrationId,
      method: t.method,
      wantsPrint: true,
      reprintConfirmed: i.reprint,
      driver: i.driver,
      templateId: template?.id ?? null,
    });
    if (!r.checkin.ok) {
      await logAttempt(ctx, {
        method: t.method,
        outcome: "NOT_ALLOWED",
        registrationId: t.registrationId,
      });
      throw new AppError("Não foi possível fazer o check-in. Por favor, procure a recepção.");
    }
    await logAttempt(ctx, {
      method: t.method,
      outcome: r.checkin.already ? "ALREADY_CHECKED_IN" : "CONFIRMED",
      registrationId: t.registrationId,
    });
    if (!r.checkin.already)
      await audit({
        action: "registration.checkin",
        actorType: "KIOSK",
        actorLabel: ctx.kiosk.name,
        tenantId: ctx.scope.tenantId,
        projectId: ctx.scope.projectId,
        entityType: "Registration",
        entityId: t.registrationId,
        data: { channel: "kiosk", kioskId: ctx.kiosk.id, method: t.method },
      });

    let output = null;
    if (r.print && template) {
      try {
        output = await renderPrint({
          tenantId: ctx.scope.tenantId,
          projectId: ctx.scope.projectId,
          registrationIds: [t.registrationId],
          template,
          format: FORMAT[i.driver],
          actor: { type: "KIOSK", label: ctx.kiosk.name, kioskId: ctx.kiosk.id },
          hideSeats: !ctx.features.has("TABLES"),
          darkness: settings?.zplDarkness ?? 0,
        });
      } catch (e) {
        await markPrintFailed(prisma, ctx.scope, r.print.id, ctx.kiosk.id);
        throw e;
      }
      await audit({
        action: r.print.reprint ? "badge.reprint" : "badge.print",
        actorType: "KIOSK",
        actorLabel: ctx.kiosk.name,
        tenantId: ctx.scope.tenantId,
        projectId: ctx.scope.projectId,
        entityType: "Registration",
        entityId: t.registrationId,
        data: { printId: r.print.id, driver: i.driver, kioskId: ctx.kiosk.id },
      });
    }
    return {
      already: r.checkin.already,
      firstName: r.checkin.guest.name.split(" ")[0] ?? "",
      printId: r.print?.id ?? null,
      output,
      printNote:
        !r.decision.print && r.decision.reason === "ALREADY_PRINTED"
          ? "Sua etiqueta já foi impressa. Se precisar de outra, procure a recepção."
          : null,
      mode,
    };
  },
);

/** O aparelho avisou que não imprimiu: a via não conta e dá para tentar de novo. */
export const kioskPrintFailed = defineAction(
  z.object({ tenantSlug: slug, printId: z.string().max(40) }),
  async (i) => {
    const ctx = await requireKiosk(i.tenantSlug);
    const ok = await markPrintFailed(prisma, ctx.scope, i.printId, ctx.kiosk.id);
    if (ok)
      await audit({
        action: "badge.print.failed",
        actorType: "KIOSK",
        actorLabel: ctx.kiosk.name,
        tenantId: ctx.scope.tenantId,
        projectId: ctx.scope.projectId,
        entityType: "BadgePrint",
        entityId: i.printId,
      });
    return ok;
  },
);

/** Sinal de vida do totem (painel de totens mostra "visto há N min"). */
export const kioskHeartbeat = defineAction(
  z.object({ tenantSlug: slug, appVersion: z.string().max(40) }),
  async (i) => {
    const ctx = await requireKiosk(i.tenantSlug);
    await ctx.db.kioskDevice.updateMany({
      where: { id: ctx.kiosk.id },
      data: { lastSeenAt: new Date(), appVersion: i.appVersion },
    });
    return { status: ctx.kiosk.status, version: kioskConfigVersion(ctx.kiosk) };
  },
);
