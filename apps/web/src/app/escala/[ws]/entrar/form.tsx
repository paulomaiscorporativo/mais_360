"use client";

import { ArrowLeft, Mail, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Field, Input, Notice } from "@/components/ui";
import { askCrewCode, enterWithCode } from "../../actions";

export function EnterForm({ ws }: { ws: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"contact" | "code">("contact");
  const [contact, setContact] = useState("");
  const [code, setCode] = useState("");
  const [channel, setChannel] = useState<"EMAIL" | "WHATSAPP">("EMAIL");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (step === "code")
    return (
      <form
        className="mt-8 flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const r = await enterWithCode({ ws, code });
            if (!r.ok) return setError(r.fieldErrors?.code ?? r.error);
            router.replace(r.data.href);
          });
        }}
      >
        <Notice tone="info" icon={channel === "EMAIL" ? <Mail /> : <MessageCircle />}>
          Se {contact} estiver cadastrado na equipe, o código chega em instantes
          {channel === "EMAIL" ? " por e-mail (confira o spam)" : " pelo WhatsApp"}. Vale por 15
          minutos.
        </Notice>
        <Field label="Código de 6 números" error={error}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              className="h-14 text-center font-mono text-2xl tracking-[0.4em]"
            />
          )}
        </Field>
        <Button type="submit" size="lg" block loading={pending} disabled={code.length !== 6}>
          Entrar
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          block
          onClick={() => {
            setStep("contact");
            setCode("");
            setError(null);
          }}
        >
          <ArrowLeft /> Usar outro contato ou pedir novo código
        </Button>
      </form>
    );

  return (
    <form
      className="mt-8 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await askCrewCode({ ws, contact });
          if (!r.ok) return setError(r.fieldErrors?.contact ?? r.error);
          setChannel(r.data.channel);
          setStep("code");
        });
      }}
    >
      <Field label="E-mail ou celular cadastrado" error={error}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder="voce@email.com ou (11) 99999-8888"
            autoComplete="username"
            autoFocus
            className="h-12 text-base"
          />
        )}
      </Field>
      <Button type="submit" size="lg" block loading={pending} disabled={contact.trim().length < 3}>
        Receber código
      </Button>
      <p className="text-fg-subtle text-sm">
        Celular recebe pelo WhatsApp; e-mail recebe na caixa de entrada. Não tem cadastro? Fale com
        o gestor da sua equipe.
      </p>
    </form>
  );
}
