import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { crewWorkspace, currentCrewMember } from "@/server/crew-session";
import { CrewShell } from "../../shell";
import { EnterForm } from "./form";

export const metadata: Metadata = { title: "Entrar na escala", robots: { index: false } };

export default async function CrewEnterPage({ params }: { params: Promise<{ ws: string }> }) {
  const { ws } = await params;
  const workspace = await crewWorkspace(ws);
  if (!workspace) notFound();
  if (await currentCrewMember(ws)) redirect(`/escala/${ws}`);
  return (
    <CrewShell workspaceName={workspace.name}>
      <div className="mx-auto w-full max-w-sm pt-6">
        <h1 className="font-display text-[34px] leading-tight tracking-tight">Sua escala</h1>
        <p className="text-fg-muted mt-2 text-md">
          Veja seus turnos, confirme presença e receba os avisos da equipe {workspace.name}. Sem
          senha: enviamos um código para o seu e-mail ou WhatsApp.
        </p>
        <EnterForm ws={ws} />
      </div>
    </CrewShell>
  );
}
