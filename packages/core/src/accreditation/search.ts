import { foldText } from "../people";

/**
 * BUSCA DO BALCÃO — sem acento e sem caixa, por nome, e-mail, telefone,
 * cargo, empresa ou código. Pura: o servidor carrega as linhas enxutas do
 * projeto e filtra aqui (rápido para dezenas de milhares de inscrições).
 */

export type DeskSearchRow = {
  id: string;
  name: string;
  badgeName?: string;
  email: string;
  phone: string;
  jobTitle: string;
  company: string;
  shortCode: string;
  category?: string;
};

export type DeskSearchIndex = DeskSearchRow & { hay: string; digits: string };

const onlyDigits = (s: string) => s.replace(/\D+/g, "");

export function indexRow(r: DeskSearchRow): DeskSearchIndex {
  return {
    ...r,
    hay: foldText(
      [r.name, r.badgeName, r.email, r.jobTitle, r.company, r.category, r.shortCode]
        .filter(Boolean)
        .join(" | "),
    ),
    digits: onlyDigits(r.phone),
  };
}

/** Pontuação: código exato > começo do nome > palavra > trecho. 0 = não casa. */
export function scoreRow(row: DeskSearchIndex, rawQuery: string): number {
  const q = foldText(rawQuery);
  if (!q) return 0;
  const digits = onlyDigits(rawQuery);
  if (digits && digits === row.shortCode) return 1000;
  const terms = q.split(" ").filter(Boolean);
  let score = 0;
  for (const t of terms) {
    const tDigits = onlyDigits(t);
    const inPhone = tDigits.length >= 4 && row.digits.includes(tDigits);
    const at = row.hay.indexOf(t);
    if (at < 0 && !inPhone) return 0;
    if (at === 0) score += 30;
    else if (at > 0 && /[\s|@.-]/.test(row.hay[at - 1] ?? "")) score += 20;
    else score += inPhone ? 15 : 10;
  }
  return score;
}

/** Busca e ordena pelos mais relevantes (empate: ordem alfabética). */
export function searchDesk<T extends DeskSearchIndex>(rows: readonly T[], q: string, limit = 30) {
  const scored: { row: T; s: number }[] = [];
  for (const row of rows) {
    const s = scoreRow(row, q);
    if (s > 0) scored.push({ row, s });
  }
  scored.sort((a, b) => b.s - a.s || a.row.name.localeCompare(b.row.name, "pt-BR"));
  return scored.slice(0, limit).map((x) => x.row);
}

/**
 * O que veio do leitor USB/câmera é um QR (URL ou token) ou código curto?
 * Leitores "digitam" muito rápido e terminam com Enter: nesse caso o balcão
 * credencia direto em vez de buscar.
 */
export function looksLikeScan(input: string): boolean {
  const s = input.trim();
  if (/^\d{6,8}$/.test(s)) return true;
  if (/^https?:\/\/\S+\/c\/[A-Za-z0-9_-]{8,64}\/?$/.test(s)) return true;
  return /^[A-Za-z0-9_-]{20,64}$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s);
}

/** Agrupamento do lote por empresa, em ordem alfabética (sem empresa vai ao fim). */
export function groupByCompany<T extends { company: string; name: string }>(
  rows: readonly T[],
): { company: string; rows: T[] }[] {
  const map = new Map<string, { company: string; rows: T[] }>();
  for (const r of rows) {
    const label = r.company.trim();
    const key = foldText(label);
    const g = map.get(key) ?? { company: label, rows: [] };
    g.rows.push(r);
    map.set(key, g);
  }
  const groups = [...map.entries()];
  groups.sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "pt-BR")));
  return groups.map(([, g]) => ({
    company: g.company,
    rows: [...g.rows].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  }));
}
