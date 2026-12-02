/**
 * Dados de demonstração do credenciamento (balcão, totem, biometria).
 * Roda depois de `db:seed` e `db:seed:demo`. Nunca em produção.
 *
 *   npx tsx prisma/seed-credenciamento.ts   (em packages/db)
 */
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env") });
const { PrismaClient } = await import("@prisma/client");

if (process.env.NODE_ENV === "production")
  throw new Error("Seed de demonstração não roda em produção.");

const db = new PrismaClient();
const tok = () =>
  randomBytes(16)
    .toString("base64url")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 22);

const PEOPLE: [string, string, string, string, string][] = [
  ["José Antônio", "Araújo", "Frigorífico São João", "Diretor Comercial", "Expositor"],
  ["Maria", "Conceição", "Açougue Central", "Compradora", "Visitante"],
  ["Helena", "Albuquerque Silva", "Distribuidora Exemplo", "Executiva de Vendas", "Visitante"],
  ["Ricardo", "Nóbrega", "Pampa Alimentos", "Gerente de Exportação", "Expositor"],
  ["Ana Beatriz", "Gonçalves", "Imprensa Agro", "Repórter", "Imprensa"],
  ["Paulo", "Cardoso", "Mais Corporativo", "Organização", "Staff"],
  ["Luíza", "Falcão", "Vale Verde Carnes", "Diretora de Qualidade", "Palestrante"],
  ["Tomás", "Ribeiro", "Serra Azul", "Analista de Compras", "Visitante"],
  ["Fernanda", "Lima", "Aurora do Cerrado", "CEO", "Palestrante"],
  ["João Pedro", "Souza", "Frigorífico São João", "Supervisor de Logística", "Expositor"],
  ["Cláudia", "Mendes", "Supermercados Bom Preço", "Gerente de Categoria", "Visitante"],
  ["Rafael", "Ítalo Moreira", "", "Consultor independente", "Visitante"],
];
const CATS: [string, string][] = [
  ["Visitante", "#2563eb"],
  ["Expositor", "#16a34a"],
  ["Palestrante", "#9333ea"],
  ["Imprensa", "#ea580c"],
  ["Staff", "#0f172a"],
];

const tenant = await db.tenant.findFirstOrThrow({ where: { slug: "abiec" } });
for (const m of ["ACCREDITATION", "SELF_SERVICE_KIOSK", "DOCUMENTS", "COMMUNICATION"] as const)
  await db.tenantModule.upsert({
    where: { tenantId_module: { tenantId: tenant.id, module: m } },
    create: { tenantId: tenant.id, module: m },
    update: { enabled: true, validUntil: null },
  });
const sub = await db.subscription.findUnique({ where: { workspaceId: tenant.workspaceId } });
if (sub)
  await db.subscription.update({
    where: { id: sub.id },
    data: {
      extraModules: [
        ...new Set([...sub.extraModules, "ACCREDITATION", "SELF_SERVICE_KIOSK"]),
      ] as never,
    },
  });

const slug = "congresso-siran-2026";
const old = await db.project.findFirst({ where: { tenantId: tenant.id, slug } });
if (old) await db.project.delete({ where: { id: old.id } });
const now = Date.now();
const project = await db.project.create({
  data: {
    tenantId: tenant.id,
    type: "TRADE_SHOW",
    status: "REGISTRATION_OPEN",
    name: "Congresso SIRAN 2026",
    slug,
    startsAt: new Date(now + 2 * 86_400_000),
    endsAt: new Date(now + 4 * 86_400_000),
    venueName: "Centro de Convenções Ulysses Guimarães",
    features: {
      create: ["REGISTRATION_FORM", "ACCREDITATION", "SELF_SERVICE", "FACE_RECOGNITION"].map(
        (feature) => ({ feature: feature as never, enabled: true }),
      ),
    },
  },
});
const cats = new Map<string, string>();
for (const [i, [name, color]] of CATS.entries()) {
  const c = await db.registrationCategory.create({
    data: { tenantId: tenant.id, projectId: project.id, name, color, sortOrder: i },
  });
  cats.set(name, c.id);
}
const tokens: string[] = [];
for (const [i, [first, last, company, job, cat]] of PEOPLE.entries()) {
  const email = `${first
    .split(" ")[0]!
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z]/g, "")}.${i}@demo.test`;
  const person = await db.person.create({
    data: {
      tenantId: tenant.id,
      firstName: first,
      lastName: last,
      email,
      emailNorm: email,
      phone: `+55619${String(81000000 + i * 1371).slice(0, 8)}`,
      jobTitle: job,
    },
  });
  const token = tok();
  tokens.push(token);
  await db.registration.create({
    data: {
      tenantId: tenant.id,
      projectId: project.id,
      personId: person.id,
      role: "ATTENDEE",
      status: i === 11 ? "CANCELED" : "CONFIRMED",
      source: "MANUAL",
      categoryId: cats.get(cat) ?? null,
      displayCompany: company,
      displayJobTitle: job,
      token,
      shortCode: String(482900 + i),
      confirmedAt: new Date(),
      ...(i < 3 ? { checkedInAt: new Date(now - (3 - i) * 600_000), checkedInBy: "Recepção" } : {}),
      ...(i < 2 ? { printCount: 1, lastPrintAt: new Date() } : {}),
    },
  });
}
await db.kioskDevice.create({
  data: {
    tenantId: tenant.id,
    projectId: project.id,
    name: "Totem 1 — Entrada principal",
    location: "Hall de entrada",
    methods: ["FACE", "QR", "LOGIN"],
  },
});
console.log(`Projeto: /console/<ws>/clientes/abiec/projetos/${slug}/credenciamento`);
console.log(`Credencial (José Antônio): http://localhost:3401/t/abiec/c/${tokens[0]}`);
await db.$disconnect();
