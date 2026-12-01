import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb, seedEvent, testDb } from "../../../packages/messaging/src/testing/fixtures";
import { FACE_PURGE_QUEUE, faceJobHandlers, sweepFaceEnrollments } from "./face-purge";

/**
 * Exclusão automática da biometria contra PostgreSQL real: varredura que
 * enfileira com uniqueKey (sem duplicar) e job que apaga e audita.
 */

const db = testDb();
afterAll(() => db.$disconnect());
beforeEach(async () => {
  await resetDb(db);
  await db.$executeRawUnsafe(`TRUNCATE TABLE "AuditLog" CASCADE`);
});

const DAY = 86_400_000;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

async function enroll(
  seed: { tenantId: string; projectId: string },
  regId: string,
  expiresAt: Date,
) {
  const reg = await db.registration.findUniqueOrThrow({ where: { id: regId } });
  return db.faceEnrollment.create({
    data: {
      tenantId: seed.tenantId,
      projectId: seed.projectId,
      personId: reg.personId,
      embedding: Buffer.from("cifrado"),
      model: "teste",
      consentId: "c1",
      expiresAt,
    },
  });
}

describe("exclusão automática da biometria", () => {
  it("projeto encerrado há mais que o prazo: enfileira uma vez e apaga tudo", async () => {
    const now = new Date();
    const seed = await seedEvent(db, 2);
    await db.project.update({
      where: { id: seed.projectId },
      data: {
        startsAt: new Date(now.getTime() - 20 * DAY),
        endsAt: new Date(now.getTime() - 19 * DAY),
      },
    });
    await db.accreditationSettings.create({
      data: { projectId: seed.projectId, tenantId: seed.tenantId, faceRetentionDays: 7 },
    });
    // expiresAt antigo ainda "no futuro" (prazo maior gravado no cadastro), mas o projeto venceu
    for (const id of seed.registrationIds)
      await enroll(seed, id, new Date(now.getTime() + 30 * DAY));

    expect(await sweepFaceEnrollments(db, now)).toBe(1);
    expect(await sweepFaceEnrollments(db, now)).toBe(1); // mesma janela: mesmo job
    const jobs = await db.job.findMany({ where: { queue: FACE_PURGE_QUEUE } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.uniqueKey).toContain(seed.projectId);

    await faceJobHandlers(db, quiet)[FACE_PURGE_QUEUE]!(jobs[0]!.payload, {
      id: jobs[0]!.id,
      queue: FACE_PURGE_QUEUE,
      payload: jobs[0]!.payload,
      attempts: 1,
      maxAttempts: 5,
    });
    expect(await db.faceEnrollment.count({ where: { projectId: seed.projectId } })).toBe(0);
    const log = await db.auditLog.findFirst({ where: { action: "face.purge" } });
    expect(log?.data).toMatchObject({ count: 2, by: "retention" });
  });

  it("projeto ainda no prazo: nada acontece", async () => {
    const now = new Date();
    const seed = await seedEvent(db, 1);
    await db.project.update({
      where: { id: seed.projectId },
      data: { startsAt: new Date(now.getTime() - 2 * DAY), endsAt: new Date(now.getTime() - DAY) },
    });
    await enroll(seed, seed.registrationIds[0]!, new Date(now.getTime() + 6 * DAY));
    expect(await sweepFaceEnrollments(db, now)).toBe(0);
    expect(await db.faceEnrollment.count()).toBe(1);
  });

  it("cadastro vencido apaga só ele quando o projeto não tem datas", async () => {
    const now = new Date();
    const seed = await seedEvent(db, 2);
    await db.project.update({
      where: { id: seed.projectId },
      data: { startsAt: null, endsAt: null },
    });
    await enroll(seed, seed.registrationIds[0]!, new Date(now.getTime() - DAY));
    await enroll(seed, seed.registrationIds[1]!, new Date(now.getTime() + 6 * DAY));
    expect(await sweepFaceEnrollments(db, now)).toBe(1);
    const job = await db.job.findFirstOrThrow({ where: { queue: FACE_PURGE_QUEUE } });
    await faceJobHandlers(db, quiet)[FACE_PURGE_QUEUE]!(job.payload, {
      id: job.id,
      queue: job.queue,
      payload: job.payload,
      attempts: 1,
      maxAttempts: 5,
    });
    expect(await db.faceEnrollment.count()).toBe(1);
  });
});
