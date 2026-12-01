import { z } from "zod";
import { escapeHtml } from "../messaging/render";

// ---------------------------------------------------------------------------
// Acesso à área do colaborador: código de 6 dígitos + link mágico
// ---------------------------------------------------------------------------

/** Validade do código e do link. */
export const ACCESS_CODE_TTL_MS = 15 * 60_000;
/** Tentativas erradas antes de o código ser invalidado. */
export const MAX_CODE_ATTEMPTS = 5;
/** Sessão do colaborador no celular. */
export const CREW_SESSION_TTL_MS = 30 * 24 * 3_600_000;

export type AccessCodeState = "VALID" | "USED" | "EXPIRED" | "LOCKED";

export function accessCodeState(
  c: { expiresAt: Date; usedAt: Date | null; attempts: number },
  now: Date,
): AccessCodeState {
  if (c.usedAt) return "USED";
  if (c.attempts >= MAX_CODE_ATTEMPTS) return "LOCKED";
  if (c.expiresAt <= now) return "EXPIRED";
  return "VALID";
}

export function makeAccessCode(randomInt: (max: number) => number): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += String(randomInt(10));
  return s;
}

/** Fila do worker que entrega o código (sistema, sempre ativa — não depende de Comunicação). */
export const CREW_ACCESS_QUEUE = "crew.access";

export const crewAccessPayloadSchema = z.object({
  codeId: z.string(),
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  to: z.string(),
  name: z.string(),
  code: z.string(),
  link: z.string(),
  workspaceName: z.string(),
  brandColor: z.string().default("#002042"),
});

export type CrewAccessPayload = z.infer<typeof crewAccessPayloadSchema>;

export function crewAccessWhatsapp(p: CrewAccessPayload): string {
  const first = p.name.split(/\s+/)[0] || p.name;
  return [
    `Olá, ${first}! Seu código de acesso à escala da equipe ${p.workspaceName} é *${p.code}*.`,
    "",
    `Ou toque no link: ${p.link}`,
    "",
    "Vale por 15 minutos. Se não foi você que pediu, ignore esta mensagem.",
  ].join("\n");
}

export function renderCrewAccessEmail(p: CrewAccessPayload): {
  subject: string;
  html: string;
  text: string;
} {
  const first = p.name.split(/\s+/)[0] || p.name;
  const color = /^#[0-9a-f]{6}$/i.test(p.brandColor) ? p.brandColor : "#002042";
  const subject = `${p.code} é o seu código de acesso à escala`;
  const text = [
    `Olá, ${first}!`,
    "",
    `Seu código de acesso à escala da equipe ${p.workspaceName}: ${p.code}`,
    "",
    `Ou abra o link: ${p.link}`,
    "",
    "O código vale por 15 minutos e só pode ser usado uma vez.",
    "Se não foi você que pediu, ignore este e-mail.",
  ].join("\n");
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f6f9;font-family:Arial,Helvetica,sans-serif;color:#0f1c2e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #dfe4ec;border-radius:10px">
<tr><td style="padding:28px 28px 8px;font-size:15px;line-height:1.5">
<p style="margin:0 0 12px">Olá, ${escapeHtml(first)}!</p>
<p style="margin:0 0 20px">Use este código para ver a sua escala na equipe <strong>${escapeHtml(p.workspaceName)}</strong>:</p>
<p style="margin:0 0 20px;font-family:'Courier New',monospace;font-size:32px;letter-spacing:8px;font-weight:700">${escapeHtml(p.code)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(p.link)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Abrir minha escala</a></p>
<p style="margin:0 0 4px;color:#5b6b80;font-size:13px">O código vale por 15 minutos e só pode ser usado uma vez.</p>
<p style="margin:0;color:#5b6b80;font-size:13px">Se não foi você que pediu, ignore este e-mail.</p>
</td></tr><tr><td style="padding:16px 28px 24px"></td></tr></table>
</td></tr></table></body></html>`;
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Notificações da escala (enviadas pelo módulo Comunicação, quando ativo)
// ---------------------------------------------------------------------------

export type CrewNoticeKind =
  "ASSIGNED" | "CHANGED" | "CANCELED" | "REMINDER_DAY" | "REMINDER_HOURS" | "NOTICE";

export type CrewMessage = {
  name: string;
  emailSubject: string;
  emailBody: string;
  whatsappBody: string;
  includeActions: false;
};

/** Texto livre vindo do gestor: remove marcações de campo ({{…}}) para não virar variável. */
const plain = (s: string) => s.replace(/\{\{|\}\}/g, "");

export function crewMessage(
  kind: CrewNoticeKind,
  d: {
    firstName: string;
    projectName: string;
    role: string;
    /** Turnos já descritos ("sáb., 12 de dez. · 08:00–17:00 — Pavilhão A") */
    shifts: readonly string[];
    areaUrl: string;
    hoursBefore?: number;
    notice?: { title: string; body: string };
  },
): CrewMessage {
  const project = plain(d.projectName);
  const role = plain(d.role);
  const list = d.shifts.map((s) => `• ${plain(s)}`).join("\n");
  const hi = `Olá, ${plain(d.firstName)}!`;
  const link = `Veja os detalhes e responda pela sua área: ${d.areaUrl}`;
  const make = (subject: string, lines: string[]): CrewMessage => {
    const body = lines.join("\n");
    return {
      name: `Equipe: ${subject}`.slice(0, 120),
      emailSubject: subject.slice(0, 200),
      emailBody: body,
      whatsappBody: body,
      includeActions: false,
    };
  };
  switch (kind) {
    case "ASSIGNED":
      return make(`Nova escala: ${project}`, [
        hi,
        "",
        `Você foi escalado para **${project}** como ${role}.`,
        "",
        list || "Os turnos serão informados em breve.",
        "",
        "Confirme se pode participar.",
        link,
      ]);
    case "CHANGED":
      return make(`Escala alterada: ${project}`, [
        hi,
        "",
        `Sua escala em **${project}** (${role}) mudou. Confira os turnos:`,
        "",
        list || "Nenhum turno ativo no momento.",
        "",
        "Se algo não fechar, responda pela sua área.",
        link,
      ]);
    case "CANCELED":
      return make(`Escala cancelada: ${project}`, [
        hi,
        "",
        `Sua participação em **${project}** foi cancelada pelo gestor. Obrigado pela disponibilidade.`,
        "",
        d.areaUrl,
      ]);
    case "REMINDER_DAY":
      return make(`Lembrete do turno: ${project}`, [
        hi,
        "",
        `Lembrete do seu turno em **${project}** (${role}):`,
        "",
        list,
        "",
        link,
      ]);
    case "REMINDER_HOURS":
      return make(`Daqui a ${d.hoursBefore ?? 3}h: ${project}`, [
        hi,
        "",
        `Seu turno em **${project}** começa em ${d.hoursBefore ?? 3}h:`,
        "",
        list,
        "",
        link,
      ]);
    case "NOTICE":
      return make(`${plain(d.notice?.title ?? "Aviso")} · ${project}`, [
        hi,
        "",
        `**${plain(d.notice?.title ?? "Aviso")}**`,
        "",
        plain(d.notice?.body ?? ""),
        "",
        link,
      ]);
  }
}

/** Chave de idempotência das mensagens à equipe (MessageDelivery.dedupeKey, por canal). */
export function crewNoticeKey(
  kind: CrewNoticeKind,
  entityId: string,
  channel: "EMAIL" | "WHATSAPP",
  occurrence = "",
): string {
  return `crew.${kind.toLowerCase()}:${entityId}${occurrence ? `:${occurrence}` : ""}:${channel}`;
}
