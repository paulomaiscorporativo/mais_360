"use client";

import { Camera, CheckCircle2, ScanFace, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { FaceCapture } from "@/components/accreditation/face-capture";
import { Button } from "@/components/ui";
import { Checkbox } from "@/components/ui/controls";
import { toast } from "@/components/ui/toast";
import { enrollMyFace, removeMyFace } from "./face-actions";

/**
 * Selfie para o check-in pelo rosto no totem, com consentimento específico e
 * destacado (LGPD art. 11). Nenhuma foto sai do celular: só a assinatura.
 */
export function FaceEnroll({
  tenantSlug,
  token,
  enrolledUntil,
  deleteAt,
  timeZone,
}: {
  tenantSlug: string;
  token: string;
  enrolledUntil: string | null;
  deleteAt: string;
  timeZone: string;
}) {
  const [until, setUntil] = useState(enrolledUntil);
  const [consent, setConsent] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const date = (iso: string) =>
    new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", timeZone }).format(
      new Date(iso),
    );

  async function save(descriptors: number[][]) {
    setSaving(true);
    const r = await enrollMyFace({ tenantSlug, token, descriptors, consent: true });
    setSaving(false);
    setOpen(false);
    if (!r.ok) return void toast.error(r.error);
    setUntil(r.data.expiresAt);
    toast.success("Rosto cadastrado. No evento, é só olhar para a câmera do totem.");
  }

  async function remove() {
    const r = await removeMyFace({ tenantSlug, token });
    if (!r.ok) return void toast.error(r.error);
    setUntil(null);
    setConsent(false);
    toast.success("Cadastro do rosto apagado.");
  }

  return (
    <section
      id="rosto"
      aria-labelledby="rosto-titulo"
      className="border-border scroll-mt-6 rounded-xl border p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span className="bg-brand-subtle text-brand-subtle-fg grid size-10 shrink-0 place-items-center rounded-md">
          <ScanFace className="size-5" />
        </span>
        <div>
          <h2 id="rosto-titulo" className="text-lg font-semibold">
            Check-in pelo rosto
          </h2>
          <p className="text-fg-muted text-base">
            Opcional. Cadastre uma selfie e, no evento, é só olhar para a câmera do totem.
          </p>
        </div>
      </div>

      {until ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-success flex items-center gap-2 text-base font-medium">
            <CheckCircle2 className="size-5" /> Rosto cadastrado
          </p>
          <p className="text-fg-muted text-sm">
            Apagamos automaticamente em {date(until)}. Você pode apagar antes, quando quiser.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setOpen(true)} disabled={open}>
              Refazer a selfie
            </Button>
            <Button variant="danger-ghost" onClick={() => void remove()}>
              Apagar meu rosto
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <div className="border-info-border bg-info-bg rounded-lg border px-4 py-3">
            <p className="text-info flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="size-4" /> Uso da sua biometria
            </p>
            <ul className="text-fg-muted mt-2 list-disc space-y-1 pl-5 text-sm">
              <li>
                Biometria facial é dado pessoal sensível. Só usamos para o seu check-in neste
                evento.
              </li>
              <li>
                A foto não é enviada nem guardada: o celular transforma o rosto numa sequência de
                números, que guardamos cifrada.
              </li>
              <li>Apagamos tudo automaticamente em {date(deleteAt)}, ou antes, se você pedir.</li>
              <li>Não quer? Sem problema: use o QR ou o código do seu crachá digital.</li>
            </ul>
          </div>
          <label className="flex items-start gap-3 text-base">
            <Checkbox
              checked={consent}
              onCheckedChange={(v) => setConsent(v === true)}
              className="mt-0.5"
              aria-describedby="rosto-titulo"
            />
            <span>
              Autorizo o uso da minha biometria facial para o check-in neste evento, nas condições
              acima.
            </span>
          </label>
          {!open && (
            <Button size="lg" disabled={!consent} onClick={() => setOpen(true)}>
              <Camera /> Tirar a selfie
            </Button>
          )}
        </div>
      )}

      {open && (consent || until) && (
        <div className="mt-5 flex flex-col items-center gap-3">
          <FaceCapture mode="enroll" paused={saving} onDescriptors={(d) => void save(d)} />
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
        </div>
      )}
    </section>
  );
}
