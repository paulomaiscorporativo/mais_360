import { audit } from "@/server/audit";
import { accreditationWorkbook, xlsxResponse } from "@/server/accreditation-export";
import { resolveStaffLink, touchStaffLink } from "@/server/staff-links";

/** Excel da lista pelo link da recepção (se o link permitir). */
export async function GET(
  _req: Request,
  ctx: RouteContext<"/t/[tenantSlug]/recepcao/[token]/exportar">,
) {
  const { tenantSlug, token } = await ctx.params;
  const l = await resolveStaffLink(tenantSlug, token);
  if (!l || !l.link.allowExport) return new Response("Link inválido ou vencido.", { status: 404 });
  const buf = await accreditationWorkbook(
    l.db,
    l.scope.projectId,
    l.project.timezone ?? l.tenant.timezone,
  );
  await touchStaffLink(l.db, l.link.id);
  await audit({
    action: "accreditation.export",
    actorType: "SYSTEM",
    actorLabel: `Link da recepção: ${l.link.label}`,
    tenantId: l.scope.tenantId,
    projectId: l.scope.projectId,
    entityType: "StaffAccessLink",
    entityId: l.link.id,
  });
  return xlsxResponse(buf, `credenciamento-${l.project.slug}.xlsx`);
}
