"use client";

import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Field, Notice, Textarea } from "@/components/ui";
import { respondToStaffing } from "../actions";

/** Confirmar ou recusar a escala (botões grandes, para o polegar). */
export function Respond({
  ws,
  assignmentId,
  project,
  withdrawOnly,
}: {
  ws: string;
  assignmentId: string;
  project: string;
  withdrawOnly?: boolean;
}) {
  const router = useRouter();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = (accept: boolean) =>
    start(async () => {
      setError(null);
      const r = await respondToStaffing({ ws, assignmentId, accept, reason });
      if (!r.ok) return setError(r.error);
      setDeclining(false);
      router.refresh();
    });

  if (declining)
    return (
      <div className="flex w-full flex-col gap-3">
        <Field label={`Por que não pode em ${project}?`} optional>
          {({ id }) => (
            <Textarea
              id={id}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ajuda o gestor a reorganizar a escala."
              className="text-base"
            />
          )}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" size="lg" onClick={() => setDeclining(false)}>
            Voltar
          </Button>
          <Button variant="danger" size="lg" loading={pending} onClick={() => send(false)}>
            Recusar
          </Button>
        </div>
      </div>
    );

  if (withdrawOnly)
    return (
      <Button variant="ghost" onClick={() => setDeclining(true)}>
        Não vou mais poder ir
      </Button>
    );

  return (
    <div className="flex flex-col gap-2">
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="lg" onClick={() => setDeclining(true)}>
          <X /> Não posso
        </Button>
        <Button size="lg" loading={pending} onClick={() => send(true)}>
          <Check /> Confirmar
        </Button>
      </div>
    </div>
  );
}
