import "server-only";
import * as XLSX from "xlsx";
import { groupByCompany } from "@mais/core/accreditation";
import { INVITE_STATUS_UI } from "@/components/events/labels";
import { deskRows } from "./accreditation";
import type { TenantDb } from "./tenant-db";

/**
 * Lista de credenciamento em Excel (balcão e link da recepção): agrupada por
 * empresa em ordem alfabética, com a situação do convite e o check-in.
 */
export async function accreditationWorkbook(
  db: TenantDb,
  projectId: string,
  timeZone: string,
): Promise<Buffer> {
  const rows = await deskRows(db, projectId, { includeCanceled: true });
  const when = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat("pt-BR", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          timeZone,
        }).format(new Date(iso))
      : "";
  const sheet: (string | number)[][] = [
    [
      "Empresa",
      "Nome",
      "Cargo",
      "Categoria",
      "E-mail",
      "Telefone",
      "Código",
      "Situação",
      "Check-in",
      "Credenciado por",
      "Etiquetas impressas",
    ],
  ];
  for (const g of groupByCompany(rows))
    for (const r of g.rows)
      sheet.push([
        g.company,
        r.name,
        r.jobTitle,
        r.category ?? "",
        r.email,
        r.phone,
        r.shortCode,
        INVITE_STATUS_UI[r.status].label,
        when(r.checkedInAt),
        r.checkedInBy,
        r.printCount,
      ]);
  const ws = XLSX.utils.aoa_to_sheet(sheet);
  ws["!cols"] = [28, 32, 24, 16, 30, 18, 10, 14, 14, 22, 10].map((wch) => ({ wch }));
  ws["!autofilter"] = { ref: `A1:K${sheet.length}` };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Credenciamento");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export function xlsxResponse(buf: Buffer, fileName: string) {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName.replace(/[^\w.-]+/g, "-")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
