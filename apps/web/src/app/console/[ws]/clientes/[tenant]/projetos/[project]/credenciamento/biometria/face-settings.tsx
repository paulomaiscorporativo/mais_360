"use client";

import { ShieldCheck, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FACE_RETENTION_RANGE } from "@mais/core/accreditation";
import { Button, Field, FormSection, Input, Notice, Stat } from "@/components/ui";
import { Switch } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/overlay";
import { toast } from "@/components/ui/toast";
import type { AccreditationConfig } from "@/server/accreditation";
import { purgeFaces, saveAccreditationSettings } from "../actions";

const SOURCE: Record<string, string> = {
  convite: "Pelo convite/credencial",
  inscricao: "Na inscrição",
  balcao: "No balcão",
  totem: "No totem",
  outro: "Outros",
};

/**
 * Biometria do projeto (LGPD): adesão, prazo de exclusão automática, selfie
 * na credencial pública e exclusão total sob demanda.
 */
export function FaceSettings({
  tenant,
  projectId,
  canEdit,
  canPurge,
  config,
  stats,
  sources,
  purgeAt,
  timeZone,
}: {
  tenant: string;
  projectId: string;
  canEdit: boolean;
  canPurge: boolean;
  config: AccreditationConfig;
  stats: { enrolled: number; active: number };
  sources: Record<string, number>;
  purgeAt: string | null;
  timeZone: string;
}) {
  const router = useRouter();
  const [days, setDays] = useState(String(config.faceRetentionDays));
  const [selfie, setSelfie] = useState(config.faceSelfEnrollment);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const pct = stats.active ? Math.round((stats.enrolled / stats.active) * 100) : 0;

  function save() {
    start(async () => {
      const r = await saveAccreditationSettings({
        tenant,
        projectId,
        labelTemplateId: config.labelTemplateId,
        badgeTemplateId: config.badgeTemplateId,
        deskPrintMode: config.deskPrintMode,
        zplDarkness: config.zplDarkness,
        faceRetentionDays: Number(days),
        faceSelfEnrollment: selfie,
      });
      if (!r.ok) return setError(r.fieldErrors?.faceRetentionDays ?? r.error);
      setError(null);
      toast.success("Configuração da biometria salva.");
      router.refresh();
    });
  }

  return (
    <div className="max-w-4xl">
      <div className="border-border bg-surface mb-8 grid gap-6 rounded-lg border p-5 sm:grid-cols-3">
        <Stat
          label="Rostos cadastrados"
          value={`${stats.enrolled} / ${stats.active}`}
          hint={`${pct}% dos inscritos ativos`}
        />
        <div className="sm:col-span-2">
          <p className="text-fg-subtle text-xs font-medium">Origem dos cadastros</p>
          {stats.enrolled ? (
            <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {Object.entries(sources).map(([k, n]) => (
                <li key={k}>
                  {SOURCE[k] ?? k}: <span className="tabular font-semibold">{n}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-fg-muted mt-1 text-sm">
              Ninguém cadastrou o rosto ainda. A selfie aparece na credencial digital de cada
              inscrito; no balcão, use “Rosto para o totem”.
            </p>
          )}
        </div>
      </div>

      <FormSection
        title="Privacidade"
        description="Biometria é dado sensível (LGPD, art. 11). Só com consentimento específico, para o check-in deste projeto."
      >
        <Notice tone="info" icon={<ShieldCheck />} title="O que a plataforma guarda">
          Só a assinatura numérica do rosto (128 números), cifrada. A foto nunca sai do aparelho da
          pessoa. A comparação é feita no servidor, só entre os inscritos deste projeto. Quem não
          consente usa o QR ou o código de 6 dígitos.
        </Notice>
        <Field
          label="Apagar automaticamente"
          hint={
            purgeAt
              ? `Dias após o fim do projeto. Com o valor salvo, a exclusão acontece em ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone }).format(new Date(purgeAt))}.`
              : "Dias após o fim do projeto. Sem data no projeto, contamos a partir de cada cadastro."
          }
          error={error}
        >
          {(i) => (
            <div className="flex items-center gap-2">
              <Input
                id={i.id}
                aria-describedby={i.describedBy}
                aria-invalid={i.invalid || undefined}
                type="number"
                inputMode="numeric"
                min={FACE_RETENTION_RANGE.min}
                max={FACE_RETENTION_RANGE.max}
                className="w-24"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                disabled={!canEdit}
              />
              <span className="text-fg-muted text-sm">dias</span>
            </div>
          )}
        </Field>
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-medium">
              Oferecer a selfie na credencial digital
            </span>
            <span className="text-fg-subtle text-xs">
              O inscrito cadastra o rosto pelo próprio celular, com o termo de consentimento.
            </span>
          </span>
          <Switch checked={selfie} onCheckedChange={setSelfie} disabled={!canEdit} />
        </label>
        {canEdit && (
          <div>
            <Button loading={pending} onClick={save}>
              Salvar
            </Button>
          </div>
        )}
      </FormSection>

      {canPurge && (
        <FormSection
          title="Apagar agora"
          description="Remove todos os cadastros faciais do projeto. O totem passa a aceitar só QR e código."
        >
          <div>
            <Button
              variant="danger-ghost"
              disabled={!stats.enrolled}
              onClick={() => {
                setTyped("");
                setConfirm(true);
              }}
            >
              <Trash2 /> Apagar {stats.enrolled} cadastro(s) facial(is)
            </Button>
          </div>
        </FormSection>
      )}

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Apagar toda a biometria do projeto?"
        description={`Os ${stats.enrolled} cadastros faciais serão apagados de vez. Para confirmar, digite APAGAR.`}
        confirmLabel="Apagar tudo"
        tone="danger"
        loading={pending}
        onConfirm={() =>
          start(async () => {
            if (typed !== "APAGAR") return void toast.error("Digite APAGAR para confirmar.");
            const r = await purgeFaces({ tenant, projectId, confirm: "APAGAR" });
            if (!r.ok) return void toast.error(r.error);
            toast.success(`${r.data} cadastro(s) apagado(s).`);
            setConfirm(false);
            router.refresh();
          })
        }
      >
        <Input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-label="Digite APAGAR para confirmar"
          placeholder="APAGAR"
          autoComplete="off"
        />
      </ConfirmDialog>
    </div>
  );
}
