import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@mais/db";
import { checkInRegistration } from "./checkin-core";
import { enrollFace, identifyFace, invalidateFaceCache, removeFace } from "./face-core";
import { kioskConfirm, markPrintFailed } from "./kiosk-core";

/**
 * Totem e biometria contra PostgreSQL real: check-in e etiqueta com toques
 * simultâneos, antifraude de reimpressão, devolução de via que falhou, e
 * cadastro/comparação facial cifrados e isolados por projeto.
 */

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL não definida.");
const db = new PrismaClient({ datasourceUrl: url });
const key = randomBytes(32);
afterAll(() => db.$disconnect());
beforeEach(async () => {
  await db.$executeRawUnsafe(`TRUNCATE TABLE "Workspace", "User", "Job" CASCADE`);
  invalidateFaceCache();
});

const rid = () => randomBytes(4).toString("hex");

async function seed(n = 1) {
  const ws = await db.workspace.create({
    data: { slug: `ws-${rid()}`, name: "Mais Corporativo", status: "ACTIVE" },
  });
  const tenant = await db.tenant.create({
    data: { workspaceId: ws.id, slug: `t-${rid()}`, name: "SIRAN" },
  });
  const project = await db.project.create({
    data: {
      tenantId: tenant.id,
      type: "TRADE_SHOW",
      name: "SIRAN Summit",
      slug: `p-${rid()}`,
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 2 * 86_400_000),
    },
  });
  const kiosk = await db.kioskDevice.create({
    data: {
      tenantId: tenant.id,
      projectId: project.id,
      name: "Totem 1",
      status: "ACTIVE",
      methods: ["FACE", "QR", "LOGIN"],
    },
  });
  const regs = [];
  for (let i = 0; i < n; i++) {
    const person = await db.person.create({
      data: { tenantId: tenant.id, firstName: `Visitante${i}`, lastName: "Teste" },
    });
    regs.push(
      await db.registration.create({
        data: {
          tenantId: tenant.id,
          projectId: project.id,
          personId: person.id,
          role: "ATTENDEE",
          status: "CONFIRMED",
          token: `tok${rid()}${rid()}${i}`,
          shortCode: String(300_000 + i),
        },
      }),
    );
  }
  return {
    scope: { tenantId: tenant.id, projectId: project.id },
    kiosk,
    regs,
    tenantId: tenant.id,
  };
}

const kioskOf = (
  k: { id: string; name: string },
  over: Partial<{ allowReprint: boolean }> = {},
) => ({
  id: k.id,
  name: k.name,
  printEnabled: true,
  printMode: "LABEL" as const,
  allowReprint: false,
  ...over,
});

const confirm = (
  scope: { tenantId: string; projectId: string },
  kiosk: ReturnType<typeof kioskOf>,
  registrationId: string,
  reprintConfirmed = false,
) =>
  kioskConfirm(db, scope, kiosk, {
    registrationId,
    method: "QR",
    wantsPrint: true,
    reprintConfirmed,
    driver: "WEBUSB_ZPL",
    templateId: null,
  });

describe("totem: check-in e etiqueta", () => {
  it("dez toques simultâneos em “Sou eu”: um check-in e UMA etiqueta", async () => {
    const { scope, kiosk, regs } = await seed();
    const reg = regs[0]!;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => confirm(scope, kioskOf(kiosk), reg.id)),
    );
    expect(results.filter((r) => r.checkin.ok && !r.checkin.already)).toHaveLength(1);
    expect(results.filter((r) => r.print)).toHaveLength(1);
    const row = await db.registration.findUniqueOrThrow({ where: { id: reg.id } });
    expect(row.checkedInAt).not.toBeNull();
    expect(row.checkedInBy).toBe("Totem: Totem 1");
    expect(row.printCount).toBe(1);
    expect(await db.badgePrint.count({ where: { registrationId: reg.id, channel: "KIOSK" } })).toBe(
      1,
    );
  });

  it("o check-in do totem é o mesmo do QR da recepção", async () => {
    const { scope, kiosk, regs } = await seed();
    const reg = regs[0]!;
    await checkInRegistration(db, scope, reg.shortCode, "Recepção");
    const r = await confirm(scope, kioskOf(kiosk), reg.id);
    expect(r.checkin).toMatchObject({ ok: true, already: true });
    // Credenciado na recepção, mas sem etiqueta ainda: o totem imprime
    expect(r.print).not.toBeNull();
  });

  it("antifraude: segunda via só com permissão e nova confirmação, uma vez", async () => {
    const { scope, kiosk, regs } = await seed();
    const reg = regs[0]!;
    await confirm(scope, kioskOf(kiosk), reg.id);
    const blocked = await confirm(scope, kioskOf(kiosk), reg.id, true);
    expect(blocked.print).toBeNull();
    expect(blocked.decision).toEqual({ print: false, reason: "ALREADY_PRINTED" });

    const k = kioskOf(kiosk, { allowReprint: true });
    expect((await confirm(scope, k, reg.id, false)).decision).toEqual({
      print: false,
      reason: "REPRINT_NEEDS_CONFIRMATION",
    });
    const second = await confirm(scope, k, reg.id, true);
    expect(second.print).toMatchObject({ reprint: true });
    const third = await confirm(scope, k, reg.id, true);
    expect(third.print).toBeNull();
    const row = await db.registration.findUniqueOrThrow({ where: { id: reg.id } });
    expect(row.printCount).toBe(2);
  });

  it("impressão que falhou devolve a via uma vez só", async () => {
    const { scope, kiosk, regs } = await seed();
    const reg = regs[0]!;
    const r = await confirm(scope, kioskOf(kiosk), reg.id);
    const printId = r.print!.id;
    const twice = await Promise.all([
      markPrintFailed(db, scope, printId, kiosk.id),
      markPrintFailed(db, scope, printId, kiosk.id),
    ]);
    expect(twice.filter(Boolean)).toHaveLength(1);
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).printCount).toBe(0);
    // E dá para tentar de novo
    expect((await confirm(scope, kioskOf(kiosk), reg.id)).print).not.toBeNull();
  });

  it("inscrição cancelada não faz check-in nem imprime", async () => {
    const { scope, kiosk, regs } = await seed();
    await db.registration.update({ where: { id: regs[0]!.id }, data: { status: "CANCELED" } });
    const r = await confirm(scope, kioskOf(kiosk), regs[0]!.id);
    expect(r.checkin.ok).toBe(false);
    expect(r.print).toBeNull();
  });

  it("não alcança inscrição de outro cliente", async () => {
    const a = await seed();
    const b = await seed();
    const r = await confirm(a.scope, kioskOf(a.kiosk), b.regs[0]!.id);
    expect(r.checkin.ok).toBe(false);
    expect(
      (await db.registration.findUniqueOrThrow({ where: { id: b.regs[0]!.id } })).checkedInAt,
    ).toBeNull();
  });
});

// Assinaturas sintéticas: rostos "diferentes" e leituras com pouco ruído
function face(seed: number): number[] {
  let s = seed;
  return Array.from({ length: 128 }, () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s / 4294967296) * 0.2 - 0.1;
  });
}
const noisy = (v: number[], k: number) => v.map((x, i) => x + (((i * 7 + k) % 5) - 2) * 0.004);

describe("biometria", () => {
  it("cadastra cifrado, reconhece no projeto e registra o consentimento", async () => {
    const { scope, regs } = await seed(3);
    const people = await Promise.all(
      regs.map((r) => db.registration.findUniqueOrThrow({ where: { id: r.id } })),
    );
    for (const [i, p] of people.entries()) {
      const base = face(100 + i);
      const r = await enrollFace(db, scope, {
        personId: p.personId,
        descriptors: [noisy(base, 1), noisy(base, 2), noisy(base, 3)],
        consent: true,
        source: "convite",
        key,
      });
      expect(r.ok).toBe(true);
    }
    const row = await db.faceEnrollment.findFirstOrThrow({
      where: { personId: people[1]!.personId },
    });
    // Nada em claro: o vetor gravado é o texto cifrado (v1:…)
    expect(Buffer.from(row.embedding).toString("utf8")).toMatch(/^v1:/);
    expect(row.source).toBe("convite");
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(
      await db.consent.count({
        where: { personId: people[1]!.personId, purpose: "BIOMETRIC", granted: true },
      }),
    ).toBe(1);

    const m = await identifyFace(db, scope, {
      descriptors: [noisy(face(101), 4)],
      threshold: 0.5,
      margin: 0.06,
      key,
    });
    expect(m).toMatchObject({ ok: true, id: regs[1]!.id });
  });

  it("sem consentimento não cadastra; leituras incoerentes também não", async () => {
    const { scope, regs } = await seed();
    const p = await db.registration.findUniqueOrThrow({ where: { id: regs[0]!.id } });
    const no = await enrollFace(db, scope, {
      personId: p.personId,
      descriptors: [face(1)],
      consent: false,
      source: "balcao",
      key,
    });
    expect(no.ok).toBe(false);
    const bad = await enrollFace(db, scope, {
      personId: p.personId,
      descriptors: [face(1), face(999)],
      consent: true,
      source: "balcao",
      key,
    });
    expect(bad.ok).toBe(false);
    expect(await db.faceEnrollment.count()).toBe(0);
  });

  it("refazer a selfie substitui; comparação não vê outro projeto nem cancelados", async () => {
    const a = await seed(1);
    const b = await seed(1);
    const pa = await db.registration.findUniqueOrThrow({ where: { id: a.regs[0]!.id } });
    const pb = await db.registration.findUniqueOrThrow({ where: { id: b.regs[0]!.id } });
    const same = face(7);
    for (const [scope, personId] of [
      [a.scope, pa.personId],
      [b.scope, pb.personId],
    ] as const)
      await enrollFace(db, scope, {
        personId,
        descriptors: [same],
        consent: true,
        source: "balcao",
        key,
      });
    const again = await enrollFace(db, a.scope, {
      personId: pa.personId,
      descriptors: [same],
      consent: true,
      source: "convite",
      key,
    });
    expect(again).toMatchObject({ ok: true, replaced: true });
    expect(await db.faceEnrollment.count({ where: { projectId: a.scope.projectId } })).toBe(1);

    const inA = await identifyFace(db, a.scope, {
      descriptors: [same],
      threshold: 0.5,
      margin: 0.06,
      key,
    });
    expect(inA).toMatchObject({ ok: true, id: a.regs[0]!.id });

    await db.registration.update({ where: { id: a.regs[0]!.id }, data: { status: "CANCELED" } });
    const afterCancel = await identifyFace(db, a.scope, {
      descriptors: [same],
      threshold: 0.5,
      margin: 0.06,
      key,
    });
    expect(afterCancel.ok).toBe(false);
  });

  it("retirar o consentimento apaga na hora", async () => {
    const { scope, regs } = await seed();
    const p = await db.registration.findUniqueOrThrow({ where: { id: regs[0]!.id } });
    await enrollFace(db, scope, {
      personId: p.personId,
      descriptors: [face(3)],
      consent: true,
      source: "convite",
      key,
    });
    expect(await removeFace(db, scope, { personId: p.personId, source: "convite" })).toBe(true);
    expect(await db.faceEnrollment.count()).toBe(0);
    expect(
      await db.consent.count({
        where: { personId: p.personId, purpose: "BIOMETRIC", granted: false },
      }),
    ).toBe(1);
    const m = await identifyFace(db, scope, {
      descriptors: [face(3)],
      threshold: 0.5,
      margin: 0.06,
      key,
    });
    expect(m).toMatchObject({ ok: false, reason: "NO_ENROLLMENTS" });
  });
});
