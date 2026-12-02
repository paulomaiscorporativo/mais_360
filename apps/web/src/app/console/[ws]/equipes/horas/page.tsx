import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { toLocalDate } from "@mais/core";
import {
  CREW_KIND_LABEL,
  formatMinutes,
  isMonthKey,
  monthLabel,
  shiftMonth,
} from "@mais/core/teams";
import { Button, EmptyState, Stat } from "@/components/ui";
import { guard } from "@/server/auth";
import { crewBase, crewTimeZone, requireCrew } from "@/server/teams";
import { crewHoursReport } from "@/server/teams-reports";
import { Clock } from "lucide-react";

export const metadata: Metadata = { title: "Horas da equipe" };

export default async function HoursPage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<{ mes?: string }>;
}) {
  const { ws } = await params;
  const sp = await searchParams;
  const c = await guard(requireCrew(ws));
  const tz = crewTimeZone();
  const current = toLocalDate(new Date(), tz).slice(0, 7);
  const month = sp.mes && isMonthKey(sp.mes) ? sp.mes : current;
  const rows = await crewHoursReport(c.db, month, tz);
  const base = `${crewBase(ws)}/horas`;
  const total = rows.reduce((n, r) => n + r.scheduledMinutes, 0);
  const worked = rows.reduce((n, r) => n + r.workedMinutes, 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button asChild variant="ghost" size="icon-sm" aria-label="Mês anterior">
            <Link href={`${base}?mes=${shiftMonth(month, -1)}`}>
              <ChevronLeft />
            </Link>
          </Button>
          <h2 className="min-w-44 text-center text-base font-semibold first-letter:uppercase">
            {monthLabel(month)}
          </h2>
          <Button asChild variant="ghost" size="icon-sm" aria-label="Próximo mês">
            <Link href={`${base}?mes=${shiftMonth(month, 1)}`}>
              <ChevronRight />
            </Link>
          </Button>
        </div>
        {rows.length > 0 && (
          <Button asChild variant="secondary" className="ml-auto">
            <a href={`${base}/csv?mes=${month}`}>
              <Download /> Exportar CSV
            </a>
          </Button>
        )}
      </div>

      {rows.length ? (
        <>
          <div className="border-border bg-border grid grid-cols-3 gap-px overflow-hidden rounded-md border">
            <Stat className="bg-surface px-5 py-4" label="Pessoas escaladas" value={rows.length} />
            <Stat
              className="bg-surface px-5 py-4"
              label="Horas escaladas"
              value={formatMinutes(total)}
            />
            <Stat
              className="bg-surface px-5 py-4"
              label="Horas com check-in"
              value={formatMinutes(worked)}
              hint="chegada e saída registradas"
            />
          </div>
          <div className="border-border bg-surface overflow-x-auto rounded-md border shadow-sm">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">Horas por colaborador em {monthLabel(month)}</caption>
              <thead className="bg-surface-muted text-fg-subtle text-xs">
                <tr className="border-border border-b">
                  <th scope="col" className="h-9 px-5 font-medium">
                    Pessoa
                  </th>
                  <th scope="col" className="px-4 font-medium">
                    Projetos
                  </th>
                  <th scope="col" className="px-4 text-right font-medium">
                    Turnos
                  </th>
                  <th scope="col" className="px-4 text-right font-medium">
                    Escaladas
                  </th>
                  <th scope="col" className="px-5 text-right font-medium">
                    Com check-in
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.crewMemberId} className="border-border border-b last:border-b-0">
                    <td className="h-12 px-5">
                      <Link
                        href={`${crewBase(ws)}/${r.crewMemberId}`}
                        className="font-medium hover:underline"
                      >
                        {r.name}
                      </Link>
                      <span className="text-fg-subtle block text-xs">
                        {CREW_KIND_LABEL[r.kind]}
                      </span>
                    </td>
                    <td className="text-fg-muted px-4">{r.projects.join(", ")}</td>
                    <td className="tabular px-4 text-right">{r.shifts}</td>
                    <td className="tabular px-4 text-right font-medium">
                      {formatMinutes(r.scheduledMinutes)}
                    </td>
                    <td className="tabular text-fg-muted px-5 text-right">
                      {r.checkedShifts ? formatMinutes(r.workedMinutes) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <EmptyState
          icon={<Clock />}
          title={`Sem turnos em ${monthLabel(month)}`}
          description="As horas aparecem aqui conforme a equipe é escalada nos projetos. Com o check-in da equipe, você também vê as horas realizadas."
        />
      )}
    </div>
  );
}
