import type { Metadata } from "next";
import { staffLinkState } from "@mais/core/accreditation";
import { guard } from "@/server/auth";
import { projectBase, requireProjectFeature } from "@/server/projects";
import { StaffLinks } from "./staff-links";

export const metadata: Metadata = { title: "Lista da recepção" };

export default async function ReceptionPage({
  params,
}: {
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "ACCREDITATION"));
  const links = await p.db.staffAccessLink.findMany({
    where: { projectId: p.projectId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const now = new Date();
  return (
    <StaffLinks
      tenant={tenant}
      projectId={p.projectId}
      canEdit={p.canEdit}
      timeZone={p.project.timezone ?? p.tenant.timezone}
      exportHref={`${projectBase(ws, tenant, project)}/credenciamento/exportar`}
      links={links.map((l) => ({
        id: l.id,
        label: l.label,
        state: staffLinkState(l, now),
        allowCheckIn: l.allowCheckIn,
        allowExport: l.allowExport,
        expiresAt: l.expiresAt.toISOString(),
        lastUsedAt: l.lastUsedAt?.toISOString() ?? null,
        useCount: l.useCount,
        createdBy: l.createdBy,
      }))}
    />
  );
}
