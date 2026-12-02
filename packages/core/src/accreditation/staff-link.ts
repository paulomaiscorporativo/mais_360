/**
 * LISTA DA RECEPÇÃO POR LINK — regras puras do link sem login entregue à
 * equipe terceirizada: prazo de validade limitado, revogável, e o que ele
 * permite fazer. Só o hash do segredo fica no banco.
 */

export const STAFF_LINK_HOURS_DEFAULT = 24;
export const STAFF_LINK_HOURS_RANGE = { min: 1, max: 24 * 14 } as const;

export function clampStaffLinkHours(hours: number): number {
  if (!Number.isFinite(hours)) return STAFF_LINK_HOURS_DEFAULT;
  return Math.min(
    STAFF_LINK_HOURS_RANGE.max,
    Math.max(STAFF_LINK_HOURS_RANGE.min, Math.round(hours)),
  );
}

export type StaffLinkState = "ACTIVE" | "EXPIRED" | "REVOKED";

export function staffLinkState(
  link: { expiresAt: Date; revokedAt: Date | null },
  now: Date,
): StaffLinkState {
  if (link.revokedAt) return "REVOKED";
  if (link.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return "ACTIVE";
}

export const STAFF_LINK_STATE_LABEL: Record<StaffLinkState, string> = {
  ACTIVE: "Ativo",
  EXPIRED: "Expirado",
  REVOKED: "Revogado",
};

/** Segredo do link: só letras e números, 32 caracteres (≈190 bits). */
export function isStaffLinkSecret(s: string): boolean {
  return /^[A-Za-z0-9]{32}$/.test(s);
}
