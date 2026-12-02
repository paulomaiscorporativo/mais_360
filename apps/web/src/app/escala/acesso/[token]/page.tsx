import type { Metadata } from "next";
import Link from "next/link";
import { LinkIcon } from "lucide-react";
import { Button, EmptyState } from "@/components/ui";
import { peekCrewLink } from "@/server/crew-session";
import { enterWithLink } from "../../actions";
import { CrewShell } from "../../shell";

export const metadata: Metadata = { title: "Entrar na escala", robots: { index: false } };

/**
 * Link mágico: a página só MOSTRA quem vai entrar; o acesso é consumido no
 * botão (POST). Assim a pré-visualização de link do WhatsApp ou do e-mail não
 * gasta o link antes da pessoa tocar.
 */
export default async function CrewLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ erro?: string }>;
}) {
  const { token } = await params;
  const { erro } = await searchParams;
  const link = await peekCrewLink(token);

  if (!link || !link.valid || erro)
    return (
      <CrewShell workspaceName={link?.workspace.name ?? "Equipe de eventos"}>
        <EmptyState
          className="mt-8"
          icon={<LinkIcon />}
          title="Este link não vale mais"
          description="Links de acesso valem por 15 minutos e só uma vez. Peça um novo código."
          action={
            link && (
              <Button asChild size="lg">
                <Link href={`/escala/${link.workspace.slug}/entrar`}>Pedir novo código</Link>
              </Button>
            )
          }
        />
      </CrewShell>
    );

  return (
    <CrewShell workspaceName={link.workspace.name}>
      <div className="mx-auto w-full max-w-sm pt-6">
        <h1 className="font-display text-[34px] leading-tight tracking-tight">
          Olá, {link.name.split(" ")[0]}
        </h1>
        <p className="text-fg-muted text-md mt-2">
          Toque para abrir a sua escala na equipe {link.workspace.name}.
        </p>
        <form action={enterWithLink.bind(null, token)} className="mt-8">
          <Button type="submit" size="lg" block>
            Entrar na minha escala
          </Button>
        </form>
        <p className="text-fg-subtle mt-4 text-sm">
          Não é {link.name}? Feche esta página e avise o gestor da equipe.
        </p>
      </div>
    </CrewShell>
  );
}
