import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { ModuleKey } from "@mais/db";
import { processDeliverySend } from "../../../packages/messaging/src/processor";
import {
  FakeOutbox,
  resetDb,
  seedEvent,
  testDb,
  testDeps,
} from "../../../packages/messaging/src/testing/fixtures";
import { crewJobHandlers, sweepCrewReminders } from "./crew";

/**
 * Equipes de eventos no worker: lembretes só com Comunicação ativa, uma vez
 * por turno, e a entrega à equipe (sem Person) renderizada com a marca do cliente.
 */

const db = testDb();
afterAll(() => db.$disconnect());
beforeEach(() => resetDb(db));

const H = 3_600_000;

async function setup(modules: ModuleKey[]) {
  const seed = await seedEvent(db, 0);
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: seed.tenantId } });
  const plan = await db.plan.upsert({
    where: { code: "teste-equipes" },
    create: {
      code: "teste-equipes",
      name: "Teste",
      priceCents: 0,
      modules: ["COMMUNICATION", "EVENT_TEAMS"],
    },
    update: { modules: ["COMMUNICATION", "EVENT_TEAMS"] },
  });
  await db.subscription.create({
    data: { workspaceId: tenant.workspaceId, planId: plan.id, status: "ACTIVE" },
  });
  for (const module of modules)
    await db.tenantModule.create({ data: { tenantId: tenant.id, module } });
  await db.projectFeatureToggle.create({
    data: { projectId: seed.projectId, feature: "STAFFING" },
  });
  const member = await db.crewMember.create({
    data: {
      workspaceId: tenant.workspaceId,
      name: "Ana Souza",
      email: "ana@equipe.test",
      emailNorm: "ana@equipe.test",
      phone: "5511988887777",
      skills: [],
    },
  });
  const a = await db.staffAssignment.create({
    data: {
      tenantId: tenant.id,
      workspaceId: tenant.workspaceId,
      projectId: seed.projectId,
      crewMemberId: member.id,
      role: "Recepção",
      status: "ACCEPTED",
      checkinCode: "EQ-ABCDEFGH",
    },
  });
  return { tenant, seed, member, a };
}

async function shift(s: Awaited<ReturnType<typeof setup>>, startsAt: Date) {
  return db.staffShift.create({
    data: {
      tenantId: s.tenant.id,
      workspaceId: s.tenant.workspaceId,
      projectId: s.seed.projectId,
      assignmentId: s.a.id,
      crewMemberId: s.member.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 8 * H),
      location: "Pavilhão A",
      createdAt: new Date(startsAt.getTime() - 10 * 24 * H),
    },
  });
}

describe("lembretes de turno", () => {
  it("com Comunicação: D-1 enfileirado uma vez por canal; repetir a varredura não duplica", async () => {
    const s = await setup(["COMMUNICATION", "EVENT_TEAMS"]);
    const now = new Date("2026-12-09T12:00:00Z");
    const sh = await shift(s, new Date(now.getTime() + 23 * H));
    expect(await sweepCrewReminders(db, now)).toBe(2);
    expect(await sweepCrewReminders(db, now)).toBe(0);
    const deliveries = await db.messageDelivery.findMany({ where: { tenantId: s.tenant.id } });
    expect(deliveries.map((d) => d.dedupeKey).sort()).toEqual([
      `crew.reminder_day:${sh.id}:EMAIL`,
      `crew.reminder_day:${sh.id}:WHATSAPP`,
    ]);
    expect(
      (await db.staffShift.findUniqueOrThrow({ where: { id: sh.id } })).remindedDayAt,
    ).not.toBeNull();

    // A entrega (sem Person) sai com o nome e o projeto renderizados
    const outbox = new FakeOutbox();
    const email = deliveries.find((d) => d.channel === "EMAIL")!;
    const job = await db.job.findFirstOrThrow({ where: { uniqueKey: `delivery:${email.id}` } });
    await processDeliverySend(db, job.payload as never, testDeps(outbox, now));
    expect(outbox.sent).toHaveLength(1);
    expect(outbox.sent[0]!.to).toBe("ana@equipe.test");
    expect(outbox.sent[0]!.text).toContain("Ana");
    expect(outbox.sent[0]!.subject).toContain("Jantar ABIEC 2026");
  });

  it("sem Comunicação: nada é enviado, mas o lembrete daquele momento é marcado", async () => {
    const s = await setup(["EVENT_TEAMS"]);
    const now = new Date("2026-12-09T12:00:00Z");
    const sh = await shift(s, new Date(now.getTime() + 2 * H));
    expect(await sweepCrewReminders(db, now)).toBe(0);
    expect(await db.messageDelivery.count()).toBe(0);
    const after = await db.staffShift.findUniqueOrThrow({ where: { id: sh.id } });
    expect(after.remindedHourAt).not.toBeNull();
    expect(after.remindedDayAt).not.toBeNull();
  });
});

describe("código de acesso", () => {
  it("só envia código válido, sempre para o contato do cadastro", async () => {
    const s = await setup(["EVENT_TEAMS"]);
    const sent: string[] = [];
    const handlers = crewJobHandlers(db, {
      email: async (m) => void sent.push(`email:${m.to}`),
      whatsapp: async (to) => void sent.push(`wa:${to}`),
      log: { info: () => {}, warn: () => {}, error: () => {} },
    });
    const valid = await db.crewAccessCode.create({
      data: {
        workspaceId: s.tenant.workspaceId,
        crewMemberId: s.member.id,
        codeHash: "x",
        linkHash: "h1",
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    const used = await db.crewAccessCode.create({
      data: {
        workspaceId: s.tenant.workspaceId,
        crewMemberId: s.member.id,
        codeHash: "x",
        linkHash: "h2",
        expiresAt: new Date(Date.now() + 10 * 60_000),
        usedAt: new Date(),
      },
    });
    const payload = (codeId: string, channel: "EMAIL" | "WHATSAPP") => ({
      codeId,
      channel,
      to: "outro@invasor.test",
      name: "Ana Souza",
      code: "123456",
      link: "https://x/escala/acesso/abc",
      workspaceName: "Mais Corporativo",
    });
    await handlers["crew.access"]!(payload(valid.id, "EMAIL"), {} as never);
    await handlers["crew.access"]!(payload(valid.id, "WHATSAPP"), {} as never);
    await handlers["crew.access"]!(payload(used.id, "EMAIL"), {} as never);
    expect(sent).toEqual(["email:ana@equipe.test", "wa:5511988887777"]);
  });
});
