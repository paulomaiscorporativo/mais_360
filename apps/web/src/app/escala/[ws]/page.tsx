import type { Metadata } from "next";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { CalendarCheck, CalendarOff, LogOut, Megaphone } from "lucide-react";
import { formatInZone } from "@mais/core";
import {
  ABSENCE_KIND_LABEL,
  ASSIGNMENT_STATUS_LABEL,
  dateKeyOf,
  describeShift,
  shortDate,
  type AssignmentStatus,
} from "@mais/core/teams";
import { Badge, Button, EmptyState } from "@/components/ui";
import { STATUS_TONE } from "@/components/teams/status";
import { currentCrewMember } from "@/server/crew-session";
import { prisma } from "@/server/db";
import { leaveCrewArea } from "../actions";
import { CrewShell } from "../shell";
import { Respond } from "./respond";

export const metadata: Metadata = { title: "Minha escala", robots: { index: false } };

export default async function CrewAreaPage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  const me = await currentCrewMember(ws);
  if (!me) redirect(`/escala/${ws}/entrar`);
  const now = new Date();
  const since = new Date(now.getTime() - 60 * 86_400_000);

  // Tudo filtrado pelo assinante e pela pessoa da sessão
  const [assignments, absences] = await Promise.all([
    prisma.staffAssignment.findMany({
      where: {
        workspaceId: me.workspace.id,
        crewMemberId: me.member.id,
        OR: [{ status: { not: "CANCELED" } }, { updatedAt: { gte: since } }],
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            venueName: true,
            venueAddress: true,
            timezone: true,
            archivedAt: true,
            tenant: { select: { name: true, timezone: true } },
          },
        },
        shifts: { where: { canceledAt: null }, orderBy: { startsAt: "asc" } },
      },
    }),
    prisma.crewAbsence.findMany({
      where: {
        workspaceId: me.workspace.id,
        crewMemberId: me.member.id,
        endDate: { gte: new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`) },
      },
      orderBy: { startDate: "asc" },
    }),
  ]);
  const visible = assignments.filter((a) => !a.project.archivedAt);
  const notices = visible.length
    ? await prisma.staffNotice.findMany({
        where: {
          workspaceId: me.workspace.id,
          projectId: { in: visible.filter((a) => a.status !== "CANCELED").map((a) => a.projectId) },
          OR: [{ assignmentId: null }, { assignmentId: { in: visible.map((a) => a.id) } }],
          createdAt: { gte: since },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      })
    : [];

  const cards = await Promise.all(
    visible.map(async (a) => {
      const tz = a.project.timezone || a.project.tenant.timezone;
      const last = a.shifts.at(-1);
      const finished = !!last && last.endsAt < now;
      return {
        id: a.id,
        status: a.status as AssignmentStatus,
        project: a.project.name,
        client: a.project.tenant.name,
        venue: [a.project.venueName, a.project.venueAddress].filter(Boolean).join(" — "),
        role: a.role,
        declineReason: a.declineReason,
        finished,
        first: a.shifts[0]?.startsAt.getTime() ?? Number.MAX_SAFE_INTEGER,
        shifts: a.shifts.map((s) => ({
          id: s.id,
          label: describeShift(s, tz),
          where: [s.location, s.meetingPoint && `Encontro: ${s.meetingPoint}`]
            .filter(Boolean)
            .join(" · "),
          notes: s.notes,
          checked: s.checkOutAt ? "Turno concluído" : s.checkInAt ? "Chegada registrada" : "",
          past: s.endsAt < now,
        })),
        code: a.checkinCode,
        qr:
          a.status === "ACCEPTED" && !finished
            ? await QRCode.toString(a.checkinCode, {
                type: "svg",
                margin: 0,
                errorCorrectionLevel: "M",
              })
            : "",
        notices: notices
          .filter((n) => n.projectId === a.projectId)
          .map((n) => ({
            id: n.id,
            title: n.title,
            body: n.body,
            when: formatInZone(n.createdAt, tz, "datetime"),
            personal: !!n.assignmentId,
          })),
      };
    }),
  );
  const open = cards
    .filter((c) => !c.finished && c.status !== "CANCELED" && c.status !== "DECLINED")
    .sort(
      (a, b) =>
        Number(b.status === "PENDING") - Number(a.status === "PENDING") || a.first - b.first,
    );
  const pendingCount = open.filter((c) => c.status === "PENDING").length;
  const closed = cards.filter((c) => !open.includes(c));

  return (
    <CrewShell
      workspaceName={me.workspace.name}
      actions={
        <form action={leaveCrewArea.bind(null, ws)}>
          <Button type="submit" variant="ghost" size="sm" aria-label="Sair">
            <LogOut /> Sair
          </Button>
        </form>
      }
    >
      <h1 className="font-display mt-2 text-[34px] leading-tight tracking-tight">
        Olá, {me.member.name.split(" ")[0]}
      </h1>
      <p className="text-fg-muted mt-1">
        {pendingCount
          ? `${pendingCount === 1 ? "Uma escala espera" : `${pendingCount} escalas esperam`} a sua resposta.`
          : open.length
            ? "Tudo respondido. Seus próximos turnos estão abaixo."
            : "Você não tem escalas abertas agora."}
      </p>

      <section aria-label="Escalas" className="mt-6 flex flex-col gap-4">
        {open.length === 0 && (
          <EmptyState
            icon={<CalendarCheck />}
            title="Nenhuma escala aberta"
            description="Quando o gestor escalar você para um evento, ela aparece aqui para você confirmar."
          />
        )}
        {open.map((c) => (
          <article
            key={c.id}
            className="border-border bg-surface overflow-hidden rounded-lg border shadow-sm"
          >
            <div className="flex items-start gap-3 px-4 pt-4">
              <div className="min-w-0 flex-1">
                <p className="text-fg-subtle text-xs">{c.client}</p>
                <h2 className="text-lg leading-snug font-semibold">{c.project}</h2>
                <p className="text-fg-muted text-sm">{c.role}</p>
              </div>
              <Badge tone={STATUS_TONE[c.status]} dot>
                {ASSIGNMENT_STATUS_LABEL[c.status]}
              </Badge>
            </div>
            {c.venue && <p className="text-fg-muted px-4 pt-2 text-sm">{c.venue}</p>}
            <ul className="mt-3 flex flex-col gap-2 px-4">
              {c.shifts.map((s) => (
                <li
                  key={s.id}
                  className="border-border bg-surface-muted rounded-md border px-3 py-2.5"
                >
                  <p className="tabular font-medium first-letter:uppercase">{s.label}</p>
                  {s.where && <p className="text-fg-muted text-sm">{s.where}</p>}
                  {s.notes && <p className="text-fg-subtle text-sm">{s.notes}</p>}
                  {s.checked && <p className="text-success text-sm">{s.checked}</p>}
                </li>
              ))}
              {!c.shifts.length && (
                <li className="text-fg-subtle text-sm">Os horários serão informados em breve.</li>
              )}
            </ul>
            {c.notices.length > 0 && (
              <div className="mt-3 flex flex-col gap-2 px-4">
                {c.notices.map((n) => (
                  <div
                    key={n.id}
                    className="border-info-border bg-info-bg rounded-md border px-3 py-2.5"
                  >
                    <p className="text-info flex items-center gap-1.5 text-sm font-semibold">
                      <Megaphone className="size-4" /> {n.title}
                      {n.personal && <span className="font-normal">· para você</span>}
                    </p>
                    <p className="text-fg mt-1 text-sm whitespace-pre-line">{n.body}</p>
                    <p className="text-fg-subtle mt-1 text-xs">{n.when}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="px-4 pt-4 pb-4">
              {c.status === "PENDING" ? (
                <Respond ws={ws} assignmentId={c.id} project={c.project} />
              ) : c.qr ? (
                <details className="group">
                  <summary className="text-brand-text flex h-12 cursor-pointer list-none items-center justify-center rounded-md border border-current text-base font-medium">
                    Mostrar meu QR de check-in
                  </summary>
                  <div className="mt-4 flex flex-col items-center gap-3">
                    <div
                      className="size-56 rounded-md bg-white p-3 [&_svg]:size-full"
                      role="img"
                      aria-label={`QR de check-in ${c.code}`}
                      // SVG gerado no servidor pela biblioteca qrcode, a partir do código da escala
                      dangerouslySetInnerHTML={{ __html: c.qr }}
                    />
                    <p className="text-fg-muted font-mono text-lg tracking-widest">{c.code}</p>
                    <p className="text-fg-subtle text-center text-sm">
                      Mostre na chegada e na saída do turno.
                    </p>
                    <Respond ws={ws} assignmentId={c.id} project={c.project} withdrawOnly />
                  </div>
                </details>
              ) : null}
            </div>
          </article>
        ))}
      </section>

      {absences.length > 0 && (
        <section className="mt-8">
          <h2 className="text-fg-muted mb-2 text-xs font-semibold">Meus afastamentos</h2>
          <ul className="border-border bg-surface divide-border divide-y rounded-lg border">
            {absences.map((a) => {
              const s = dateKeyOf(a.startDate);
              const e = dateKeyOf(a.endDate);
              return (
                <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                  <CalendarOff className="text-fg-subtle size-4" />
                  <span>
                    {ABSENCE_KIND_LABEL[a.kind]}{" "}
                    <span className="tabular text-fg-muted">
                      · {s === e ? shortDate(s) : `${shortDate(s)} a ${shortDate(e)}`}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {closed.length > 0 && (
        <details className="mt-8">
          <summary className="text-fg-muted cursor-pointer py-2 text-sm">
            Escalas encerradas e recusadas ({closed.length})
          </summary>
          <ul className="border-border bg-surface divide-border divide-y rounded-lg border">
            {closed.map((c) => (
              <li key={c.id} className="px-4 py-3">
                <p className="font-medium">{c.project}</p>
                <p className="text-fg-subtle text-sm">
                  {c.role} ·{" "}
                  {c.finished && c.status === "ACCEPTED"
                    ? "Concluída"
                    : ASSIGNMENT_STATUS_LABEL[c.status]}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </CrewShell>
  );
}
