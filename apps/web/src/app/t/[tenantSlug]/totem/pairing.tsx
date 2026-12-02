"use client";

import { Link2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Input } from "@/components/ui";
import { pairKioskAction } from "./actions";

/** Primeira abertura no aparelho: digita o código mostrado no console. */
export function Pairing({ tenantSlug }: { tenantSlug: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const r = await pairKioskAction({ tenantSlug, code });
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <main className="grid min-h-dvh place-items-center px-6 py-10">
      <form onSubmit={submit} className="flex w-full max-w-md flex-col gap-6">
        <div className="bg-brand-subtle text-brand-subtle-fg grid size-14 place-items-center rounded-lg">
          <Link2 className="size-7" />
        </div>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Parear este totem</h1>
          <p className="text-fg-muted mt-2 text-lg">
            No console, abra o projeto › Totens › Parear e digite aqui o código de 8 caracteres.
          </p>
        </div>
        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium">Código de pareamento</span>
          <Input
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="K7QM-2XPA"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={9}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? "pair-error" : undefined}
            className="h-16 text-center font-mono text-3xl tracking-[0.3em] uppercase"
          />
        </label>
        {error && (
          <p id="pair-error" role="alert" className="text-danger text-base font-medium">
            {error}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          loading={pending}
          disabled={code.replace(/-/g, "").length < 8}
        >
          Parear
        </Button>
      </form>
    </main>
  );
}
