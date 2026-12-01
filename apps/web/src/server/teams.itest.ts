import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { parseShiftInput } from "@mais/core/teams";
import { PrismaClient } from "@mais/db";
import {
  addAssignment,
  changeAssignmentStatus,
  checkInCrew,
  decideLoan,
  saveBooking,
  saveShift,
  type ProjectScope,
} from "./teams-core";

/**
 * Equipes de eventos contra PostgreSQL real: dupla reserva concorrente da
 * mesma pessoa e do mesmo recurso, empréstimo entre gestores e isolamento
 * entre assinantes.
 */

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL não definida.");
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());
beforeEach(async () => {
  await db.$executeRawUnsafe(`TRUNCATE TABLE "Workspace", "User", "Job" CASCADE`);
});

const rid = () => randomBytes(4).toString("hex");
const SP = "America/Sao_Paulo";
const admin = { userId: "u-admin", authority: "admin" as const };

function at(date: string, start: string, end: string) {
  const r = parseShiftInput({ date, start, end }, SP);
  if (!r.ok) throw new Error(r.error);
  return r.interval;
}

async function seedWorkspace() {
  const ws = await db.workspace.create({
    data: { slug: `ws-${rid()}`, name: "Mais Corporativo", status: "ACTIVE" },
  });
  const scopes: ProjectScope[] = [];
  for (const name of ["Jantar ABIEC", "Feira SIRAN"]) {
    const tenant = await db.tenant.create({
      data: { workspaceId: ws.id, slug: `t-${rid()}`, name },
    });
    const project = await db.project.create({
      data: { tenantId: tenant.id, type: "CORPORATE_EVENT", name, slug: `p-${rid()}` },
    });
    scopes.push({
      workspaceId: ws.id,
      tenantId: tenant.id,
      projectId: project.id,
      timeZone: SP,
      startsAt: null,
      endsAt: null,
    });
  }
  return { ws, scopes: scopes as [ProjectScope, ProjectScope] };
}

async function member(
  workspaceId: string,
  extra: Partial<{ ownerUserId: string; name: string }> = {},
) {
  return db.crewMember.create({
    data: {
      workspaceId,
      name: extra.name ?? "Ana Souza",
      skills: ["Recepção"],
      ownerUserId: extra.ownerUserId,
    },
  });
}

async function assign(scope: ProjectScope, crewMemberId: string) {
  const r = await addAssignment(
    db,
    scope,
    {
      crewMemberId,
      role: "Recepção",
      notes: "",
      checkinCode: `EQ-${rid().toUpperCase().replace(/[01]/g, "Z")}`,
    },
    admin,
  );
  if (!r.ok) throw new Error(r.error);
  return r.assignmentId;
}

describe("dupla reserva", () => {
  it("duas alocações simultâneas da mesma pessoa em projetos diferentes: só uma passa", async () => {
    const { ws, scopes } = await seedWorkspace();
    const ana = await member(ws.id);
    const [a1, a2] = [await assign(scopes[0], ana.id), await assign(scopes[1], ana.id)];
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        saveShift(
          db,
          scopes[i % 2]!,
          {
            assignmentId: i % 2 ? a2 : a1,
            ...at("2026-12-10", `${String(8 + i).padStart(2, "0")}:00`, "20:00"),
            location: "",
            meetingPoint: "",
            notes: "",
          },
          { actor: admin, acknowledgeWarnings: true },
        ),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const failed = results.find((r) => !r.ok);
    expect(failed && !failed.ok && failed.conflicts[0]?.kind).toBe("OVERLAP");
    expect(await db.staffShift.count()).toBe(1);
  });

  it("dez reservas simultâneas do mesmo recurso no mesmo período: uma só", async () => {
    const { ws, scopes } = await seedWorkspace();
    const van = await db.crewResource.create({
      data: { workspaceId: ws.id, name: "Van 01", kind: "VEHICLE" },
    });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        saveBooking(
          db,
          scopes[i % 2]!,
          { resourceId: van.id, ...at("2026-12-10", "07:00", "19:00"), notes: "" },
          admin,
        ),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.resourceBooking.count({ where: { resourceId: van.id } })).toBe(1);
  });

  it("escala recusada libera a pessoa para outro projeto", async () => {
    const { ws, scopes } = await seedWorkspace();
    const ana = await member(ws.id);
    const a1 = await assign(scopes[0], ana.id);
    const a2 = await assign(scopes[1], ana.id);
    const shift = {
      ...at("2026-12-10", "08:00", "17:00"),
      location: "",
      meetingPoint: "",
      notes: "",
    };
    expect(
      (
        await saveShift(
          db,
          scopes[0],
          { assignmentId: a1, ...shift },
          { actor: admin, acknowledgeWarnings: false },
        )
      ).ok,
    ).toBe(true);
    expect(
      (
        await saveShift(
          db,
          scopes[1],
          { assignmentId: a2, ...shift },
          { actor: admin, acknowledgeWarnings: false },
        )
      ).ok,
    ).toBe(false);
    const declined = await changeAssignmentStatus(db, {
      workspaceId: ws.id,
      assignmentId: a1,
      to: "DECLINED",
      actor: "CREW",
      crewMemberId: ana.id,
      now: new Date("2026-12-01T00:00Z"),
    });
    expect(declined.ok).toBe(true);
    expect(
      (
        await saveShift(
          db,
          scopes[1],
          { assignmentId: a2, ...shift },
          { actor: admin, acknowledgeWarnings: false },
        )
      ).ok,
    ).toBe(true);
  });

  it("afastamento bloqueia e alteração de horário pede reconfirmação", async () => {
    const { ws, scopes } = await seedWorkspace();
    const ana = await member(ws.id);
    await db.crewAbsence.create({
      data: {
        workspaceId: ws.id,
        crewMemberId: ana.id,
        kind: "VACATION",
        startDate: new Date("2026-12-15T00:00Z"),
        endDate: new Date("2026-12-20T00:00Z"),
      },
    });
    const a = await assign(scopes[0], ana.id);
    const blocked = await saveShift(
      db,
      scopes[0],
      {
        assignmentId: a,
        ...at("2026-12-16", "08:00", "12:00"),
        location: "",
        meetingPoint: "",
        notes: "",
      },
      { actor: admin, acknowledgeWarnings: true },
    );
    expect(blocked.ok).toBe(false);
    const ok = await saveShift(
      db,
      scopes[0],
      {
        assignmentId: a,
        ...at("2026-12-10", "08:00", "12:00"),
        location: "",
        meetingPoint: "",
        notes: "",
      },
      { actor: admin, acknowledgeWarnings: false },
    );
    expect(ok.ok).toBe(true);
    await db.staffAssignment.update({ where: { id: a }, data: { status: "ACCEPTED" } });
    const moved = await saveShift(
      db,
      scopes[0],
      {
        id: ok.ok ? ok.shiftId : "",
        assignmentId: a,
        ...at("2026-12-10", "09:00", "13:00"),
        location: "",
        meetingPoint: "",
        notes: "",
      },
      { actor: admin, acknowledgeWarnings: false },
    );
    expect(moved.ok && moved.reconfirm).toBe(true);
    expect((await db.staffAssignment.findUniqueOrThrow({ where: { id: a } })).status).toBe(
      "PENDING",
    );
  });
});

describe("empréstimo entre gestores", () => {
  it("gestor só escala pessoa de outro com empréstimo aprovado; aprovar × recusar ao mesmo tempo: uma resposta vale", async () => {
    const { ws, scopes } = await seedWorkspace();
    const ana = await member(ws.id, { ownerUserId: "u-dono" });
    const requester = { userId: "u-req", authority: "manager" as const };
    const owner = { userId: "u-dono", authority: "manager" as const };
    const a = await assign(scopes[0], ana.id);
    const draft = {
      assignmentId: a,
      ...at("2026-12-10", "08:00", "17:00"),
      location: "",
      meetingPoint: "",
      notes: "",
    };

    const denied = await saveShift(db, scopes[0], draft, {
      actor: requester,
      acknowledgeWarnings: true,
    });
    expect(denied.ok).toBe(false);
    expect(!denied.ok && denied.error).toMatch(/empréstimo/);

    const loan = await db.crewLoan.create({
      data: {
        workspaceId: ws.id,
        crewMemberId: ana.id,
        requesterUserId: "u-req",
        ownerUserId: "u-dono",
        startDate: new Date("2026-12-09T00:00Z"),
        endDate: new Date("2026-12-11T00:00Z"),
      },
    });
    // O próprio solicitante não aprova
    expect(
      (
        await decideLoan(db, {
          workspaceId: ws.id,
          loanId: loan.id,
          action: "APPROVE",
          actor: requester,
          note: "",
          now: new Date(),
        })
      ).ok,
    ).toBe(false);

    const [r1, r2] = await Promise.all([
      decideLoan(db, {
        workspaceId: ws.id,
        loanId: loan.id,
        action: "APPROVE",
        actor: owner,
        note: "",
        now: new Date(),
      }),
      decideLoan(db, {
        workspaceId: ws.id,
        loanId: loan.id,
        action: "REJECT",
        actor: owner,
        note: "",
        now: new Date(),
      }),
    ]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    const final = await db.crewLoan.findUniqueOrThrow({ where: { id: loan.id } });
    if (final.status === "APPROVED")
      expect(
        (await saveShift(db, scopes[0], draft, { actor: requester, acknowledgeWarnings: true })).ok,
      ).toBe(true);
    else expect(final.status).toBe("REJECTED");
  });

  it("um assinante não responde empréstimo de outro", async () => {
    const a = await seedWorkspace();
    const b = await seedWorkspace();
    const ana = await member(a.ws.id, { ownerUserId: "u-dono" });
    const loan = await db.crewLoan.create({
      data: {
        workspaceId: a.ws.id,
        crewMemberId: ana.id,
        requesterUserId: "u-req",
        ownerUserId: "u-dono",
        startDate: new Date("2026-12-09T00:00Z"),
        endDate: new Date("2026-12-11T00:00Z"),
      },
    });
    const r = await decideLoan(db, {
      workspaceId: b.ws.id,
      loanId: loan.id,
      action: "APPROVE",
      actor: admin,
      note: "",
      now: new Date(),
    });
    expect(r.ok).toBe(false);
    // E não escala a equipe de outro assinante
    const other = await addAssignment(
      db,
      b.scopes[0],
      { crewMemberId: ana.id, role: "X", notes: "", checkinCode: "EQ-ZZZZZZZZ" },
      admin,
    );
    expect(other.ok).toBe(false);
  });
});

describe("check-in da equipe", () => {
  it("leituras simultâneas do QR registram uma chegada só", async () => {
    const { ws, scopes } = await seedWorkspace();
    const ana = await member(ws.id);
    const aId = await assign(scopes[0], ana.id);
    await saveShift(
      db,
      scopes[0],
      {
        assignmentId: aId,
        ...at("2026-12-10", "08:00", "17:00"),
        location: "",
        meetingPoint: "",
        notes: "",
      },
      { actor: admin, acknowledgeWarnings: true },
    );
    const code = (await db.staffAssignment.findUniqueOrThrow({ where: { id: aId } })).checkinCode;
    const now = new Date("2026-12-10T10:50Z");
    const results = await Promise.all(
      Array.from({ length: 5 }, () => checkInCrew(db, scopes[0], code, "Balcão 1", now)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    // Em outro projeto o crachá não vale
    expect((await checkInCrew(db, scopes[1], code, "Balcão 2", now)).ok).toBe(false);
    const out = await checkInCrew(db, scopes[0], code, "Balcão 1", new Date("2026-12-10T20:05Z"));
    expect(out.ok && out.action).toBe("CHECK_OUT");
  });
});
