"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CREW_KIND_LABEL, CREW_KINDS, SUGGESTED_SKILLS, type CrewKind } from "@mais/core/teams";
import { saveCrewMember } from "@/app/console/[ws]/equipes/actions";
import { Button, Field, Input } from "@/components/ui";
import { Select, Switch } from "@/components/ui/controls";
import { Sheet } from "@/components/ui/overlay";
import { TextField, useRunAction } from "@/components/travel/kit";

export type CrewMemberForm = {
  id: string | null;
  name: string;
  email: string;
  phone: string;
  kind: CrewKind;
  skills: string[];
  city: string;
  notes: string;
  active: boolean;
  ownerUserId: string | null;
  dailyRate: string;
};

export const BLANK_MEMBER: CrewMemberForm = {
  id: null,
  name: "",
  email: "",
  phone: "",
  kind: "FREELANCER",
  skills: [],
  city: "",
  notes: "",
  active: true,
  ownerUserId: null,
  dailyRate: "",
};

export function CrewMemberSheet({
  ws,
  initial,
  managers,
  canChooseOwner,
  onClose,
}: {
  ws: string;
  initial: CrewMemberForm;
  managers: { userId: string; name: string }[];
  canChooseOwner: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [f, setF] = useState(initial);
  const [skill, setSkill] = useState("");
  const { run, pending, errors } = useRunAction();
  const set =
    <K extends keyof CrewMemberForm>(k: K) =>
    (v: CrewMemberForm[K]) =>
      setF((x) => ({ ...x, [k]: v }));

  function addSkill(raw: string) {
    const s = raw.trim();
    setSkill("");
    if (!s || f.skills.some((x) => x.toLowerCase() === s.toLowerCase())) return;
    setF((x) => ({ ...x, skills: [...x.skills, s] }));
  }

  const submit = () =>
    run(() => saveCrewMember({ ws, ...f }), {
      success: f.id ? "Cadastro atualizado." : "Pessoa adicionada à equipe.",
      onSuccess: (d) => {
        onClose();
        if (!f.id && d.id) router.push(`/console/${ws}/equipes/${d.id}`);
      },
    });

  const suggestions = SUGGESTED_SKILLS.filter((s) => !f.skills.includes(s));

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={f.id ? "Editar cadastro" : "Nova pessoa na equipe"}
      description="Informe e-mail ou celular: é por eles que a pessoa recebe o acesso à escala."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={pending} onClick={submit}>
            {f.id ? "Salvar" : "Adicionar"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label="Nome completo"
          value={f.name}
          onChange={set("name")}
          error={errors.name}
          autoComplete="off"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="E-mail"
            type="email"
            value={f.email}
            onChange={set("email")}
            error={errors.email}
            optional
          />
          <TextField
            label="Celular (WhatsApp)"
            value={f.phone}
            onChange={set("phone")}
            error={errors.phone}
            placeholder="(11) 99999-8888"
            inputMode="tel"
            optional
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Vínculo">
            {({ id }) => (
              <Select
                id={id}
                value={f.kind}
                onValueChange={(v) => set("kind")(v as CrewKind)}
                options={CREW_KINDS.map((k) => ({ value: k, label: CREW_KIND_LABEL[k] }))}
              />
            )}
          </Field>
          <TextField label="Cidade" value={f.city} onChange={set("city")} optional />
        </div>
        <Field label="Funções e habilidades" hint="Servem para filtrar quem cobre cada posição.">
          {({ id, describedBy }) => (
            <div className="flex flex-col gap-2">
              {f.skills.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Funções escolhidas">
                  {f.skills.map((s) => (
                    <li key={s}>
                      <span className="border-border-strong bg-surface-muted inline-flex h-7 items-center gap-1 rounded-full border pr-1 pl-2.5 text-sm">
                        {s}
                        <button
                          type="button"
                          className="text-fg-subtle hover:text-fg hover:bg-hover grid size-5 place-items-center rounded-full"
                          aria-label={`Remover ${s}`}
                          onClick={() =>
                            setF((x) => ({ ...x, skills: x.skills.filter((y) => y !== s) }))
                          }
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Input
                id={id}
                aria-describedby={describedBy}
                value={skill}
                placeholder="Digite e tecle Enter"
                onChange={(e) => setSkill(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addSkill(skill);
                  }
                }}
                onBlur={() => skill && addSkill(skill)}
              />
              {suggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => addSkill(s)}
                      className="text-fg-muted hover:text-fg border-border-strong hover:bg-hover h-7 rounded-full border border-dashed px-2.5 text-sm"
                    >
                      + {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {canChooseOwner ? (
            <Field label="Gestor responsável" hint="Outros gestores pedem empréstimo para escalar.">
              {({ id }) => (
                <Select
                  id={id}
                  value={f.ownerUserId ?? "none"}
                  onValueChange={(v) => set("ownerUserId")(v === "none" ? null : v)}
                  options={[
                    { value: "none", label: "Sem responsável" },
                    ...managers.map((m) => ({ value: m.userId, label: m.name })),
                  ]}
                />
              )}
            </Field>
          ) : (
            <p className="text-fg-subtle text-sm sm:pt-7">Você será o gestor responsável.</p>
          )}
          <TextField
            label="Diária de referência (R$)"
            value={f.dailyRate}
            onChange={set("dailyRate")}
            error={errors.dailyRate}
            placeholder="350,00"
            inputMode="decimal"
            hint="Só referência; não gera cobrança."
            optional
          />
        </div>
        <TextField label="Observações" value={f.notes} onChange={set("notes")} multiline optional />
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-medium">Ativo</span>
            <span className="text-fg-subtle block text-xs">
              Inativos não podem ser escalados nem entrar na área do colaborador.
            </span>
          </span>
          <Switch checked={f.active} onCheckedChange={set("active")} aria-label="Ativo" />
        </label>
      </div>
    </Sheet>
  );
}
