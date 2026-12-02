import type { Metadata } from "next";
import { guard } from "@/server/auth";
import { deskStats } from "@/server/accreditation";
import { requireProjectFeature } from "@/server/projects";
import { Desk } from "./desk";

export const metadata: Metadata = { title: "Credenciamento" };

export default async function DeskPage({
  params,
}: {
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "ACCREDITATION"));
  const stats = await deskStats(p.db, p.projectId);
  return (
    <Desk
      tenant={tenant}
      projectId={p.projectId}
      timeZone={p.project.timezone ?? p.tenant.timezone}
      initialStats={stats}
      canEdit={p.canEdit}
      communication={p.modules.has("COMMUNICATION")}
      face={p.features.has("FACE_RECOGNITION")}
    />
  );
}
