import { crewNoticeKey, type CrewMessage, type CrewNoticeKind } from "@mais/core/teams";
import { Prisma, type PrismaClient } from "@mais/db";
import { enqueueJob, QUEUES } from "./jobs";
import type { DeliverySendPayload } from "./processor";

/**
 * Mensagens à EQUIPE DE EVENTOS pelo motor de Comunicação (docs/EQUIPES.md).
 *
 * O colaborador pertence ao assinante, não ao cliente: não há `Person` nem
 * inscrição. A entrega leva o destinatário no payload (`recipient`) e usa o
 * canal (SMTP/WhatsApp) do cliente/projeto da escala — mesma fila, janela e
 * idempotência das demais mensagens (`dedupeKey` único por motivo e canal).
 *
 * Quem chama decide SE envia: só com o módulo Comunicação ativo no cliente.
 */

export type CrewRecipient = {
  crewMemberId: string;
  name: string;
  email: string;
  phone: string;
};

export type CrewSendOutcome = {
  channel: "EMAIL" | "WHATSAPP";
  status: "QUEUED" | "DUPLICATE" | "SKIPPED";
};

export async function queueCrewMessage(
  db: PrismaClient,
  input: {
    tenantId: string;
    projectId: string;
    recipient: CrewRecipient;
    kind: CrewNoticeKind;
    /** Entidade do motivo (escala, turno ou aviso) */
    entityId: string;
    /** Diferencia ocorrências do mesmo motivo (ex.: versão da alteração) */
    occurrence?: string;
    message: CrewMessage;
    channels?: ("EMAIL" | "WHATSAPP")[];
  },
): Promise<CrewSendOutcome[]> {
  const out: CrewSendOutcome[] = [];
  const [firstName = "", ...rest] = input.recipient.name.trim().split(/\s+/);
  for (const channel of input.channels ?? (["EMAIL", "WHATSAPP"] as const)) {
    const target = channel === "EMAIL" ? input.recipient.email : input.recipient.phone;
    if (!target) {
      out.push({ channel, status: "SKIPPED" });
      continue;
    }
    try {
      await db.$transaction(async (tx) => {
        const d = await tx.messageDelivery.create({
          data: {
            tenantId: input.tenantId,
            channel,
            recipientName: input.recipient.name,
            target,
            dedupeKey: crewNoticeKey(input.kind, input.entityId, channel, input.occurrence),
            status: "QUEUED",
          },
        });
        const payload: DeliverySendPayload = {
          deliveryId: d.id,
          template: { ...input.message },
          projectId: input.projectId,
          recipient: {
            firstName,
            lastName: rest.join(" "),
            email: input.recipient.email,
            phone: input.recipient.phone,
          },
        };
        await enqueueJob(tx, {
          queue: QUEUES.deliverySend,
          payload,
          uniqueKey: `delivery:${d.id}`,
          maxAttempts: 6,
        });
      });
      out.push({ channel, status: "QUEUED" });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        out.push({ channel, status: "DUPLICATE" });
        continue;
      }
      throw e;
    }
  }
  return out;
}
