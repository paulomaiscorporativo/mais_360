/**
 * Rótulos e listas do módulo Equipes de eventos. Os identificadores espelham
 * os enums de `teams.prisma` (o core não depende do banco).
 */

export const CREW_KINDS = ["EMPLOYEE", "FREELANCER"] as const;
export type CrewKind = (typeof CREW_KINDS)[number];
export const CREW_KIND_LABEL: Record<CrewKind, string> = {
  EMPLOYEE: "Fixo",
  FREELANCER: "Freelancer",
};

export const ABSENCE_KINDS = ["VACATION", "MEDICAL_LEAVE", "DAY_OFF", "OTHER"] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];
export const ABSENCE_KIND_LABEL: Record<AbsenceKind, string> = {
  VACATION: "Férias",
  MEDICAL_LEAVE: "Atestado",
  DAY_OFF: "Folga",
  OTHER: "Outro afastamento",
};

export const ASSIGNMENT_STATUSES = ["PENDING", "ACCEPTED", "DECLINED", "CANCELED"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
export const ASSIGNMENT_STATUS_LABEL: Record<AssignmentStatus, string> = {
  PENDING: "Aguardando resposta",
  ACCEPTED: "Confirmada",
  DECLINED: "Recusada",
  CANCELED: "Retirada da escala",
};

export const LOAN_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELED"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];
export const LOAN_STATUS_LABEL: Record<LoanStatus, string> = {
  PENDING: "Aguardando o gestor",
  APPROVED: "Aprovado",
  REJECTED: "Recusado",
  CANCELED: "Cancelado",
};

export const RESOURCE_KINDS = [
  "VEHICLE",
  "TABLET",
  "PRINTER",
  "RADIO",
  "KIOSK",
  "NOTEBOOK",
  "OTHER",
] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export const RESOURCE_KIND_LABEL: Record<ResourceKind, string> = {
  VEHICLE: "Veículo",
  TABLET: "Tablet",
  PRINTER: "Impressora",
  RADIO: "Rádio",
  KIOSK: "Totem",
  NOTEBOOK: "Notebook",
  OTHER: "Outro",
};

export const RESOURCE_STATUSES = ["AVAILABLE", "MAINTENANCE", "RETIRED"] as const;
export type ResourceStatus = (typeof RESOURCE_STATUSES)[number];
export const RESOURCE_STATUS_LABEL: Record<ResourceStatus, string> = {
  AVAILABLE: "Disponível",
  MAINTENANCE: "Em manutenção",
  RETIRED: "Fora de uso",
};

/** Funções mais comuns, sugeridas no cadastro (a lista é livre). */
export const SUGGESTED_SKILLS = [
  "Coordenação",
  "Recepção",
  "Credenciamento",
  "Receptivo",
  "Monitor de grupo",
  "Motorista",
  "Bilíngue",
  "Apoio técnico",
  "Fotografia",
] as const;

/** Funções normalizadas: sem espaços extras, sem repetição (ignorando acento e caixa). */
export function normalizeSkills(skills: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of skills) {
    const s = raw.replace(/\s+/g, " ").trim();
    if (!s) continue;
    const key = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s.slice(0, 60));
  }
  return out.slice(0, 20);
}
