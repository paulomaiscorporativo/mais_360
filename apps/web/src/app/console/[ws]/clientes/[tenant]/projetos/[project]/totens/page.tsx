import type { Metadata } from "next";
import { guard } from "@/server/auth";
import { requireProjectFeature } from "@/server/projects";
import { tenantPublicBase } from "@/server/public-links";
import { Kiosks, type KioskView } from "./kiosks";

export const metadata: Metadata = { title: "Totens" };

/** Janela dos indicadores do painel (últimas 24 horas). */
const lastDay = () => new Date(Date.now() - 24 * 3600_000);

export default async function KiosksPage({
  params,
}: {
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "SELF_SERVICE"));
  const since = lastDay();
  const [kiosks, attempts, prints, templates] = await Promise.all([
    p.db.kioskDevice.findMany({
      where: { projectId: p.projectId },
      orderBy: { createdAt: "asc" },
    }),
    p.db.kioskIdentificationAttempt.groupBy({
      by: ["kioskId", "outcome"],
      where: { projectId: p.projectId, createdAt: { gt: since } },
      _count: { _all: true },
    }),
    p.db.badgePrint.groupBy({
      by: ["kioskId"],
      where: { projectId: p.projectId, channel: "KIOSK", failedAt: null, printedAt: { gt: since } },
      _count: { _all: true },
    }),
    p.db.documentTemplate.findMany({
      where: {
        kind: { in: ["LABEL", "BADGE"] },
        archivedAt: null,
        OR: [{ projectId: p.projectId }, { projectId: null }],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, kind: true },
    }),
  ]);
  const count = (kioskId: string, outcomes: string[]) =>
    attempts
      .filter((a) => a.kioskId === kioskId && outcomes.includes(a.outcome))
      .reduce((n, a) => n + a._count._all, 0);

  const view: KioskView[] = kiosks.map((k) => ({
    id: k.id,
    name: k.name,
    location: k.location,
    welcomeTitle: k.welcomeTitle,
    status: k.status,
    pairedAt: k.pairedAt?.toISOString() ?? null,
    lastSeenAt: k.lastSeenAt?.toISOString() ?? null,
    methods: k.methods,
    printEnabled: k.printEnabled,
    printMode: k.printMode,
    printerDriver: k.printerDriver === "LOCAL_AGENT" ? "AUTO" : k.printerDriver,
    labelTemplateId: k.labelTemplateId,
    badgeTemplateId: k.badgeTemplateId,
    faceThreshold: k.faceThreshold,
    faceMargin: k.faceMargin,
    livenessRequired: k.livenessRequired,
    confirmBeforePrint: k.confirmBeforePrint,
    allowReprint: k.allowReprint,
    idleSeconds: k.idleSeconds,
    maxCodeFailures: k.maxCodeFailures,
    stats: {
      checkins: count(k.id, ["CONFIRMED"]),
      failures: count(k.id, ["NO_MATCH", "LOW_CONFIDENCE", "LIVENESS_FAILED"]),
      rejected: count(k.id, ["REJECTED_BY_USER"]),
      prints: prints.find((x) => x.kioskId === k.id)?._count._all ?? 0,
    },
  }));

  return (
    <Kiosks
      tenant={tenant}
      projectId={p.projectId}
      canEdit={p.canEdit}
      faceAvailable={p.features.has("FACE_RECOGNITION")}
      kioskUrl={`${await tenantPublicBase(p.tenant)}/totem`}
      timeZone={p.project.timezone ?? p.tenant.timezone}
      kiosks={view}
      labels={templates
        .filter((t) => t.kind === "LABEL")
        .map((t) => ({ value: t.id, label: t.name }))}
      badges={templates
        .filter((t) => t.kind === "BADGE")
        .map((t) => ({ value: t.id, label: t.name }))}
    />
  );
}
