import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { resolveStaffLink, touchStaffLink } from "@/server/staff-links";
import { StaffList } from "./staff-list";

type Params = { params: Promise<{ tenantSlug: string; token: string }> };

export const metadata: Metadata = {
  title: { absolute: "Lista da recepção" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Lista de credenciamento da equipe da recepção (link sem login, com prazo). */
export default async function StaffListPage({ params }: Params) {
  const { tenantSlug, token } = await params;
  const l = await resolveStaffLink(tenantSlug, token);
  if (!l) notFound();
  await touchStaffLink(l.db, l.link.id);
  return (
    <StaffList
      tenantSlug={tenantSlug}
      token={token}
      projectName={l.project.name}
      tenantName={l.tenant.name}
      linkLabel={l.link.label}
      allowCheckIn={l.link.allowCheckIn}
      exportHref={l.link.allowExport ? `${token}/exportar` : null}
      expiresAt={l.link.expiresAt.toISOString()}
      timeZone={l.project.timezone ?? l.tenant.timezone}
    />
  );
}
