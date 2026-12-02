import { audit } from "@/server/audit";
import { accreditationWorkbook, xlsxResponse } from "@/server/accreditation-export";
import { apiError } from "@/server/documents";
import { requireProjectFeature } from "@/server/projects";

/** Lista de credenciamento em Excel. Dados pessoais: fica registrado na auditoria. */
export async function GET(
  _req: Request,
  ctx: RouteContext<"/console/[ws]/clientes/[tenant]/projetos/[project]/credenciamento/exportar">,
) {
  try {
    const { ws, tenant, project } = await ctx.params;
    const p = await requireProjectFeature(ws, tenant, project, "ACCREDITATION");
    const buf = await accreditationWorkbook(
      p.db,
      p.projectId,
      p.project.timezone ?? p.tenant.timezone,
    );
    await audit({
      action: "accreditation.export",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Project",
      entityId: p.projectId,
    });
    return xlsxResponse(buf, `credenciamento-${p.project.slug}.xlsx`);
  } catch (err) {
    return apiError(err);
  }
}
