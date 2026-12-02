/**
 * Exclusão automática da biometria facial (LGPD): N dias após o fim do
 * projeto (AccreditationSettings.faceRetentionDays), a assinatura cifrada
 * some do banco.
 *
 * A varredura periódica (`face.sweep`) só decide QUAIS projetos venceram e
 * enfileira um job `face.purge` por projeto, com `uniqueKey` — repetir a
 * varredura não duplica o trabalho. O job apaga e registra na auditoria.
 * Vale tanto o prazo gravado em cada cadastro (`expiresAt`) quanto o prazo
 * recalculado com as datas atuais do projeto (evento encurtado também apaga).
 */
import { z } from "zod";
import { faceRetentionExpired, projectFaceDeadline } from "@mais/core/accreditation";
import type { PrismaClient } from "@mais/db";
import { enqueueJob } from "@mais/messaging";
import type { JobHandler, Logger } from "./runner";

export const FACE_PURGE_QUEUE = "face.purge";

const payloadSchema = z.object({ tenantId: z.string(), projectId: z.string() });

/** Projetos com biometria vencida → um job por projeto. Devolve quantos enfileirou. */
export async function sweepFaceEnrollments(db: PrismaClient, now = new Date()): Promise<number> {
  const groups = await db.faceEnrollment.groupBy({
    by: ["tenantId", "projectId"],
    _min: { expiresAt: true, createdAt: true },
  });
  let enqueued = 0;
  for (const g of groups) {
    if (!g.projectId) continue;
    const [project, settings] = await Promise.all([
      db.project.findFirst({
        where: { id: g.projectId, tenantId: g.tenantId },
        select: { startsAt: true, endsAt: true },
      }),
      db.accreditationSettings.findFirst({
        where: { projectId: g.projectId, tenantId: g.tenantId },
        select: { faceRetentionDays: true },
      }),
    ]);
    const byRecord = !!g._min.expiresAt && faceRetentionExpired(g._min.expiresAt, now);
    const deadline = project
      ? projectFaceDeadline({ ...project, retentionDays: settings?.faceRetentionDays ?? 7 })
      : null;
    // Projeto apagado também leva a biometria junto
    const byProject = !project || (!!deadline && faceRetentionExpired(deadline, now));
    if (!byRecord && !byProject) continue;
    await enqueueJob(db, {
      queue: FACE_PURGE_QUEUE,
      payload: { tenantId: g.tenantId, projectId: g.projectId },
      // Um job por projeto por hora, no máximo
      uniqueKey: `face.purge:${g.projectId}:${now.toISOString().slice(0, 13)}`,
      maxAttempts: 5,
    });
    enqueued++;
  }
  return enqueued;
}

/** Apaga a biometria vencida de um projeto. Devolve quantos cadastros saíram. */
export async function purgeProjectFaces(
  db: PrismaClient,
  input: { tenantId: string; projectId: string },
  now = new Date(),
): Promise<number> {
  const [project, settings] = await Promise.all([
    db.project.findFirst({
      where: { id: input.projectId, tenantId: input.tenantId },
      select: { startsAt: true, endsAt: true },
    }),
    db.accreditationSettings.findFirst({
      where: { projectId: input.projectId, tenantId: input.tenantId },
      select: { faceRetentionDays: true },
    }),
  ]);
  const scope = { tenantId: input.tenantId, projectId: input.projectId };
  const deadline = project
    ? projectFaceDeadline({ ...project, retentionDays: settings?.faceRetentionDays ?? 7 })
    : null;
  const projectExpired = !project || (!!deadline && faceRetentionExpired(deadline, now));
  const r = await db.faceEnrollment.deleteMany({
    where: projectExpired ? scope : { ...scope, expiresAt: { lte: now } },
  });
  if (r.count)
    await db.auditLog.create({
      data: {
        action: "face.purge",
        actorType: "SYSTEM",
        actorLabel: "Exclusão automática da biometria",
        tenantId: input.tenantId,
        projectId: input.projectId,
        entityType: "Project",
        entityId: input.projectId,
        data: { count: r.count, by: "retention" },
      },
    });
  return r.count;
}

export function faceJobHandlers(
  db: PrismaClient,
  log: Logger = console,
): Record<string, JobHandler> {
  return {
    [FACE_PURGE_QUEUE]: async (payload) => {
      const p = payloadSchema.parse(payload);
      const n = await purgeProjectFaces(db, p);
      if (n) log.info(`[worker] biometria: ${n} cadastro(s) facial(is) apagado(s) após o prazo.`);
    },
  };
}
