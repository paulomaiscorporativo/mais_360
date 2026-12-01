import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WORKSPACE_ROLE_INFO } from "@mais/core";
import { guard } from "@/server/auth";
import { prisma } from "@/server/db";
import { crewManagers, requireCrew } from "@/server/teams";
import { ManagerList } from "./managers";

export const metadata: Metadata = { title: "Gestores de equipe" };

export default async function ManagersPage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  const c = await guard(requireCrew(ws));
  if (!c.isAdmin) notFound();
  const managers = await crewManagers(c.workspaceId);
  const counts = await prisma.crewMember.groupBy({
    by: ["ownerUserId"],
    where: { workspaceId: c.workspaceId, archivedAt: null },
    _count: { _all: true },
  });
  const owned = new Map(counts.map((x) => [x.ownerUserId ?? "", x._count._all]));
  return (
    <ManagerList
      ws={ws}
      rows={managers.map((m) => ({
        userId: m.userId,
        name: m.name,
        email: m.email,
        roleLabel: WORKSPACE_ROLE_INFO[m.role].label,
        implicit: m.role === "OWNER" || m.role === "ADMIN",
        designated: m.designated,
        people: owned.get(m.userId) ?? 0,
      }))}
    />
  );
}
