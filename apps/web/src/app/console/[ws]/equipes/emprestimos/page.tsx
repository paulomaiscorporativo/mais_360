import type { Metadata } from "next";
import { dateKeyOf, LOAN_STATUS_LABEL } from "@mais/core/teams";
import { guard } from "@/server/auth";
import { requireCrew, userNames } from "@/server/teams";
import { LoanBoard, type LoanRow } from "./loans";

export const metadata: Metadata = { title: "Empréstimos de equipe" };

export default async function LoansPage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  const c = await guard(requireCrew(ws));
  const now = new Date();
  const since = new Date(now.getTime() - 120 * 86_400_000);
  const [loans, borrowable] = await Promise.all([
    c.db.crewLoan.findMany({
      where: {
        AND: [
          { OR: [{ status: "PENDING" }, { updatedAt: { gte: since } }] },
          c.isAdmin ? {} : { OR: [{ requesterUserId: c.userId }, { ownerUserId: c.userId }] },
        ],
      },
      include: { crewMember: { select: { id: true, name: true } } },
      orderBy: [{ status: "asc" }, { startDate: "asc" }],
      take: 200,
    }),
    c.isAdmin
      ? Promise.resolve([])
      : c.db.crewMember.findMany({
          where: {
            archivedAt: null,
            active: true,
            ownerUserId: { not: null },
            NOT: { ownerUserId: c.userId },
          },
          select: { id: true, name: true, ownerUserId: true },
          orderBy: { name: "asc" },
        }),
  ]);
  const names = await userNames([
    ...loans.flatMap((l) => [l.requesterUserId, l.ownerUserId]),
    ...borrowable.map((b) => b.ownerUserId ?? ""),
  ]);
  const rows: LoanRow[] = loans.map((l) => ({
    id: l.id,
    member: l.crewMember.name,
    memberId: l.crewMember.id,
    requester: names.get(l.requesterUserId) ?? "",
    owner: names.get(l.ownerUserId) ?? "",
    startDate: dateKeyOf(l.startDate),
    endDate: dateKeyOf(l.endDate),
    projectLabel: l.projectLabel,
    message: l.message,
    responseNote: l.responseNote,
    status: l.status,
    statusLabel: LOAN_STATUS_LABEL[l.status],
    canAnswer: l.status === "PENDING" && (c.isAdmin || l.ownerUserId === c.userId),
    canCancel:
      (l.status === "PENDING" || l.status === "APPROVED") &&
      (c.isAdmin || l.requesterUserId === c.userId || l.ownerUserId === c.userId),
    mine: l.requesterUserId === c.userId,
  }));
  return (
    <LoanBoard
      ws={ws}
      rows={rows}
      isAdmin={c.isAdmin}
      borrowable={borrowable.map((b) => ({
        id: b.id,
        name: b.name,
        owner: names.get(b.ownerUserId ?? "") ?? "",
      }))}
    />
  );
}
