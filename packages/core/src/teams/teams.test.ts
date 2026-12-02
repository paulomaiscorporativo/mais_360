import { describe, expect, it } from "vitest";
import { crewAuthority, crewManagerDesignationProblem } from "../access/crew";
import {
  accessCodeState,
  allocationProblem,
  assignmentTransitionProblem,
  availabilityFor,
  blockingConflicts,
  bucketByDay,
  crewMessage,
  crewNoticeKey,
  hoursByMember,
  loanActionProblem,
  loanRequestProblem,
  localDateSpan,
  makeAccessCode,
  makeCheckinCode,
  monthGrid,
  nextCheckinAction,
  normalizeSkills,
  overlaps,
  parseCrewScan,
  parseShiftInput,
  pickShiftForCheckin,
  reminderDecision,
  resourceConflicts,
  shiftConflicts,
  shiftMonth,
  shiftOccupies,
  staffingSettings,
  statusAfterScheduleChange,
  warningConflicts,
  type ExistingShift,
} from "./index";

const SP = "America/Sao_Paulo";
const LIS = "Europe/Lisbon";
const iv = (a: string, b: string) => ({ startsAt: new Date(a), endsAt: new Date(b) });

function shiftAt(date: string, start: string, end: string, tz = SP) {
  const r = parseShiftInput({ date, start, end }, tz);
  if (!r.ok) throw new Error(r.error);
  return r.interval;
}

describe("tempo da escala", () => {
  it("sobreposição é estrita: encostar não conflita", () => {
    expect(
      overlaps(
        iv("2026-12-10T11:00Z", "2026-12-10T20:00Z"),
        iv("2026-12-10T20:00Z", "2026-12-10T23:00Z"),
      ),
    ).toBe(false);
    expect(
      overlaps(
        iv("2026-12-10T11:00Z", "2026-12-10T20:00Z"),
        iv("2026-12-10T19:59Z", "2026-12-10T23:00Z"),
      ),
    ).toBe(true);
  });

  it("interpreta data e horário no fuso do projeto", () => {
    const s = shiftAt("2026-12-10", "08:00", "17:00");
    expect(s.startsAt.toISOString()).toBe("2026-12-10T11:00:00.000Z");
    expect(s.endsAt.toISOString()).toBe("2026-12-10T20:00:00.000Z");
    const l = shiftAt("2026-12-10", "08:00", "17:00", LIS);
    expect(l.startsAt.toISOString()).toBe("2026-12-10T08:00:00.000Z");
  });

  it("fim antes do início vira a noite", () => {
    const s = shiftAt("2026-12-10", "22:00", "06:00");
    expect(s.endsAt.toISOString()).toBe("2026-12-11T09:00:00.000Z");
    expect(localDateSpan(s, SP)).toEqual({ first: "2026-12-10", last: "2026-12-11" });
  });

  it("turno até a meia-noite não toca o dia seguinte", () => {
    const s = shiftAt("2026-12-10", "18:00", "00:00");
    expect(localDateSpan(s, SP)).toEqual({ first: "2026-12-10", last: "2026-12-10" });
  });

  it("recusa entrada inválida", () => {
    expect(parseShiftInput({ date: "2026-02-30", start: "08:00", end: "10:00" }, SP).ok).toBe(
      false,
    );
    expect(parseShiftInput({ date: "2026-12-10", start: "8h", end: "10:00" }, SP).ok).toBe(false);
  });
});

const member = { name: "Ana Souza", active: true, archived: false, kind: "FREELANCER" as const };

describe("conflitos de escala", () => {
  const other: ExistingShift = {
    id: "s1",
    projectId: "p-outro",
    projectName: "Feira SIRAN",
    ...shiftAt("2026-12-10", "08:00", "17:00"),
  };

  it("bloqueia a mesma pessoa em turnos sobrepostos em projetos diferentes", () => {
    const c = shiftConflicts({
      shift: { projectId: "p1", ...shiftAt("2026-12-10", "16:00", "22:00") },
      timeZone: SP,
      member,
      otherShifts: [other],
      absences: [],
    });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: "OVERLAP", severity: "block", ref: "s1" });
    expect(c[0]!.message).toContain("Feira SIRAN");
  });

  it("compara instantes, não horários de parede: fusos diferentes também conflitam", () => {
    // 08:00–17:00 em São Paulo = 11:00–20:00 UTC; 19:00 em Lisboa = 19:00 UTC
    const c = shiftConflicts({
      shift: { projectId: "p1", ...shiftAt("2026-12-10", "19:00", "23:00", LIS) },
      timeZone: LIS,
      member,
      otherShifts: [other],
      absences: [],
    });
    expect(blockingConflicts(c).map((x) => x.kind)).toEqual(["OVERLAP"]);
  });

  it("ignora o próprio turno ao editar", () => {
    const c = shiftConflicts({
      shift: { id: "s1", projectId: "p-outro", ...shiftAt("2026-12-10", "09:00", "17:00") },
      timeZone: SP,
      member,
      otherShifts: [other],
      absences: [],
    });
    expect(c).toEqual([]);
  });

  it("férias e atestado bloqueiam; folga só avisa", () => {
    const shift = { projectId: "p1", ...shiftAt("2026-12-20", "08:00", "12:00") };
    const vac = shiftConflicts({
      shift,
      timeZone: SP,
      member,
      otherShifts: [],
      absences: [{ kind: "VACATION", startDate: "2026-12-15", endDate: "2026-12-20" }],
    });
    expect(vac[0]).toMatchObject({ kind: "ABSENCE", severity: "block" });
    expect(vac[0]!.message).toContain("de 15/12 a 20/12");
    const off = shiftConflicts({
      shift,
      timeZone: SP,
      member,
      otherShifts: [],
      absences: [{ kind: "DAY_OFF", startDate: "2026-12-20", endDate: "2026-12-20" }],
    });
    expect(off[0]).toMatchObject({ kind: "ABSENCE", severity: "warn" });
  });

  it("afastamento usa o dia LOCAL do turno (madrugada em UTC é outro dia)", () => {
    // 22:00–23:30 de 14/12 em São Paulo é 01:00 UTC de 15/12; férias começam em 15/12
    const c = shiftConflicts({
      shift: { projectId: "p1", ...shiftAt("2026-12-14", "22:00", "23:30") },
      timeZone: SP,
      member,
      otherShifts: [],
      absences: [{ kind: "VACATION", startDate: "2026-12-15", endDate: "2026-12-20" }],
    });
    expect(c).toEqual([]);
  });

  it("colaborador inativo ou removido é bloqueado", () => {
    const shift = { projectId: "p1", ...shiftAt("2026-12-10", "08:00", "12:00") };
    expect(
      shiftConflicts({
        shift,
        timeZone: SP,
        member: { ...member, active: false },
        otherShifts: [],
        absences: [],
      })[0],
    ).toMatchObject({ kind: "INACTIVE", severity: "block" });
    expect(
      shiftConflicts({
        shift,
        timeZone: SP,
        member: { ...member, archived: true },
        otherShifts: [],
        absences: [],
      })[0],
    ).toMatchObject({ kind: "ARCHIVED", severity: "block" });
  });

  it("avisa descanso curto entre jornadas só para colaborador fixo, e turno longo", () => {
    const shift = { projectId: "p1", ...shiftAt("2026-12-11", "02:00", "15:00") };
    const fixo = shiftConflicts({
      shift,
      timeZone: SP,
      member: { ...member, kind: "EMPLOYEE" },
      otherShifts: [other],
      absences: [],
    });
    expect(
      warningConflicts(fixo)
        .map((x) => x.kind)
        .sort(),
    ).toEqual(["LONG_SHIFT", "REST"]);
    expect(blockingConflicts(fixo)).toEqual([]);
    const free = shiftConflicts({
      shift,
      timeZone: SP,
      member,
      otherShifts: [other],
      absences: [],
    });
    expect(free.map((x) => x.kind)).toEqual(["LONG_SHIFT"]);
  });

  it("só turnos de escala pendente ou confirmada ocupam a pessoa", () => {
    expect(shiftOccupies({ canceledAt: null, assignmentStatus: "PENDING" })).toBe(true);
    expect(shiftOccupies({ canceledAt: null, assignmentStatus: "DECLINED" })).toBe(false);
    expect(shiftOccupies({ canceledAt: new Date(), assignmentStatus: "ACCEPTED" })).toBe(false);
  });

  it("disponibilidade resume afastamento, ocupação e inatividade", () => {
    const period = shiftAt("2026-12-10", "10:00", "12:00");
    const base = { period, timeZone: SP, member, shifts: [], absences: [] };
    expect(availabilityFor(base)).toBe("AVAILABLE");
    expect(availabilityFor({ ...base, shifts: [other] })).toBe("BUSY");
    expect(
      availabilityFor({
        ...base,
        absences: [{ kind: "OTHER", startDate: "2026-12-10", endDate: "2026-12-10" }],
      }),
    ).toBe("ABSENT");
    expect(availabilityFor({ ...base, member: { ...member, active: false } })).toBe("INACTIVE");
  });
});

describe("conflitos de recurso", () => {
  const booking = shiftAt("2026-12-10", "07:00", "19:00");
  it("bloqueia recurso já reservado e recurso em manutenção", () => {
    const c = resourceConflicts({
      booking,
      timeZone: SP,
      resource: { name: "Van 01", status: "MAINTENANCE" },
      otherBookings: [
        { id: "b1", projectName: "Jantar ABIEC", ...shiftAt("2026-12-10", "18:00", "23:00") },
      ],
    });
    expect(c.map((x) => x.kind)).toEqual(["RESOURCE_UNAVAILABLE", "RESOURCE_OVERLAP"]);
    expect(c.every((x) => x.severity === "block")).toBe(true);
  });
  it("reserva em sequência não conflita", () => {
    expect(
      resourceConflicts({
        booking,
        timeZone: SP,
        resource: { name: "Van 01", status: "AVAILABLE" },
        otherBookings: [{ id: "b1", projectName: "X", ...shiftAt("2026-12-10", "19:00", "23:00") }],
      }),
    ).toEqual([]);
  });
});

describe("situação da escala", () => {
  const now = new Date("2026-12-09T12:00Z");
  const later = new Date("2026-12-10T20:00Z");
  it("colaborador aceita ou recusa enquanto a escala está aberta", () => {
    const base = { actor: "CREW" as const, lastShiftEndsAt: later, now };
    expect(assignmentTransitionProblem({ ...base, from: "PENDING", to: "ACCEPTED" })).toBeNull();
    expect(assignmentTransitionProblem({ ...base, from: "ACCEPTED", to: "DECLINED" })).toBeNull();
    expect(assignmentTransitionProblem({ ...base, from: "CANCELED", to: "ACCEPTED" })).toMatch(
      /retirado/,
    );
    expect(assignmentTransitionProblem({ ...base, from: "DECLINED", to: "ACCEPTED" })).toMatch(
      /recusou/,
    );
    expect(assignmentTransitionProblem({ ...base, from: "PENDING", to: "CANCELED" })).toMatch(
      /inválida/,
    );
    expect(
      assignmentTransitionProblem({
        ...base,
        from: "PENDING",
        to: "ACCEPTED",
        now: new Date("2026-12-11T00:00Z"),
      }),
    ).toMatch(/terminou/);
  });
  it("gestor segue a tabela de transições", () => {
    const base = { actor: "MANAGER" as const, lastShiftEndsAt: null, now };
    expect(assignmentTransitionProblem({ ...base, from: "CANCELED", to: "PENDING" })).toBeNull();
    expect(
      assignmentTransitionProblem({ ...base, from: "CANCELED", to: "ACCEPTED" }),
    ).not.toBeNull();
    expect(assignmentTransitionProblem({ ...base, from: "PENDING", to: "ACCEPTED" })).toBeNull();
  });
  it("mudança de turno pede reconfirmação de quem já aceitou", () => {
    expect(statusAfterScheduleChange("ACCEPTED")).toBe("PENDING");
    expect(statusAfterScheduleChange("DECLINED")).toBe("DECLINED");
  });
});

describe("empréstimo entre gestores", () => {
  const loan = { status: "PENDING" as const, requesterUserId: "u-req", ownerUserId: "u-dono" };
  it("só o dono ou um admin aprova; aprovado não volta a ser respondido", () => {
    expect(
      loanActionProblem({
        loan,
        action: "APPROVE",
        actor: { userId: "u-dono", authority: "manager" },
      }),
    ).toBeNull();
    expect(
      loanActionProblem({
        loan,
        action: "APPROVE",
        actor: { userId: "u-req", authority: "manager" },
      }),
    ).toMatch(/gestor responsável/);
    expect(
      loanActionProblem({ loan, action: "REJECT", actor: { userId: "x", authority: "admin" } }),
    ).toBeNull();
    expect(
      loanActionProblem({
        loan: { ...loan, status: "APPROVED" },
        action: "APPROVE",
        actor: { userId: "u-dono", authority: "manager" },
      }),
    ).toMatch(/respondido/);
  });
  it("quem pediu cancela; terceiros não", () => {
    expect(
      loanActionProblem({
        loan,
        action: "CANCEL",
        actor: { userId: "u-req", authority: "manager" },
      }),
    ).toBeNull();
    expect(
      loanActionProblem({ loan, action: "CANCEL", actor: { userId: "u-x", authority: "manager" } }),
    ).not.toBeNull();
    expect(
      loanActionProblem({
        loan: { ...loan, status: "REJECTED" },
        action: "CANCEL",
        actor: { userId: "u-req", authority: "manager" },
      }),
    ).toMatch(/encerrado/);
  });
  it("valida o pedido", () => {
    const base = {
      actorUserId: "u-req",
      memberName: "Ana",
      startDate: "2026-12-10",
      endDate: "2026-12-12",
    };
    expect(loanRequestProblem({ ...base, ownerUserId: "u-dono" })).toBeNull();
    expect(loanRequestProblem({ ...base, ownerUserId: null })).toMatch(/sem empréstimo/);
    expect(loanRequestProblem({ ...base, ownerUserId: "u-req" })).toMatch(/sua equipe/);
    expect(loanRequestProblem({ ...base, ownerUserId: "u-dono", endDate: "2026-12-01" })).toMatch(
      /data final/,
    );
    expect(loanRequestProblem({ ...base, ownerUserId: "u-dono", endDate: "2027-06-30" })).toMatch(
      /120 dias/,
    );
  });
  it("escalar pessoa de outro gestor exige empréstimo aprovado cobrindo o período", () => {
    const base = {
      actor: { userId: "u-req", authority: "manager" as const },
      member: { name: "Ana", ownerUserId: "u-dono", ownerName: "Carla" },
      span: { first: "2026-12-10", last: "2026-12-11" },
    };
    expect(allocationProblem({ ...base, loans: [] })).toMatch(/equipe de Carla/);
    expect(
      allocationProblem({
        ...base,
        loans: [
          {
            requesterUserId: "u-req",
            status: "APPROVED",
            startDate: "2026-12-09",
            endDate: "2026-12-11",
          },
        ],
      }),
    ).toBeNull();
    expect(
      allocationProblem({
        ...base,
        loans: [
          {
            requesterUserId: "u-req",
            status: "APPROVED",
            startDate: "2026-12-10",
            endDate: "2026-12-10",
          },
        ],
      }),
    ).not.toBeNull();
    expect(
      allocationProblem({
        ...base,
        loans: [
          {
            requesterUserId: "u-req",
            status: "PENDING",
            startDate: "2026-12-01",
            endDate: "2026-12-31",
          },
        ],
      }),
    ).not.toBeNull();
    expect(
      allocationProblem({ ...base, actor: { userId: "u-x", authority: "admin" }, loans: [] }),
    ).toBeNull();
    expect(
      allocationProblem({ ...base, member: { name: "Ana", ownerUserId: null }, loans: [] }),
    ).toBeNull();
  });
});

describe("permissão de gestão de equipe", () => {
  it("dono e admin gerenciam tudo; demais só se designados", () => {
    expect(crewAuthority({ workspaceRole: "OWNER", designated: false })).toBe("admin");
    expect(crewAuthority({ workspaceRole: "OPERATOR", designated: true })).toBe("manager");
    expect(crewAuthority({ workspaceRole: "OPERATOR", designated: false })).toBeNull();
    expect(crewAuthority({ workspaceRole: null, designated: true })).toBeNull();
    expect(
      crewManagerDesignationProblem({ actorRole: "OPERATOR", targetRole: "OPERATOR" }),
    ).not.toBeNull();
    expect(
      crewManagerDesignationProblem({ actorRole: "ADMIN", targetRole: "OWNER" }),
    ).not.toBeNull();
    expect(crewManagerDesignationProblem({ actorRole: "ADMIN", targetRole: "FINANCE" })).toBeNull();
  });
});

describe("lembretes", () => {
  const settings = staffingSettings({ staffing: { reminderHoursBefore: 3 } });
  const startsAt = new Date("2026-12-10T11:00Z");
  const base = {
    startsAt,
    createdAt: new Date("2026-12-01T00:00Z"),
    canceledAt: null,
    remindedDayAt: null,
    remindedHourAt: null,
  };
  it("D-1 na véspera e H-3 três horas antes", () => {
    expect(reminderDecision(base, settings, new Date("2026-12-09T10:00Z")).send).toBeNull();
    expect(reminderDecision(base, settings, new Date("2026-12-09T11:05Z"))).toEqual({
      send: "DAY",
      mark: ["DAY"],
    });
    expect(
      reminderDecision(
        { ...base, remindedDayAt: new Date() },
        settings,
        new Date("2026-12-10T08:01Z"),
      ),
    ).toEqual({ send: "HOURS", mark: ["HOURS"] });
  });
  it("com os dois vencidos manda só o mais próximo e marca os dois", () => {
    expect(reminderDecision(base, settings, new Date("2026-12-10T09:00Z"))).toEqual({
      send: "HOURS",
      mark: ["HOURS", "DAY"],
    });
  });
  it("não lembra turno criado depois do momento do lembrete, nem turno começado", () => {
    const late = { ...base, createdAt: new Date("2026-12-09T20:00Z") };
    expect(reminderDecision(late, settings, new Date("2026-12-09T21:00Z")).send).toBeNull();
    expect(reminderDecision(base, settings, new Date("2026-12-10T11:00Z")).send).toBeNull();
  });
  it("configuração inválida cai no padrão", () => {
    expect(staffingSettings({ staffing: { reminderHoursBefore: 99 } })).toEqual({
      reminderDayBefore: true,
      reminderHoursBefore: 3,
    });
    expect(staffingSettings(null).reminderDayBefore).toBe(true);
  });
});

describe("relatórios, calendário e check-in", () => {
  it("soma horas escaladas e realizadas por colaborador", () => {
    const [t] = hoursByMember([
      {
        crewMemberId: "c1",
        ...shiftAt("2026-12-10", "08:00", "17:00"),
        checkInAt: new Date("2026-12-10T11:10Z"),
        checkOutAt: new Date("2026-12-10T20:00Z"),
      },
      {
        crewMemberId: "c1",
        ...shiftAt("2026-12-11", "08:00", "12:00"),
        checkInAt: null,
        checkOutAt: null,
      },
    ]);
    expect(t).toMatchObject({
      shifts: 2,
      scheduledMinutes: 13 * 60,
      workedMinutes: 530,
      checkedShifts: 1,
    });
  });

  it("monta o mês de domingo a sábado", () => {
    const weeks = monthGrid("2026-12");
    expect(weeks[0]![0]).toBe("2026-11-29");
    expect(weeks.at(-1)![6]).toBe("2027-01-02");
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("turno que vira a noite aparece nos dois dias", () => {
    const s = shiftAt("2026-12-10", "22:00", "04:00");
    const map = bucketByDay([s], SP);
    expect([...map.keys()]).toEqual(["2026-12-10", "2026-12-11"]);
  });

  it("escolhe o turno da janela atual e alterna chegada/saída", () => {
    const a = {
      id: "a",
      ...shiftAt("2026-12-10", "08:00", "12:00"),
      canceledAt: null,
      checkInAt: null,
      checkOutAt: null,
    };
    const b = {
      id: "b",
      ...shiftAt("2026-12-10", "14:00", "18:00"),
      canceledAt: null,
      checkInAt: null,
      checkOutAt: null,
    };
    expect(pickShiftForCheckin([b, a], new Date("2026-12-10T10:30Z"))?.id).toBe("a");
    expect(pickShiftForCheckin([a, b], new Date("2026-12-12T10:30Z"))).toBeNull();
    const open = { ...a, checkInAt: new Date("2026-12-10T11:00Z") };
    expect(pickShiftForCheckin([open, b], new Date("2026-12-10T17:00Z"))?.id).toBe("a");
    expect(nextCheckinAction(open)).toBe("CHECK_OUT");
  });

  it("códigos da equipe e de acesso", () => {
    let i = 0;
    const seq = (max: number) => i++ % max;
    const code = makeCheckinCode(seq);
    expect(code).toMatch(/^EQ-[23456789A-HJ-NP-Z]{8}$/);
    expect(parseCrewScan(`https://x/escala?c=${code.toLowerCase()}`)).toBe(code);
    expect(parseCrewScan("123456")).toBeNull();
    expect(makeAccessCode(() => 7)).toBe("777777");
    const now = new Date("2026-12-10T12:00Z");
    expect(
      accessCodeState({ expiresAt: new Date("2026-12-10T12:10Z"), usedAt: null, attempts: 0 }, now),
    ).toBe("VALID");
    expect(
      accessCodeState({ expiresAt: new Date("2026-12-10T12:10Z"), usedAt: null, attempts: 5 }, now),
    ).toBe("LOCKED");
    expect(
      accessCodeState({ expiresAt: new Date("2026-12-10T11:59Z"), usedAt: null, attempts: 0 }, now),
    ).toBe("EXPIRED");
  });

  it("mensagens à equipe e chaves de idempotência", () => {
    const m = crewMessage("ASSIGNED", {
      firstName: "Ana",
      projectName: "Feira {{x}}",
      role: "Recepção",
      shifts: ["sáb., 12 de dez. · 08:00–17:00"],
      areaUrl: "https://360.mais.tur.br/escala/mais",
    });
    expect(m.emailSubject).toBe("Nova escala: Feira x");
    expect(m.emailBody).toContain("• sáb., 12 de dez. · 08:00–17:00");
    expect(crewNoticeKey("REMINDER_DAY", "s1", "EMAIL")).toBe("crew.reminder_day:s1:EMAIL");
    expect(crewNoticeKey("CHANGED", "a1", "WHATSAPP", "v3")).toBe("crew.changed:a1:v3:WHATSAPP");
  });

  it("normaliza funções", () => {
    expect(normalizeSkills([" Recepção ", "recepcao", "", "Motorista"])).toEqual([
      "Recepção",
      "Motorista",
    ]);
  });
});
