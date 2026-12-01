import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { faceRetentionUntil } from "@mais/core/accreditation";
import { accreditationConfig } from "@/server/accreditation";
import { guard } from "@/server/auth";
import { faceStats } from "@/server/face";
import { prisma } from "@/server/db";
import { requireProjectFeature } from "@/server/projects";
import { FaceSettings } from "./face-settings";

export const metadata: Metadata = { title: "Biometria" };

export default async function BiometricsPage({
  params,
}: {
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "ACCREDITATION"));
  if (!p.features.has("FACE_RECOGNITION")) notFound();
  const scope = { tenantId: p.tenantId, projectId: p.projectId };
  const [cfg, stats, bySource] = await Promise.all([
    accreditationConfig(p.db, p.projectId),
    faceStats(prisma, scope),
    p.db.faceEnrollment.groupBy({
      by: ["source"],
      where: { projectId: p.projectId, expiresAt: { gt: new Date() } },
      _count: { _all: true },
    }),
  ]);
  const purgeAt = faceRetentionUntil({
    startsAt: p.project.startsAt,
    endsAt: p.project.endsAt,
    retentionDays: cfg.faceRetentionDays,
    enrolledAt: new Date(),
  });
  return (
    <FaceSettings
      tenant={tenant}
      projectId={p.projectId}
      canEdit={p.canEdit}
      canPurge={p.role === "ADMIN" || p.role === "MANAGER"}
      config={cfg}
      stats={stats}
      sources={Object.fromEntries(bySource.map((s) => [s.source || "outro", s._count._all]))}
      purgeAt={p.project.endsAt || p.project.startsAt ? purgeAt.toISOString() : null}
      timeZone={p.project.timezone ?? p.tenant.timezone}
    />
  );
}
