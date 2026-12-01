import type { CrewAuthority } from "../access/crew";
import type { AssignmentStatus, LoanStatus } from "./labels";

// ---------------------------------------------------------------------------
// Escala (StaffAssignment): quem pode mudar o status e para onde
// ---------------------------------------------------------------------------

export type AssignmentActor = "CREW" | "MANAGER";

/**
 * Transições permitidas da escala.
 *
 *  Colaborador: PENDENTE → ACEITA | RECUSADA; ACEITA → RECUSADA (desistência),
 *               enquanto a escala não terminou.
 *  Gestor:      registra aceite/recusa (por telefone), retira da escala,
 *               reconvida quem recusou ou foi retirado, pede reconfirmação.
 */
const MANAGER_MOVES: Record<AssignmentStatus, readonly AssignmentStatus[]> = {
  PENDING: ["ACCEPTED", "DECLINED", "CANCELED"],
  ACCEPTED: ["PENDING", "DECLINED", "CANCELED"],
  DECLINED: ["PENDING", "CANCELED"],
  CANCELED: ["PENDING"],
};

export function assignmentTransitionProblem(input: {
  from: AssignmentStatus;
  to: AssignmentStatus;
  actor: AssignmentActor;
  /** Fim do último turno ativo (null = sem turnos ainda). */
  lastShiftEndsAt: Date | null;
  now: Date;
}): string | null {
  const { from, to, actor } = input;
  if (from === to) return null;
  if (actor === "CREW") {
    if (from === "CANCELED") return "Você foi retirado desta escala pelo gestor.";
    if (from === "DECLINED") return "Você já recusou esta escala. Fale com o gestor para voltar.";
    if (to !== "ACCEPTED" && to !== "DECLINED") return "Resposta inválida.";
    if (input.lastShiftEndsAt && input.lastShiftEndsAt <= input.now)
      return "Esta escala já terminou.";
    return null;
  }
  if (!MANAGER_MOVES[from].includes(to)) return "Essa mudança de situação não é permitida.";
  return null;
}

/**
 * Depois de uma mudança relevante nos turnos (turno novo, horário alterado),
 * a escala já confirmada volta a pedir confirmação do colaborador.
 */
export function statusAfterScheduleChange(status: AssignmentStatus): AssignmentStatus {
  return status === "ACCEPTED" ? "PENDING" : status;
}

// ---------------------------------------------------------------------------
// Empréstimo entre gestores (CrewLoan)
// ---------------------------------------------------------------------------

export type LoanAction = "APPROVE" | "REJECT" | "CANCEL";

export const LOAN_ACTION_TARGET: Record<LoanAction, LoanStatus> = {
  APPROVE: "APPROVED",
  REJECT: "REJECTED",
  CANCEL: "CANCELED",
};

/** Período máximo de um empréstimo (dias). */
export const MAX_LOAN_DAYS = 120;

export function loanActionProblem(input: {
  loan: { status: LoanStatus; requesterUserId: string; ownerUserId: string };
  action: LoanAction;
  actor: { userId: string; authority: CrewAuthority };
}): string | null {
  const { loan, action, actor } = input;
  const isAdmin = actor.authority === "admin";
  if (action === "APPROVE" || action === "REJECT") {
    if (loan.status !== "PENDING") return "Este pedido já foi respondido.";
    if (!isAdmin && actor.userId !== loan.ownerUserId)
      return "Só o gestor responsável pelo colaborador (ou um administrador) responde a este pedido.";
    return null;
  }
  if (loan.status !== "PENDING" && loan.status !== "APPROVED")
    return "Este pedido já foi encerrado.";
  if (!isAdmin && actor.userId !== loan.requesterUserId && actor.userId !== loan.ownerUserId)
    return "Só quem pediu, o gestor responsável ou um administrador cancela o empréstimo.";
  return null;
}

/** Validação do pedido de empréstimo. Datas "AAAA-MM-DD" inclusivas. */
export function loanRequestProblem(input: {
  actorUserId: string;
  ownerUserId: string | null;
  memberName: string;
  startDate: string;
  endDate: string;
}): string | null {
  if (!input.ownerUserId)
    return `${input.memberName} não tem gestor responsável: você já pode escalar sem empréstimo.`;
  if (input.ownerUserId === input.actorUserId) return `${input.memberName} já é da sua equipe.`;
  if (input.endDate < input.startDate)
    return "A data final precisa ser igual ou depois da inicial.";
  const days =
    (Date.parse(`${input.endDate}T00:00:00Z`) - Date.parse(`${input.startDate}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (days > MAX_LOAN_DAYS) return `Um empréstimo vale por no máximo ${MAX_LOAN_DAYS} dias.`;
  return null;
}

/**
 * O gestor pode escalar esta pessoa neste período?
 *  • administrador: sempre;
 *  • pessoa sem gestor responsável, ou sob a responsabilidade do próprio gestor: sim;
 *  • senão, só com empréstimo APROVADO para ele cobrindo todo o período.
 */
export function allocationProblem(input: {
  actor: { userId: string; authority: CrewAuthority };
  member: { name: string; ownerUserId: string | null; ownerName?: string };
  span: { first: string; last: string };
  loans: readonly {
    requesterUserId: string;
    status: LoanStatus;
    startDate: string;
    endDate: string;
  }[];
}): string | null {
  const { actor, member, span } = input;
  if (actor.authority === "admin") return null;
  if (!member.ownerUserId || member.ownerUserId === actor.userId) return null;
  const covered = input.loans.some(
    (l) =>
      l.status === "APPROVED" &&
      l.requesterUserId === actor.userId &&
      l.startDate <= span.first &&
      l.endDate >= span.last,
  );
  if (covered) return null;
  const owner = member.ownerName ? ` de ${member.ownerName}` : " de outro gestor";
  return `${member.name} é da equipe${owner}. Peça um empréstimo para este período antes de escalar.`;
}
