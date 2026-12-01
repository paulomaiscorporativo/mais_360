import type { Metadata } from "next";
import { RESOURCE_KIND_LABEL, RESOURCE_STATUS_LABEL, describeShift } from "@mais/core/teams";
import { guard } from "@/server/auth";
import { prisma } from "@/server/db";
import { modulesForTenant } from "@/server/modules";
import { requireCrew } from "@/server/teams";
import { ResourceList, type ResourceRow } from "./resources";

export const metadata: Metadata = { title: "Recursos da equipe" };

export default async function ResourcesPage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  const c = await guard(requireCrew(ws));
  const now = new Date();
  const resources = await c.db.crewResource.findMany({
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    include: {
      bookings: {
        where: { canceledAt: null, endsAt: { gt: now } },
        orderBy: { startsAt: "asc" },
        take: 5,
        include: {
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
  });

  // Vínculo opcional com totens: só aparece se algum cliente tem Autoatendimento ativo
  const tenants = await prisma.tenant.findMany({
    where: { workspaceId: c.workspaceId, status: "ACTIVE" },
    select: { id: true, workspaceId: true, name: true },
  });
  const kioskTenants: string[] = [];
  for (const t of tenants)
    if ((await modulesForTenant(t)).has("SELF_SERVICE_KIOSK")) kioskTenants.push(t.id);
  const kiosks = kioskTenants.length
    ? await prisma.kioskDevice.findMany({
        where: { tenantId: { in: kioskTenants } },
        select: { id: true, name: true, project: { select: { name: true } } },
        orderBy: { name: "asc" },
      })
    : [];
  const kioskName = new Map(kiosks.map((k) => [k.id, `${k.name} · ${k.project.name}`]));

  const rows: ResourceRow[] = resources.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    kindLabel: RESOURCE_KIND_LABEL[r.kind],
    identifier: r.identifier,
    notes: r.notes,
    status: r.status,
    statusLabel: RESOURCE_STATUS_LABEL[r.status],
    kioskDeviceId: r.kioskDeviceId,
    kioskLabel: r.kioskDeviceId ? (kioskName.get(r.kioskDeviceId) ?? "Totem vinculado") : "",
    bookings: r.bookings.map((b) => ({
      id: b.id,
      project: b.project.name,
      href: `/console/${ws}/clientes/${b.project.tenant.slug}/projetos/${b.project.slug}/escala`,
      when: describeShift(b, b.project.timezone || b.project.tenant.timezone),
      now: b.startsAt <= now,
    })),
  }));

  return (
    <ResourceList
      ws={ws}
      rows={rows}
      kiosks={kiosks.map((k) => ({ id: k.id, label: `${k.name} · ${k.project.name}` }))}
    />
  );
}
