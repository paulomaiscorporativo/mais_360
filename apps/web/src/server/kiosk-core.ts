import { kioskPrintDecision, type KioskPrintDecision } from "@mais/core/accreditation";
import type { PrintMode, PrismaClient } from "@mais/db";
import { checkInRegistrationById, type CheckinResult } from "./checkin-core";

/**
 * TOTEM — núcleo com banco do passo "Sou eu" (sem Next; testado em
 * kiosk.itest.ts): check-in (o MESMO de convites e do balcão) e a decisão
 * antifraude da etiqueta, com a via contada de forma atômica.
 */

export type KioskForConfirm = {
  id: string;
  name: string;
  printEnabled: boolean;
  printMode: PrintMode;
  allowReprint: boolean;
};

export type KioskConfirmResult = {
  checkin: CheckinResult;
  decision: KioskPrintDecision;
  /** Via contada (BadgePrint) quando há impressão; null se não imprime. */
  print: { id: string; reprint: boolean } | null;
};

/** Máximo de vias pelo totem (a 1ª + uma segunda via confirmada, se permitido). */
export const KIOSK_MAX_PRINTS = 2;

export async function kioskConfirm(
  db: PrismaClient,
  scope: { tenantId: string; projectId: string },
  kiosk: KioskForConfirm,
  input: {
    registrationId: string;
    method: "FACE" | "QR" | "LOGIN";
    wantsPrint: boolean;
    reprintConfirmed: boolean;
    driver: string;
    templateId: string | null;
    now?: Date;
  },
): Promise<KioskConfirmResult> {
  const now = input.now ?? new Date();
  const operator = `Totem: ${kiosk.name}${input.method === "FACE" ? " (facial)" : ""}`;
  const checkin = await checkInRegistrationById(db, scope, input.registrationId, operator, now);
  if (!checkin.ok) return { checkin, decision: { print: false, reason: "PRINT_OFF" }, print: null };

  const reg = await db.registration.findFirst({
    where: { id: input.registrationId, tenantId: scope.tenantId, projectId: scope.projectId },
    select: { printCount: true },
  });
  const decision = kioskPrintDecision({
    printEnabled: kiosk.printEnabled && input.wantsPrint,
    printCount: reg?.printCount ?? 0,
    allowReprint: kiosk.allowReprint,
    reprintConfirmed: input.reprintConfirmed,
    maxKioskPrints: KIOSK_MAX_PRINTS,
  });
  if (!decision.print) return { checkin, decision, print: null };

  // Gravação condicional: dois toques simultâneos não geram duas vias
  const limit = decision.reprint ? KIOSK_MAX_PRINTS : 1;
  const print = await db.$transaction(async (tx) => {
    const won = await tx.registration.updateMany({
      where: {
        id: input.registrationId,
        tenantId: scope.tenantId,
        projectId: scope.projectId,
        status: { not: "CANCELED" },
        printCount: { lt: limit },
      },
      data: { printCount: { increment: 1 }, lastPrintAt: now },
    });
    if (won.count === 0) return null;
    const row = await tx.badgePrint.create({
      data: {
        tenantId: scope.tenantId,
        projectId: scope.projectId,
        registrationId: input.registrationId,
        mode: kiosk.printMode,
        channel: "KIOSK",
        driver: input.driver.slice(0, 20),
        templateId: input.templateId,
        printedBy: operator.slice(0, 120),
        kioskId: kiosk.id,
        reprint: decision.reprint,
        printedAt: now,
      },
    });
    return { id: row.id, reprint: decision.reprint };
  });
  if (!print)
    return { checkin, decision: { print: false, reason: "ALREADY_PRINTED" }, print: null };
  return { checkin, decision, print };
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
