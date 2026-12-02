"use client";

import Link from "next/link";
import { Avatar, Badge, Panel, PanelHeader } from "@/components/ui";
import { Switch } from "@/components/ui/controls";
import { useRunAction } from "@/components/travel/kit";
import { setCrewManager } from "../actions";

type Row = {
  userId: string;
  name: string;
  email: string;
  roleLabel: string;
  implicit: boolean;
  designated: boolean;
  people: number;
};

export function ManagerList({ ws, rows }: { ws: string; rows: Row[] }) {
  const { run, pending } = useRunAction();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-fg-muted max-w-2xl text-sm">
        Gestores de equipe cadastram pessoas (que ficam sob a responsabilidade deles), montam
        escalas e respondem a pedidos de empréstimo. Donos e administradores já gerenciam tudo. Para
        incluir alguém aqui, convide antes na{" "}
        <Link
          href={`/console/${ws}/equipe`}
          className="text-brand-text underline-offset-4 hover:underline"
        >
          equipe do assinante
        </Link>
        .
      </p>
      <Panel>
        <PanelHeader title="Quem gerencia a equipe de eventos" />
        <ul className="divide-border divide-y">
          {rows.map((r) => {
            const on = r.implicit || r.designated;
            return (
              <li key={r.userId} className="flex items-center gap-3 px-5 py-3.5">
                <Avatar name={r.name} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {r.name}
                    <Badge size="sm">{r.roleLabel}</Badge>
                  </p>
                  <p className="text-fg-subtle truncate text-sm">
                    {r.email}
                    {r.people > 0 &&
                      ` · responsável por ${r.people} ${r.people === 1 ? "pessoa" : "pessoas"}`}
                  </p>
                </div>
                {r.implicit ? (
                  <span className="text-fg-subtle text-sm">
                    Gerencia por ser {r.roleLabel.toLowerCase()}
                  </span>
                ) : (
                  <Switch
                    checked={on}
                    disabled={pending}
                    aria-label={`${r.name} é gestor de equipe`}
                    onCheckedChange={(v) =>
                      run(() => setCrewManager({ ws, userId: r.userId, designated: v }), {
                        success: v
                          ? `${r.name} agora é gestor de equipe.`
                          : `${r.name} deixou de ser gestor de equipe.`,
                      })
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
