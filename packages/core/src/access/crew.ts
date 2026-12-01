import type { WorkspaceRoleKey } from "./roles";

/**
 * Permissão do módulo Equipes de eventos (gestão da equipe do assinante).
 *
 *  • dono e administrador do assinante → "admin": veem e escalam toda a equipe,
 *    designam gestores e respondem a qualquer pedido de empréstimo;
 *  • membro do assinante designado como gestor de equipe (CrewManager) →
 *    "manager": cadastra pessoas (que ficam sob a sua responsabilidade), escala
 *    quem é seu ou não tem gestor, e pede empréstimo dos demais;
 *  • os outros membros não acessam o banco de equipe.
 *
 * O superadmin/suporte da plataforma age como dono/admin (server/auth.ts).
 */
export type CrewAuthority = "admin" | "manager";

export function crewAuthority(input: {
  workspaceRole: WorkspaceRoleKey | null;
  designated: boolean;
}): CrewAuthority | null {
  if (input.workspaceRole === "OWNER" || input.workspaceRole === "ADMIN") return "admin";
  if (input.workspaceRole && input.designated) return "manager";
  return null;
}

/** Quem pode designar/retirar um gestor de equipe. */
export function crewManagerDesignationProblem(input: {
  actorRole: WorkspaceRoleKey;
  targetRole: WorkspaceRoleKey;
}): string | null {
  if (input.actorRole !== "OWNER" && input.actorRole !== "ADMIN")
    return "Só donos e administradores do assinante designam gestores de equipe.";
  if (input.targetRole === "OWNER" || input.targetRole === "ADMIN")
    return "Donos e administradores já gerenciam a equipe; não é preciso designar.";
  return null;
}
