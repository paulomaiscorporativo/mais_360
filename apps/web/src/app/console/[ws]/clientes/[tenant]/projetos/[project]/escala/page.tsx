import type { Metadata } from "next";
import { formatInZone, formatPhoneBR, toLocalDate } from "@mais/core";
import {
  ASSIGNMENT_STATUS_LABEL,
  AVAILABILITY_LABEL,
  CHECKIN_WINDOW_MS,
  availabilityFor,
  describeShift,
  localDateSpan,
  localTime,
  nextCheckinAction,
  RESOURCE_KIND_LABEL,
  staffingSettings,
} from "@mais/core/teams";
import { guard } from "@/server/auth";
import { prisma } from "@/server/db";
import { requireProjectFeature } from "@/server/projects";
import { crewAuthorityFor, crewDb, userNames } from "@/server/teams";
import { absencesIn, occupyingShifts } from "@/server/teams-core";
import { crewAreaUrl } from "@/server/teams-notify";
import { Staffing, type StaffingData } from "./staffing";

export const metadata: Metadata = { title: "Escala da equipe" };

export default async function StaffingPage({
  params,
}: {
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "STAFFING"));
  const tz = p.project.timezone ?? p.tenant.timezone;
  const authority = await crewAuthorityFor(p.workspace, p.viewer);
  const canEdit = p.canEdit && !!authority;
  const crew = crewDb({ workspaceId: p.workspace.id });
  const now = new Date();

  const [assignments, notices, bookings, resources] = await Promise.all([
    p.db.staffAssignment.findMany({
      where: { projectId: p.projectId },
      include: {
        crewMember: true,
        shifts: { where: { canceledAt: null }, orderBy: { startsAt: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    }),
    p.db.staffNotice.findMany({
      where: { projectId: p.projectId },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    p.db.resourceBooking.findMany({
      where: { projectId: p.projectId, canceledAt: null },
      include: { resource: true },
      orderBy: { startsAt: "asc" },
    }),
    canEdit
      ? crew.crewResource.findMany({
          where: { status: { not: "RETIRED" } },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);

  // Candidatos (só para quem monta a escala): disponibilidade no período do projeto
  let candidates: StaffingData["candidates"] = [];
  if (canEdit) {
    const inStaff = new Set(
      assignments
        .filter((a) => a.status !== "CANCELED" && a.status !== "DECLINED")
        .map((a) => a.crewMemberId),
    );
    const members = await crew.crewMember.findMany({
      where: { archivedAt: null, active: true },
      orderBy: { name: "asc" },
    });
    const ids = members.map((m) => m.id);
    const period =
      p.project.startsAt && p.project.endsAt
        ? { startsAt: p.project.startsAt, endsAt: p.project.endsAt }
        : null;
    const [busy, away, owners] = await Promise.all([
      period
        ? occupyingShifts(prisma, p.workspace.id, ids, { from: period.startsAt, to: period.endsAt })
        : Promise.resolve([]),
      period
        ? absencesIn(prisma, p.workspace.id, ids, localDateSpan(period, tz))
        : Promise.resolve([]),
      userNames(members.map((m) => m.ownerUserId ?? "")),
    ]);
    candidates = members
      .filter((m) => !inStaff.has(m.id))
      .map((m) => {
        const availability = period
          ? availabilityFor({
              period,
              timeZone: tz,
              member: { active: m.active, archived: false },
              shifts: busy.filter((s) => s.crewMemberId === m.id && s.projectId !== p.projectId),
              absences: away.filter((a) => a.crewMemberId === m.id),
            })
          : null;
        return {
          id: m.id,
          name: m.name,
          skills: m.skills,
          availability,
          availabilityLabel: availability ? AVAILABILITY_LABEL[availability] : "",
          needsLoan: authority !== "admin" && !!m.ownerUserId && m.ownerUserId !== p.viewer.user.id,
          owner: m.ownerUserId ? (owners.get(m.ownerUserId) ?? "") : "",
        };
      });
  }

  const data: StaffingData = {
    ws,
    tenant,
    projectSlug: project,
    projectId: p.projectId,
    canEdit,
    tzLabel: tz,
    communication: p.modules.has("COMMUNICATION"),
    documents: p.modules.has("DOCUMENTS"),
    areaUrl: crewAreaUrl(p.workspace.slug),
    defaultDate: p.project.startsAt ? toLocalDate(p.project.startsAt, tz) : toLocalDate(now, tz),
    settings: staffingSettings(p.project.settings),
    assignments: assignments.map((a) => ({
      id: a.id,
      memberId: a.crewMemberId,
      name: a.crewMember.name,
      // Contatos só para quem gerencia a equipe
      contact: canEdit
        ? [a.crewMember.phone && formatPhoneBR(a.crewMember.phone), a.crewMember.email]
            .filter(Boolean)
            .join(" · ")
        : "",
      role: a.role,
      notes: a.notes,
      status: a.status,
      statusLabel: ASSIGNMENT_STATUS_LABEL[a.status],
      declineReason: a.declineReason,
      checkinCode: a.checkinCode,
      shifts: a.shifts.map((s) => ({
        id: s.id,
        date: toLocalDate(s.startsAt, tz),
        start: localTime(s.startsAt, tz),
        end: localTime(s.endsAt, tz),
        label: describeShift(s, tz),
        location: s.location,
        meetingPoint: s.meetingPoint,
        notes: s.notes,
        checkIn: s.checkInAt ? localTime(s.checkInAt, tz) : null,
        checkOut: s.checkOutAt ? localTime(s.checkOutAt, tz) : null,
        action: nextCheckinAction(s),
        // Chegada/saída só perto do turno (ou com chegada aberta)
        checkable:
          (!!s.checkInAt && !s.checkOutAt) ||
          (now.getTime() >= s.startsAt.getTime() - CHECKIN_WINDOW_MS &&
            now.getTime() <= s.endsAt.getTime() + CHECKIN_WINDOW_MS),
        past: s.endsAt < now,
      })),
    })),
    notices: notices.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      author: n.authorName,
      when: formatInZone(n.createdAt, tz, "datetime"),
      target: n.assignmentId
        ? (assignments.find((a) => a.id === n.assignmentId)?.crewMember.name ?? "Uma pessoa")
        : "Toda a equipe",
    })),
    bookings: bookings.map((b) => ({
      id: b.id,
      resource: b.resource.name,
      kind: b.resource.kind,
      kindLabel: RESOURCE_KIND_LABEL[b.resource.kind],
      identifier: b.resource.identifier,
      when: `${formatInZone(b.startsAt, tz, "datetime")} → ${formatInZone(b.endsAt, tz, "datetime")}`,
      notes: b.notes,
    })),
    resources: resources.map((r) => ({
      id: r.id,
      label: `${r.name}${r.identifier ? ` (${r.identifier})` : ""}`,
      kindLabel: RESOURCE_KIND_LABEL[r.kind],
      maintenance: r.status === "MAINTENANCE",
    })),
    candidates,
  };

  return <Staffing data={data} />;
}
