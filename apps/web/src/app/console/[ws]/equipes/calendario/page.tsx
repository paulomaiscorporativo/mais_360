import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toLocalDate } from "@mais/core";
import {
  ABSENCE_KIND_LABEL,
  addDaysToDateKey,
  dateKeyOf,
  dateKeysBetween,
  isMonthKey,
  localDateSpan,
  localTime,
  monthGrid,
  monthLabel,
  shiftMonth,
} from "@mais/core/teams";
import { Button } from "@/components/ui";
import { guard } from "@/server/auth";
import { crewBase, crewTimeZone, requireCrew } from "@/server/teams";
import { cn } from "@/lib/cn";
import { PersonFilter } from "./person-filter";

export const metadata: Metadata = { title: "Calendário da equipe" };

type Item = {
  key: string;
  kind: "shift" | "absence";
  title: string;
  detail: string;
  tone: "brand" | "warning" | "muted";
  href?: string;
};

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export default async function CrewCalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<{ mes?: string; pessoa?: string }>;
}) {
  const { ws } = await params;
  const sp = await searchParams;
  const c = await guard(requireCrew(ws));
  const tz = crewTimeZone();
  const today = toLocalDate(new Date(), tz);
  const month = sp.mes && isMonthKey(sp.mes) ? sp.mes : today.slice(0, 7);
  const weeks = monthGrid(month);
  const first = weeks[0]![0]!;
  const last = weeks.at(-1)![6]!;
  const person = sp.pessoa || null;

  const [members, shifts, absences] = await Promise.all([
    c.db.crewMember.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    c.db.staffShift.findMany({
      where: {
        canceledAt: null,
        ...(person ? { crewMemberId: person } : {}),
        assignment: { status: { in: ["PENDING", "ACCEPTED"] } },
        startsAt: { lt: new Date(`${addDaysToDateKey(last, 2)}T00:00:00Z`) },
        endsAt: { gt: new Date(`${addDaysToDateKey(first, -1)}T00:00:00Z`) },
      },
      include: {
        crewMember: { select: { name: true } },
        assignment: {
          select: {
            status: true,
            role: true,
            project: {
              select: {
                name: true,
                slug: true,
                timezone: true,
                tenant: { select: { slug: true, timezone: true } },
              },
            },
          },
        },
      },
      orderBy: { startsAt: "asc" },
    }),
    c.db.crewAbsence.findMany({
      where: {
        ...(person ? { crewMemberId: person } : {}),
        startDate: { lte: new Date(`${last}T00:00:00Z`) },
        endDate: { gte: new Date(`${first}T00:00:00Z`) },
      },
      include: { crewMember: { select: { name: true } } },
    }),
  ]);

  const byDay = new Map<string, Item[]>();
  const push = (day: string, it: Item) => byDay.set(day, [...(byDay.get(day) ?? []), it]);
  for (const s of shifts) {
    const p = s.assignment.project;
    const stz = p.timezone || p.tenant.timezone;
    const span = localDateSpan(s, stz);
    for (const day of dateKeysBetween(span.first, span.last, 3))
      push(day, {
        key: `${s.id}-${day}`,
        kind: "shift",
        title: person ? p.name : s.crewMember.name.split(" ").slice(0, 2).join(" "),
        detail: `${localTime(s.startsAt, stz)}–${localTime(s.endsAt, stz)}${person ? ` · ${s.assignment.role}` : ` · ${p.name}`}`,
        tone: s.assignment.status === "ACCEPTED" ? "brand" : "muted",
        href: `/console/${ws}/clientes/${p.tenant.slug}/projetos/${p.slug}/escala`,
      });
  }
  for (const a of absences) {
    const from = dateKeyOf(a.startDate) < first ? first : dateKeyOf(a.startDate);
    const to = dateKeyOf(a.endDate) > last ? last : dateKeyOf(a.endDate);
    for (const day of dateKeysBetween(from, to, 62))
      push(day, {
        key: `${a.id}-${day}`,
        kind: "absence",
        title: person
          ? ABSENCE_KIND_LABEL[a.kind]
          : a.crewMember.name.split(" ").slice(0, 2).join(" "),
        detail: person ? "Dia inteiro" : ABSENCE_KIND_LABEL[a.kind],
        tone: "warning",
      });
  }

  const base = `${crewBase(ws)}/calendario`;
  const link = (m: string) => `${base}?mes=${m}${person ? `&pessoa=${person}` : ""}`;
  const monthDays = weeks.flat().filter((d) => d.slice(0, 7) === month);
  const busyDays = monthDays.filter((d) => byDay.has(d));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button asChild variant="ghost" size="icon-sm" aria-label="Mês anterior">
            <Link href={link(shiftMonth(month, -1))}>
              <ChevronLeft />
            </Link>
          </Button>
          <h2 className="min-w-44 text-center text-base font-semibold first-letter:uppercase">
            {monthLabel(month)}
          </h2>
          <Button asChild variant="ghost" size="icon-sm" aria-label="Próximo mês">
            <Link href={link(shiftMonth(month, 1))}>
              <ChevronRight />
            </Link>
          </Button>
        </div>
        {month !== today.slice(0, 7) && (
          <Button asChild variant="secondary" size="sm">
            <Link href={link(today.slice(0, 7))}>Hoje</Link>
          </Button>
        )}
        <div className="ml-auto w-full sm:w-64">
          <PersonFilter value={person} members={members} month={month} base={base} />
        </div>
      </div>

      <div className="text-fg-subtle flex flex-wrap gap-4 text-xs">
        <Legend className="bg-brand" label="Turno confirmado" />
        <Legend className="bg-fg-faint" label="Aguardando resposta" />
        <Legend className="bg-warning" label="Afastamento" />
      </div>

      {/* Desktop: grade do mês */}
      <div className="border-border bg-border hidden overflow-hidden rounded-md border md:block">
        <div className="bg-surface-muted grid grid-cols-7 gap-px">
          {WEEKDAYS.map((d) => (
            <div key={d} className="text-fg-subtle bg-surface-muted px-2 py-2 text-xs font-medium">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px">
          {weeks.flat().map((day) => {
            const items = byDay.get(day) ?? [];
            const out = day.slice(0, 7) !== month;
            return (
              <div
                key={day}
                className={cn("bg-surface min-h-28 p-1.5", out && "bg-surface-muted/60")}
              >
                <div
                  className={cn(
                    "tabular mb-1 grid size-6 place-items-center rounded-full text-xs",
                    out ? "text-fg-faint" : "text-fg-muted",
                    day === today && "bg-brand text-brand-fg font-semibold",
                  )}
                >
                  {Number(day.slice(8))}
                </div>
                <ul className="flex flex-col gap-0.5">
                  {items.slice(0, 3).map((it) => (
                    <li key={it.key}>
                      <CalendarChip item={it} />
                    </li>
                  ))}
                  {items.length > 3 && (
                    <li className="text-fg-subtle px-1 text-xs">+{items.length - 3} mais</li>
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      {/* Mobile: agenda */}
      <div className="md:hidden">
        {busyDays.length ? (
          <ol className="flex flex-col gap-4">
            {busyDays.map((day) => (
              <li key={day}>
                <h3
                  className={cn(
                    "text-fg-muted mb-1.5 text-xs font-semibold",
                    day === today && "text-brand-text",
                  )}
                >
                  {new Intl.DateTimeFormat("pt-BR", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    timeZone: "UTC",
                  }).format(new Date(`${day}T12:00:00Z`))}
                  {day === today && " · hoje"}
                </h3>
                <ul className="border-border bg-surface divide-border divide-y rounded-md border">
                  {(byDay.get(day) ?? []).map((it) => (
                    <li key={it.key} className="px-3 py-2.5">
                      <CalendarChip item={it} large />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-fg-subtle border-border-strong rounded-md border border-dashed px-4 py-10 text-center text-sm">
            Nenhum turno nem afastamento em {monthLabel(month)}.
          </p>
        )}
      </div>
    </div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("size-2 rounded-full", className)} />
      {label}
    </span>
  );
}

function CalendarChip({ item, large }: { item: Item; large?: boolean }) {
  const bar =
    item.tone === "brand" ? "bg-brand" : item.tone === "warning" ? "bg-warning" : "bg-fg-faint";
  const body = (
    <span className={cn("flex min-w-0 items-start gap-1.5", large ? "text-sm" : "text-xs")}>
      <span aria-hidden className={cn("mt-1 w-1 shrink-0 self-stretch rounded-full", bar)} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{item.title}</span>
        <span className="text-fg-subtle tabular block truncate">{item.detail}</span>
      </span>
    </span>
  );
  return item.href ? (
    <Link href={item.href} className="hover:bg-hover block rounded-xs px-1 py-0.5">
      {body}
    </Link>
  ) : (
    <span className="block px-1 py-0.5">{body}</span>
  );
}
