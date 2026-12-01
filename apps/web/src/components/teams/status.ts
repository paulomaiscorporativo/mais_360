import type { AssignmentStatus } from "@mais/core/teams";

/** Tom do selo de situação da escala (sempre acompanhado do texto). */
export const STATUS_TONE: Record<AssignmentStatus, "success" | "warning" | "danger" | "neutral"> = {
  PENDING: "warning",
  ACCEPTED: "success",
  DECLINED: "danger",
  CANCELED: "neutral",
};
