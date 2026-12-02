import * as XLSX from "xlsx";
import { formatInZone, formatPhoneBR } from "@mais/core";
import { encodeCsv, toCsv } from "@mais/core/csv";
import {
  ASSIGNMENT_STATUS_LABEL,
  durationMinutes,
  formatMinutes,
  localTime,
} from "@mais/core/teams";
import { audit } from "@/server/audit";
import { AppError } from "@/server/errors";
import { printListHtml } from "@/server/print-list";
import { requireProjectFeature } from "@/server/projects";
import { crewAuthorityFor } from "@/server/teams";

/**
 * Escala do projeto: uma linha por turno.
 *   ?formato=csv  (sempre disponível)
 *   ?formato=xlsx | pdf  (só com o módulo Vouchers e documentos ativo no cliente)
 * Contatos só saem para quem gerencia a equipe; tudo fica na auditoria.
 */
export async function GET(
  req: Request,
  ctx: RouteContext<"/console/[ws]/clientes/[tenant]/projetos/[project]/escala/exportar">,
) {
  const { ws, tenant, project } = await ctx.params;
  const formato = new URL(req.url).searchParams.get("formato") ?? "csv";
  try {
    const p = await requireProjectFeature(ws, tenant, project, "STAFFING");
    if ((formato === "xlsx" || formato === "pdf") && !p.modules.has("DOCUMENTS"))
      return new Response(
        "Excel e PDF precisam do módulo Vouchers e documentos. Use ?formato=csv.",
        {
          status: 404,
        },
      );
    const tz = p.project.timezone ?? p.tenant.timezone;
    const contacts = !!(await crewAuthorityFor(p.workspace, p.viewer));
    const assignments = await p.db.staffAssignment.findMany({
      where: { projectId: p.projectId, status: { not: "CANCELED" } },
      include: {
        crewMember: true,
        shifts: { where: { canceledAt: null }, orderBy: { startsAt: "asc" } },
      },
    });
    type Row = { cells: string[]; at: number };
    const header = [
      "Data",
      "Início",
      "Fim",
      "Duração",
      "Pessoa",
      "Função",
      "Situação",
      "Local",
      "Ponto de encontro",
      ...(contacts ? ["Celular", "E-mail"] : []),
      "Chegada",
      "Saída",
    ];
    const rows: Row[] = [];
    for (const a of assignments)
      for (const s of a.shifts.length ? a.shifts : [null])
        rows.push({
          cells: [
            s ? formatInZone(s.startsAt, tz, "date") : "",
            s ? localTime(s.startsAt, tz) : "",
            s ? localTime(s.endsAt, tz) : "",
            s ? formatMinutes(durationMinutes(s)) : "",
            a.crewMember.name,
            a.role,
            ASSIGNMENT_STATUS_LABEL[a.status],
            s?.location ?? "",
            s?.meetingPoint ?? "",
            ...(contacts
              ? [a.crewMember.phone ? formatPhoneBR(a.crewMember.phone) : "", a.crewMember.email]
              : []),
            s?.checkInAt ? localTime(s.checkInAt, tz) : "",
            s?.checkOutAt ? localTime(s.checkOutAt, tz) : "",
          ],
          at: s ? s.startsAt.getTime() : Number.MAX_SAFE_INTEGER,
        });
    rows.sort((x, y) => x.at - y.at);

    await audit({
      action: "staffing.export",
      userId: p.viewer.user.id,
      tenantId: p.tenantId,
      projectId: p.projectId,
      entityType: "Project",
      entityId: p.projectId,
      data: { formato, rows: rows.length, contacts },
    });
    const file = `escala-${p.project.slug}`;

    if (formato === "xlsx") {
      const sheet = XLSX.utils.aoa_to_sheet([header, ...rows.map((r) => r.cells)]);
      sheet["!cols"] = header.map((h) => ({ wch: Math.max(10, h.length + 4) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheet, "Escala");
      const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
      return new Response(new Uint8Array(buf), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${file}.xlsx"`,
          "Cache-Control": "private, no-store",
        },
      });
    }
    if (formato === "pdf") {
      const html = printListHtml<Row>({
        title: `Escala — ${p.project.name}`,
        subtitle: `${p.tenant.name} · horários em ${tz}`,
        groups: [{ key: "all", label: "", rows }],
        columns: header.map((h, i) => ({ header: h, cell: (r: Row) => r.cells[i] ?? "" })),
        pageBreakPerGroup: false,
        emptyMessage: "Ninguém na escala ainda.",
        landscape: true,
      });
      return new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "private, no-store",
        },
      });
    }
    return new Response(
      Buffer.from(
        encodeCsv(
          toCsv(
            header,
            rows.map((r) => r.cells),
          ),
          "utf-8",
        ),
      ),
      {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${file}.csv"`,
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch (err) {
    if (err instanceof AppError) return new Response("Não encontrado.", { status: 404 });
    throw err;
  }
}
