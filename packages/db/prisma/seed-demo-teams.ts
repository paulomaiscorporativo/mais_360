/**
 * Dados de DEMONSTRAÇÃO do módulo Equipes de eventos (chamado por seed-demo.ts,
 * depois dos projetos demo). Idempotente: recria a equipe demo (e-mails
 * @equipe.demo.test) e os recursos "DEMO-" do assinante Mais Corporativo.
 *
 *  • libera EVENT_TEAMS na ABIEC e na ABRADILAN e liga a escala no Jantar
 *    Anual ABIEC 2026 e numa convenção da ABRADILAN no mesmo período;
 *  • Otávio Operador vira gestor de equipe; parte da equipe é dele e parte da
 *    Alice (admin), com um pedido de empréstimo pendente entre os dois;
 *  • turnos, afastamentos, recursos e um aviso para ver conflitos na tela.
 */
import { randomInt } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

const DOMAIN = "equipe.demo.test";
// São Paulo não tem horário de verão desde 2019: UTC−3 fixo
const sp = (local: string) => new Date(`${local}:00-03:00`);
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const code = () => {
  const a = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let s = "";
  for (let i = 0; i < 8; i++) s += a[randomInt(a.length)];
  return `EQ-${s}`;
};

const PEOPLE = [
  {
    name: "Beatriz Lemos",
    kind: "EMPLOYEE",
    skills: ["Coordenação", "Bilíngue"],
    phone: "5511991110001",
    owner: "admin",
  },
  {
    name: "Carlos Nogueira",
    kind: "EMPLOYEE",
    skills: ["Motorista"],
    phone: "5511991110002",
    owner: "admin",
  },
  {
    name: "Daniela Prado",
    kind: "FREELANCER",
    skills: ["Recepção", "Credenciamento"],
    phone: "5511991110003",
    owner: "op",
  },
  {
    name: "Eduardo Tavares",
    kind: "FREELANCER",
    skills: ["Recepção"],
    phone: "5511991110004",
    owner: "op",
  },
  {
    name: "Fernanda Rocha",
    kind: "FREELANCER",
    skills: ["Monitor de grupo", "Bilíngue"],
    phone: "5511991110005",
    owner: "admin",
  },
  {
    name: "Gabriel Antunes",
    kind: "FREELANCER",
    skills: ["Apoio técnico"],
    phone: "5511991110006",
    owner: null,
  },
  {
    name: "Helena Duarte",
    kind: "EMPLOYEE",
    skills: ["Credenciamento", "Coordenação"],
    phone: "5511991110007",
    owner: "op",
  },
  {
    name: "Igor Mendes",
    kind: "FREELANCER",
    skills: ["Fotografia"],
    phone: "5511991110008",
    owner: null,
  },
  {
    name: "Juliana Castro",
    kind: "FREELANCER",
    skills: ["Recepção", "Receptivo"],
    phone: "5511991110009",
    owner: "admin",
  },
  {
    name: "Lucas Ferraz",
    kind: "FREELANCER",
    skills: ["Motorista", "Receptivo"],
    phone: "5511991110010",
    owner: "op",
    active: false,
  },
] as const;

export async function seedDemoTeams(prisma: PrismaClient) {
  const ws = await prisma.workspace.findUnique({ where: { slug: "mais-corporativo" } });
  const abiec = await prisma.tenant.findUnique({ where: { slug: "abiec" } });
  const abradilan = await prisma.tenant.findUnique({ where: { slug: "abradilan" } });
  const admin = await prisma.user.findUnique({ where: { email: "admin.assinante@demo.test" } });
  const op = await prisma.user.findUnique({ where: { email: "operador.assinante@demo.test" } });
  if (!ws || !abiec || !abradilan || !admin || !op)
    throw new Error("Rode o seed principal e o demo antes.");

  for (const t of [abiec, abradilan])
    await prisma.tenantModule.upsert({
      where: { tenantId_module: { tenantId: t.id, module: "EVENT_TEAMS" } },
      create: { tenantId: t.id, module: "EVENT_TEAMS" },
      update: { enabled: true },
    });
  await prisma.crewManager.upsert({
    where: { workspaceId_userId: { workspaceId: ws.id, userId: op.id } },
    create: { workspaceId: ws.id, userId: op.id },
    update: {},
  });

  // Recomeça a equipe e os recursos demo (escalas, turnos e afastamentos vão junto)
  await prisma.crewMember.deleteMany({
    where: { workspaceId: ws.id, emailNorm: { endsWith: `@${DOMAIN}` } },
  });
  await prisma.crewResource.deleteMany({
    where: { workspaceId: ws.id, identifier: { startsWith: "DEMO-" } },
  });

  const members = [];
  for (const p of PEOPLE) {
    const email = `${p.name.split(" ")[0]!.toLowerCase()}@${DOMAIN}`;
    members.push(
      await prisma.crewMember.create({
        data: {
          workspaceId: ws.id,
          name: p.name,
          email,
          emailNorm: email,
          phone: p.phone,
          kind: p.kind,
          skills: [...p.skills],
          city: "São Paulo",
          active: "active" in p ? p.active : true,
          ownerUserId: p.owner === "admin" ? admin.id : p.owner === "op" ? op.id : null,
          dailyRateCents: p.kind === "FREELANCER" ? 35_000 : null,
          searchText: `${p.name} ${email} ${p.skills.join(" ")}`
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")
            .toLowerCase(),
        },
      }),
    );
  }
  const [bia, carlos, dani, edu, fer, gabi, helena, igor, ju] = members;

  await prisma.crewAbsence.createMany({
    data: [
      {
        workspaceId: ws.id,
        crewMemberId: ju!.id,
        kind: "VACATION",
        startDate: day("2026-12-08"),
        endDate: day("2026-12-20"),
        notes: "Férias programadas",
      },
      {
        workspaceId: ws.id,
        crewMemberId: igor!.id,
        kind: "DAY_OFF",
        startDate: day("2026-12-10"),
        endDate: day("2026-12-10"),
      },
    ],
  });

  // Projetos: o Jantar da ABIEC (seed de projetos) e uma convenção da ABRADILAN
  const jantar = await prisma.project.findFirst({
    where: { tenantId: abiec.id, slug: "jantar-anual-2026" },
  });
  if (!jantar)
    throw new Error("Projeto Jantar Anual ABIEC 2026 não encontrado (seed-demo-projects).");
  const convencao =
    (await prisma.project.findFirst({
      where: { tenantId: abradilan.id, slug: "convencao-2026" },
    })) ??
    (await prisma.project.create({
      data: {
        tenantId: abradilan.id,
        type: "CORPORATE_EVENT",
        status: "IN_PROGRESS",
        name: "Convenção ABRADILAN 2026",
        slug: "convencao-2026",
        code: "OS-2026-102",
        startsAt: sp("2026-12-10T08:00"),
        endsAt: sp("2026-12-12T18:00"),
        timezone: "America/Sao_Paulo",
        venueName: "Centro de Convenções Frei Caneca (demo)",
        venueAddress: "Rua Frei Caneca, 569 — São Paulo/SP",
      },
    }));
  for (const p of [jantar, convencao])
    await prisma.projectFeatureToggle.upsert({
      where: { projectId_feature: { projectId: p.id, feature: "STAFFING" } },
      create: { projectId: p.id, feature: "STAFFING" },
      update: { enabled: true },
    });

  type Shift = { s: string; e: string; location?: string; meetingPoint?: string };
  async function assign(
    project: { id: string; tenantId: string },
    m: { id: string },
    role: string,
    status: "PENDING" | "ACCEPTED" | "DECLINED",
    shifts: Shift[],
    extra: Partial<Prisma.StaffAssignmentUncheckedCreateInput> = {},
  ) {
    const a = await prisma.staffAssignment.create({
      data: {
        tenantId: project.tenantId,
        workspaceId: ws!.id,
        projectId: project.id,
        crewMemberId: m.id,
        role,
        status,
        respondedAt: status === "PENDING" ? null : new Date(),
        checkinCode: code(),
        createdById: admin!.id,
        ...extra,
      },
    });
    for (const sh of shifts)
      await prisma.staffShift.create({
        data: {
          tenantId: project.tenantId,
          workspaceId: ws!.id,
          projectId: project.id,
          assignmentId: a.id,
          crewMemberId: m.id,
          startsAt: sp(sh.s),
          endsAt: sp(sh.e),
          location: sh.location ?? "",
          meetingPoint: sh.meetingPoint ?? "",
        },
      });
    return a;
  }

  const salao = { location: "Salão principal", meetingPoint: "Entrada de serviço, 30 min antes" };
  await assign(jantar, bia!, "Coordenação", "ACCEPTED", [
    { s: "2026-12-10T15:00", e: "2026-12-11T01:00", ...salao },
  ]);
  await assign(jantar, dani!, "Recepção", "ACCEPTED", [
    { s: "2026-12-10T18:00", e: "2026-12-11T00:30", ...salao },
  ]);
  await assign(jantar, edu!, "Recepção", "PENDING", [
    { s: "2026-12-10T18:00", e: "2026-12-11T00:30", ...salao },
  ]);
  await assign(jantar, carlos!, "Motorista", "ACCEPTED", [
    {
      s: "2026-12-10T14:00",
      e: "2026-12-11T02:00",
      location: "Garagem",
      meetingPoint: "Base Mais Corporativo",
    },
  ]);
  await assign(jantar, igor!, "Fotografia", "DECLINED", [], {
    declineReason: "Estou de folga nesse dia.",
  });

  const pav = { location: "Pavilhão B", meetingPoint: "Credenciamento, portão 2" };
  await assign(convencao, helena!, "Credenciamento", "ACCEPTED", [
    { s: "2026-12-10T07:00", e: "2026-12-10T16:00", ...pav },
    { s: "2026-12-11T07:00", e: "2026-12-11T16:00", ...pav },
  ]);
  await assign(convencao, fer!, "Monitor de grupo", "PENDING", [
    { s: "2026-12-11T08:00", e: "2026-12-11T18:00", ...pav },
    { s: "2026-12-12T08:00", e: "2026-12-12T18:00", ...pav },
  ]);
  // Daniela de manhã na convenção, à noite no jantar (sem sobreposição)
  await assign(convencao, dani!, "Credenciamento", "ACCEPTED", [
    { s: "2026-12-10T07:00", e: "2026-12-10T13:00", ...pav },
  ]);
  await assign(convencao, gabi!, "Apoio técnico", "PENDING", [
    { s: "2026-12-10T06:00", e: "2026-12-10T19:00", location: "Auditório" },
  ]);

  const van = await prisma.crewResource.create({
    data: { workspaceId: ws.id, name: "Van 01", kind: "VEHICLE", identifier: "DEMO-VAN-01" },
  });
  const tablets = await prisma.crewResource.create({
    data: {
      workspaceId: ws.id,
      name: "Kit de tablets (6)",
      kind: "TABLET",
      identifier: "DEMO-TAB-KIT",
    },
  });
  await prisma.crewResource.createMany({
    data: [
      { workspaceId: ws.id, name: "Rádios (10)", kind: "RADIO", identifier: "DEMO-RAD-10" },
      {
        workspaceId: ws.id,
        name: "Impressora térmica Zebra",
        kind: "PRINTER",
        identifier: "DEMO-ZB-01",
      },
      {
        workspaceId: ws.id,
        name: "Van 02",
        kind: "VEHICLE",
        identifier: "DEMO-VAN-02",
        status: "MAINTENANCE",
        notes: "Revisão até 15/12",
      },
    ],
  });
  await prisma.resourceBooking.createMany({
    data: [
      {
        tenantId: abiec.id,
        workspaceId: ws.id,
        projectId: jantar.id,
        resourceId: van.id,
        startsAt: sp("2026-12-10T14:00"),
        endsAt: sp("2026-12-11T02:00"),
        createdById: admin.id,
      },
      {
        tenantId: abradilan.id,
        workspaceId: ws.id,
        projectId: convencao.id,
        resourceId: tablets.id,
        startsAt: sp("2026-12-10T06:00"),
        endsAt: sp("2026-12-12T19:00"),
        createdById: admin.id,
      },
    ],
  });

  await prisma.staffNotice.create({
    data: {
      tenantId: abiec.id,
      workspaceId: ws.id,
      projectId: jantar.id,
      title: "Traje e credencial",
      body: "Traje social preto. Retire a credencial da equipe com a Beatriz na entrada de serviço.",
      authorName: admin.name,
      createdById: admin.id,
    },
  });

  // Otávio pede a Fernanda (da equipe da Alice) para o fim de semana da convenção
  await prisma.crewLoan.create({
    data: {
      workspaceId: ws.id,
      crewMemberId: fer!.id,
      requesterUserId: op.id,
      ownerUserId: admin.id,
      projectId: convencao.id,
      projectLabel: convencao.name,
      startDate: day("2026-12-11"),
      endDate: day("2026-12-12"),
      message: "Preciso de monitor bilíngue para a visita dos laboratórios.",
    },
  });

  return { members: members.length, workspace: ws.slug };
}
