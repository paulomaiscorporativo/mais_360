"use server";

import { z } from "zod";
import { searchDesk } from "@mais/core/accreditation";
import { defineAction } from "@/server/action";
import { deskRow, deskRows, deskStats } from "@/server/accreditation";
import { audit } from "@/server/audit";
import { checkInRegistrationById } from "@/server/checkin-core";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { rateLimit } from "@/server/rate-limit";
import { resolveStaffLink, touchStaffLink } from "@/server/staff-links";

/**
 * Lista da recepção por link (sem login). Cada action revalida o link: se a
 * organização revogar ou ele vencer, a próxima ação já é recusada.
 */

const base = { tenantSlug: z.string().max(80), token: z.string().max(64) };

async function link(tenantSlug: string, token: string) {
  const l = await resolveStaffLink(tenantSlug, token);
  if (!l) throw new AppError("Este link venceu ou foi revogado. Peça um novo à organização.");
  if (!(await rateLimit(`staff-link:${l.link.id}`, 600, 60_000)).allowed)
    throw new AppError("Muitas ações seguidas. Aguarde um minuto.");
  return l;
}

export const staffSearch = defineAction(
  z.object({ ...base, q: z.string().max(200) }),
  async (i) => {
    const l = await link(i.tenantSlug, i.token);
    const rows = await deskRows(l.db, l.scope.projectId, { includeCanceled: true });
    const list = i.q.trim()
      ? searchDesk(rows, i.q, 40)
      : rows
          .filter((r) => r.checkedInAt)
          .sort((a, b) => (b.checkedInAt ?? "").localeCompare(a.checkedInAt ?? ""))
          .slice(0, 15);
    const stats = await deskStats(l.db, l.scope.projectId);
    // Só o necessário para a recepção (sem e-mail/telefone na tela)
    return {
      stats,
      rows: list.map((r) => ({
        id: r.id,
        name: r.name,
        company: r.company,
        jobTitle: r.jobTitle,
        category: r.category ?? "",
        shortCode: r.shortCode,
        status: r.status,
        checkedInAt: r.checkedInAt,
      })),
    };
  },
  { readOnly: true },
);

export const staffCheckIn = defineAction(
  z.object({ ...base, registrationId: z.string().max(40) }),
  async (i) => {
    const l = await link(i.tenantSlug, i.token);
    if (!l.link.allowCheckIn) throw new AppError("Este link é só para consulta.", "FORBIDDEN");
    const result = await checkInRegistrationById(
      prisma,
      l.scope,
      i.registrationId,
      `Recepção: ${l.link.label}`,
    );
    if (result.ok && !result.already)
      await audit({
        action: "registration.checkin",
        actorType: "SYSTEM",
        actorLabel: `Link da recepção: ${l.link.label}`,
        tenantId: l.scope.tenantId,
        projectId: l.scope.projectId,
        entityType: "Registration",
        entityId: result.guest.id,
        data: { channel: "staff_link", linkId: l.link.id },
      });
    await touchStaffLink(l.db, l.link.id);
    const row = await deskRow(l.db, l.scope.projectId, i.registrationId);
    return {
      ok: result.ok,
      already: result.ok ? result.already : false,
      error: result.ok ? null : result.error,
      checkedInAt: row?.checkedInAt ?? null,
    };
  },
);
