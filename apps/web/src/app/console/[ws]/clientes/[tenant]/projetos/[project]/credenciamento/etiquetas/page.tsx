import type { Metadata } from "next";
import { encodeSortSpec, presetSpec } from "@mais/core/sorting";
import { renderSvgPages } from "@mais/documents";
import { accreditationConfig, resolvePrintTemplate } from "@/server/accreditation";
import { guard } from "@/server/auth";
import { sampleData } from "@/server/documents";
import { projectBase, requireProjectFeature } from "@/server/projects";
import { LabelSettings } from "./label-settings";

export const metadata: Metadata = { title: "Etiquetas do credenciamento" };

export default async function LabelsPage({
  params,
}: {
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "ACCREDITATION"));
  const cfg = await accreditationConfig(p.db, p.projectId);
  const [templates, label, active] = await Promise.all([
    p.db.documentTemplate.findMany({
      where: {
        kind: { in: ["LABEL", "BADGE"] },
        archivedAt: null,
        OR: [{ projectId: p.projectId }, { projectId: null }],
      },
      orderBy: [{ projectId: { sort: "desc", nulls: "last" } }, { name: "asc" }],
      select: { id: true, name: true, kind: true, projectId: true, definition: true },
    }),
    resolvePrintTemplate(p.db, p.projectId, "LABEL", cfg.labelTemplateId),
    p.db.registration.count({ where: { projectId: p.projectId, status: { not: "CANCELED" } } }),
  ]);
  const sample = sampleData("LABEL", {
    name: p.tenant.name,
    timezone: p.project.timezone ?? p.tenant.timezone,
    branding: null,
  });
  const preview = renderSvgPages(label.definition, [
    { ...sample, project: { ...sample.project, name: p.project.name } },
  ])[0]!;
  const base = projectBase(ws, tenant, project);
  const order = encodeURIComponent(encodeSortSpec(presetSpec("company_name")));
  const size = (d: unknown) => {
    const page = (d as { page?: { width?: number; height?: number } }).page;
    return page?.width && page.height ? ` · ${page.width} × ${page.height} mm` : "";
  };
  return (
    <LabelSettings
      tenant={tenant}
      projectId={p.projectId}
      canEdit={p.canEdit}
      documents={p.modules.has("DOCUMENTS")}
      config={cfg}
      current={{
        id: label.id,
        name: label.name,
        builtin: label.builtin,
        width: label.definition.page.width,
        height: label.definition.page.height,
      }}
      preview={preview}
      activeCount={active}
      labels={templates
        .filter((t) => t.kind === "LABEL")
        .map((t) => ({
          value: t.id,
          label: `${t.name}${size(t.definition)}${t.projectId ? "" : " (do cliente)"}`,
        }))}
      badges={templates
        .filter((t) => t.kind === "BADGE")
        .map((t) => ({ value: t.id, label: `${t.name}${t.projectId ? "" : " (do cliente)"}` }))}
      editorBase={`/console/${ws}/clientes/${tenant}/documentos`}
      batchHref={
        label.id && p.modules.has("DOCUMENTS")
          ? `${base}/inscricoes/documentos/gerar?modelo=${label.id}&ordem=${order}`
          : null
      }
    />
  );
}
