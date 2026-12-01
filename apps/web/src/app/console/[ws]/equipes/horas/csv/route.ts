import { toLocalDate } from "@mais/core";
import { encodeCsv, toCsv } from "@mais/core/csv";
import { CREW_KIND_LABEL, isMonthKey } from "@mais/core/teams";
import { audit } from "@/server/audit";
import { AppError } from "@/server/errors";
import { crewTimeZone, requireCrew } from "@/server/teams";
import { crewHoursReport } from "@/server/teams-reports";

/** Horas por colaborador no mês, em CSV (separador ";", abre direto no Excel). */
export async function GET(req: Request, { params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  try {
    const c = await requireCrew(ws);
    const tz = crewTimeZone();
    const mes = new URL(req.url).searchParams.get("mes") ?? "";
    const month = isMonthKey(mes) ? mes : toLocalDate(new Date(), tz).slice(0, 7);
    const rows = await crewHoursReport(c.db, month, tz);
    const hours = (min: number) => (min / 60).toFixed(2).replace(".", ",");
    const text = toCsv(
      [
        "Pessoa",
        "Vínculo",
        "Projetos",
        "Turnos",
        "Horas escaladas",
        "Turnos com check-in",
        "Horas realizadas",
      ],
      rows.map((r) => [
        r.name,
        CREW_KIND_LABEL[r.kind],
        r.projects.join(", "),
        r.shifts,
        hours(r.scheduledMinutes),
        r.checkedShifts,
        hours(r.workedMinutes),
      ]),
    );
    await audit({
      action: "crew.hours.export",
      userId: c.userId,
      entityType: "Workspace",
      entityId: c.workspaceId,
      data: { month, rows: rows.length },
    });
    return new Response(Buffer.from(encodeCsv(text, "utf-8")), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="horas-equipe-${month}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof AppError) return new Response("Não encontrado.", { status: 404 });
    throw err;
  }
}
