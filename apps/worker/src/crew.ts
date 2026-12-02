/**
 * Equipes de eventos no worker (docs/EQUIPES.md):
 *
 *  • fila `crew.access`: entrega o código de acesso à área do colaborador por
 *    e-mail (SMTP global) ou WhatsApp (instância global). É mensagem de
 *    SISTEMA — funciona sem o módulo Comunicação. Antes de enviar, confere se
 *    o código ainda vale (usado, expirado ou bloqueado não sai);
 *  • tarefa `crew.reminders`: lembretes D-1 e H-x dos turnos confirmados, só
 *    quando o cliente do projeto tem Equipes de eventos E Comunicação ativos e
 *    o projeto tem a escala ligada. Cada turno é lembrado uma vez por tipo
 *    (colunas remindedDayAt/remindedHourAt + dedupeKey da entrega).
 */
import {
  activeTenantModules,
  enabledProjectFeatures,
  workspaceModules,
  type ModuleKey,
} from "@mais/core";
import {
  accessCodeState,
  CREW_ACCESS_QUEUE,
  crewAccessPayloadSchema,
  crewAccessWhatsapp,
  crewMessage,
  describeShift,
  reminderDecision,
  REMINDER_LOOKAHEAD_MS,
  renderCrewAccessEmail,
  staffingSettings,
} from "@mais/core/teams";
import type { PrismaClient } from "@mais/db";
import {
  appUrl,
  globalChannel,
  ProviderError,
  queueCrewMessage,
  realProviders,
  type ProviderFactory,
} from "@mais/messaging";
import { globalSmtpSender, type SendEmail } from "./auth-email";
import type { JobHandler, Logger } from "./runner";

export type SendWhatsapp = (to: string, text: string, idempotencyKey: string) => Promise<void>;

/** WhatsApp pela instância global (EVOLUTION_* do .env). */
export function globalWhatsappSender(providers: ProviderFactory = realProviders): SendWhatsapp {
  return async (to, text, idempotencyKey) => {
    const channel = globalChannel("WHATSAPP");
    if (!channel || channel.kind !== "WHATSAPP")
      throw new Error("WhatsApp global não configurado (EVOLUTION_* vazio).");
    await providers.whatsapp(channel).sendText(to, text, { idempotencyKey });
  };
}

export function crewJobHandlers(
  db: PrismaClient,
  opts: { email?: SendEmail; whatsapp?: SendWhatsapp; log?: Logger; now?: () => Date } = {},
): Record<string, JobHandler> {
  const email = opts.email ?? globalSmtpSender();
  const whatsapp = opts.whatsapp ?? globalWhatsappSender();
  const log = opts.log ?? console;
  const now = opts.now ?? (() => new Date());
  return {
    [CREW_ACCESS_QUEUE]: async (raw) => {
      const payload = crewAccessPayloadSchema.parse(raw);
      const code = await db.crewAccessCode.findUnique({
        where: { id: payload.codeId },
        include: { crewMember: { select: { email: true, phone: true, active: true } } },
      });
      if (!code || accessCodeState(code, now()) !== "VALID" || !code.crewMember.active) {
        log.info(`[worker] crew.access: código ${payload.codeId} não vale mais; descartado.`);
        return;
      }
      // Sempre para o contato do cadastro (nunca para outro endereço do payload)
      try {
        if (payload.channel === "EMAIL") {
          if (!code.crewMember.email) return;
          const r = renderCrewAccessEmail(payload);
          await email({
            from: "",
            fromName: payload.workspaceName,
            to: code.crewMember.email,
            subject: r.subject,
            html: r.html,
            text: r.text,
            headers: { "Auto-Submitted": "auto-generated" },
          });
        } else {
          if (!code.crewMember.phone) return;
          await whatsapp(code.crewMember.phone, crewAccessWhatsapp(payload), payload.codeId);
        }
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "RECIPIENT") {
          log.warn(`[worker] crew.access: destinatário recusado: ${e.message}`);
          return;
        }
        throw e;
      }
    },
  };
}

/** Módulos ativos do cliente agora (mesma regra do app web, em @mais/core). */
async function tenantModules(db: PrismaClient, tenantId: string): Promise<Set<ModuleKey>> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      modules: true,
      workspace: { select: { subscription: { include: { plan: true } } } },
    },
  });
  const sub = tenant?.workspace.subscription;
  if (!tenant || !sub || sub.status === "CANCELED") return new Set();
  return activeTenantModules(tenant.modules, workspaceModules(sub.plan.modules, sub.extraModules));
}

/** Varre os turnos das próximas horas e enfileira os lembretes vencidos. */
export async function sweepCrewReminders(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<number> {
  const shifts = await db.staffShift.findMany({
    where: {
      canceledAt: null,
      startsAt: { gt: now, lte: new Date(now.getTime() + REMINDER_LOOKAHEAD_MS) },
      OR: [{ remindedDayAt: null }, { remindedHourAt: null }],
      assignment: { status: "ACCEPTED" },
    },
    include: {
      crewMember: { select: { id: true, name: true, email: true, phone: true, active: true } },
      assignment: {
        select: {
          role: true,
          project: {
            select: {
              id: true,
              name: true,
              timezone: true,
              settings: true,
              archivedAt: true,
              features: true,
              tenant: {
                select: { id: true, timezone: true, workspace: { select: { slug: true } } },
              },
            },
          },
        },
      },
    },
    orderBy: { startsAt: "asc" },
    take: 500,
  });
  const modulesCache = new Map<string, Set<ModuleKey>>();
  let queued = 0;
  for (const s of shifts) {
    const project = s.assignment.project;
    const settings = staffingSettings(project.settings);
    const decision = reminderDecision(s, settings, now);
    if (!decision.mark.length) continue;

    const tenantId = project.tenant.id;
    let modules = modulesCache.get(tenantId);
    if (!modules) {
      modules = await tenantModules(db, tenantId);
      modulesCache.set(tenantId, modules);
    }
    const enabled =
      !project.archivedAt &&
      s.crewMember.active &&
      modules.has("EVENT_TEAMS") &&
      modules.has("COMMUNICATION") &&
      enabledProjectFeatures(project.features, modules).has("STAFFING");

    if (enabled && decision.send) {
      const tz = project.timezone || project.tenant.timezone;
      const where = [s.location, s.meetingPoint && `encontro: ${s.meetingPoint}`]
        .filter(Boolean)
        .join(" · ");
      const kind = decision.send === "DAY" ? "REMINDER_DAY" : "REMINDER_HOURS";
      const r = await queueCrewMessage(db, {
        tenantId,
        projectId: project.id,
        recipient: { crewMemberId: s.crewMember.id, ...s.crewMember },
        kind,
        entityId: s.id,
        message: crewMessage(kind, {
          firstName: s.crewMember.name.split(/\s+/)[0] ?? "",
          projectName: project.name,
          role: s.assignment.role,
          shifts: [`${describeShift(s, tz)}${where ? ` — ${where}` : ""}`],
          areaUrl: `${appUrl()}/escala/${project.tenant.workspace.slug}`,
          hoursBefore: settings.reminderHoursBefore,
        }),
      });
      queued += r.filter((x) => x.status === "QUEUED").length;
    }
    // Marca mesmo sem Comunicação: o lembrete daquele momento não volta atrasado
    await db.staffShift.updateMany({
      where: { id: s.id },
      data: {
        ...(decision.mark.includes("DAY") ? { remindedDayAt: now } : {}),
        ...(decision.mark.includes("HOURS") ? { remindedHourAt: now } : {}),
      },
    });
  }
  return queued;
}
