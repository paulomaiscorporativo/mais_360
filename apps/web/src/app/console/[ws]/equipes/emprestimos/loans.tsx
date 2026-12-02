"use client";

import { ArrowLeftRight, Check, Plus, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { shortDate, type LoanStatus } from "@mais/core/teams";
import { Badge, Button, EmptyState, Field, Panel, PanelHeader } from "@/components/ui";
import { Select } from "@/components/ui/controls";
import { ConfirmDialog, Sheet } from "@/components/ui/overlay";
import { TextField, useRunAction } from "@/components/travel/kit";
import { answerLoan } from "../actions";
import { LoanSheet } from "../[id]/member";

export type LoanRow = {
  id: string;
  member: string;
  memberId: string;
  requester: string;
  owner: string;
  startDate: string;
  endDate: string;
  projectLabel: string;
  message: string;
  responseNote: string;
  status: LoanStatus;
  statusLabel: string;
  canAnswer: boolean;
  canCancel: boolean;
  mine: boolean;
};

const TONE: Record<LoanStatus, "warning" | "success" | "danger" | "neutral"> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELED: "neutral",
};

const period = (l: { startDate: string; endDate: string }) =>
  l.startDate === l.endDate
    ? shortDate(l.startDate)
    : `${shortDate(l.startDate)} a ${shortDate(l.endDate)}`;

export function LoanBoard({
  ws,
  rows,
  isAdmin,
  borrowable,
}: {
  ws: string;
  rows: LoanRow[];
  isAdmin: boolean;
  borrowable: { id: string; name: string; owner: string }[];
}) {
  const [picking, setPicking] = useState(false);
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [answer, setAnswer] = useState<{ row: LoanRow; action: "REJECT" | "CANCEL" } | null>(null);
  const [note, setNote] = useState("");
  const { run, pending } = useRunAction();

  const toAnswer = rows.filter((r) => r.canAnswer);
  const others = rows.filter((r) => !r.canAnswer);

  const newButton = !isAdmin && borrowable.length > 0 && (
    <Button onClick={() => setPicking(true)}>
      <Plus /> Pedir empréstimo
    </Button>
  );

  const list = (items: LoanRow[], answering: boolean) => (
    <ul className="divide-border divide-y">
      {items.map((r) => (
        <li key={r.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/console/${ws}/equipes/${r.memberId}`}
                className="font-medium hover:underline"
              >
                {r.member}
              </Link>
              <Badge size="sm" tone={TONE[r.status]}>
                {r.statusLabel}
              </Badge>
            </div>
            <p className="text-fg-muted tabular mt-0.5 text-sm">
              {period(r)}
              {r.projectLabel && ` · ${r.projectLabel}`}
            </p>
            <p className="text-fg-subtle mt-0.5 text-sm">
              {r.mine ? `Você pediu a ${r.owner}` : `${r.requester} pediu a ${r.owner}`}
              {r.message && ` — “${r.message}”`}
            </p>
            {r.responseNote && (
              <p className="text-fg-subtle mt-0.5 text-sm">Resposta: {r.responseNote}</p>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            {answering && (
              <>
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => {
                    setNote("");
                    setAnswer({ row: r, action: "REJECT" });
                  }}
                >
                  <X /> Recusar
                </Button>
                <Button
                  disabled={pending}
                  onClick={() =>
                    run(() => answerLoan({ ws, id: r.id, action: "APPROVE", note: "" }), {
                      success: `${r.member.split(" ")[0]} emprestado a ${r.requester}.`,
                    })
                  }
                >
                  <Check /> Aprovar
                </Button>
              </>
            )}
            {!answering && r.canCancel && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  setNote("");
                  setAnswer({ row: r, action: "CANCEL" });
                }}
              >
                {r.status === "APPROVED" ? "Encerrar" : "Cancelar pedido"}
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-fg-muted max-w-2xl text-sm">
          Para escalar alguém sob a responsabilidade de outro gestor, peça um empréstimo para o
          período. Aprovado, a escala libera; recusado ou encerrado, volta a bloquear.
        </p>
        {newButton}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<ArrowLeftRight />}
          title="Nenhum empréstimo por enquanto"
          description="Quando um gestor precisar de alguém da sua equipe, o pedido aparece aqui para você aprovar."
          action={newButton || undefined}
        />
      ) : (
        <>
          {toAnswer.length > 0 && (
            <Panel>
              <PanelHeader
                title="Aguardando a sua resposta"
                description={
                  isAdmin ? "Como administrador, você pode responder a qualquer pedido." : undefined
                }
              />
              {list(toAnswer, true)}
            </Panel>
          )}
          {others.length > 0 && (
            <Panel>
              <PanelHeader title="Pedidos e histórico" />
              {list(others, false)}
            </Panel>
          )}
        </>
      )}

      {picking && (
        <Sheet
          open
          onOpenChange={(o) => !o && setPicking(false)}
          title="Pedir empréstimo"
          description="Escolha a pessoa; em seguida, o período."
          footer={
            <Button variant="secondary" onClick={() => setPicking(false)}>
              Cancelar
            </Button>
          }
        >
          <Field label="Pessoa">
            {({ id }) => (
              <Select
                id={id}
                placeholder="Escolha alguém da equipe de outro gestor"
                onValueChange={(v) => {
                  const b = borrowable.find((x) => x.id === v);
                  if (!b) return;
                  setPicking(false);
                  setWho({ id: b.id, name: b.name });
                }}
                options={borrowable.map((b) => ({
                  value: b.id,
                  label: b.name,
                  description: `Equipe de ${b.owner}`,
                }))}
              />
            )}
          </Field>
        </Sheet>
      )}
      {who && (
        <LoanSheet ws={ws} crewMemberId={who.id} name={who.name} onClose={() => setWho(null)} />
      )}
      <ConfirmDialog
        open={!!answer}
        onOpenChange={(o) => !o && setAnswer(null)}
        title={
          answer?.action === "REJECT"
            ? `Recusar o pedido de ${answer.row.requester}?`
            : answer?.row.status === "APPROVED"
              ? `Encerrar o empréstimo de ${answer?.row.member}?`
              : "Cancelar este pedido?"
        }
        description={
          answer?.action === "REJECT"
            ? "Quem pediu vê a recusa e o motivo."
            : "A partir de agora, só o gestor responsável escala a pessoa nesse período. Turnos já marcados continuam."
        }
        confirmLabel={answer?.action === "REJECT" ? "Recusar" : "Confirmar"}
        tone="danger"
        loading={pending}
        onConfirm={() =>
          answer &&
          run(() => answerLoan({ ws, id: answer.row.id, action: answer.action, note }), {
            success: answer.action === "REJECT" ? "Pedido recusado." : "Empréstimo encerrado.",
            onSuccess: () => setAnswer(null),
          })
        }
      >
        <TextField label="Motivo" value={note} onChange={setNote} optional />
      </ConfirmDialog>
    </div>
  );
}
