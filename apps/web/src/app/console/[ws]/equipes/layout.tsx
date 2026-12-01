import { ArrowLeftRight, CalendarDays, Clock, Truck, UserCog, Users } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { LinkTabs } from "@/components/ui/tabs";
import { guard } from "@/server/auth";
import { crewBase, requireCrew } from "@/server/teams";

/**
 * Equipes de eventos — telas do ASSINANTE. A checagem (plano com o módulo e
 * autoridade de gestor de equipe) acontece aqui, antes de qualquer streaming.
 */
export default async function CrewLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ ws: string }>;
}) {
  const { ws } = await params;
  const c = await guard(requireCrew(ws));
  const base = crewBase(ws);
  const pendingLoans = await c.db.crewLoan.count({
    where: { status: "PENDING", ...(c.isAdmin ? {} : { ownerUserId: c.userId }) },
  });
  return (
    <>
      <PageHeader
        crumbs={[
          { label: c.workspace.name, href: `/console/${ws}` },
          { label: "Equipes de eventos" },
        ]}
        title="Equipes de eventos"
        description="A equipe que trabalha nos eventos de todos os clientes: cadastro, afastamentos, recursos e escalas."
        className="pb-4"
      />
      <LinkTabs
        className="mb-8"
        items={[
          { href: base, label: "Pessoas", icon: <Users />, exact: true },
          { href: `${base}/calendario`, label: "Calendário", icon: <CalendarDays /> },
          { href: `${base}/recursos`, label: "Recursos", icon: <Truck /> },
          {
            href: `${base}/emprestimos`,
            label: "Empréstimos",
            icon: <ArrowLeftRight />,
            ...(pendingLoans ? { count: pendingLoans } : {}),
          },
          { href: `${base}/horas`, label: "Horas", icon: <Clock /> },
          ...(c.isAdmin
            ? [{ href: `${base}/gestores`, label: "Gestores", icon: <UserCog /> }]
            : []),
        ]}
      />
      {children}
    </>
  );
}
