"use client";

import { Building2, ExternalLink, FileText, PencilRuler, Plus, Printer } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { LABEL_SIZES } from "@mais/core/accreditation";
import { PrinterControl, usePrinter } from "@/components/accreditation/printer";
import { Button, Field, FormSection, Input, Notice } from "@/components/ui";
import { Select, Switch } from "@/components/ui/controls";
import { toast } from "@/components/ui/toast";
import { rasterizeSvg } from "@/lib/printing/print-client";
import type { AccreditationConfig } from "@/server/accreditation";
import { createLabelTemplate, saveAccreditationSettings, testPrint } from "../actions";

type Option = { value: string; label: string };
const AUTO = "__auto__";

/**
 * Etiquetas do credenciamento: qual modelo o balcão e o totem imprimem, novos
 * modelos por tamanho (ajustados no editor visual), prévia fiel em 203 dpi,
 * teste na impressora deste aparelho e lote agrupado por empresa.
 */
export function LabelSettings({
  tenant,
  projectId,
  canEdit,
  documents,
  config,
  current,
  preview,
  activeCount,
  labels,
  badges,
  editorBase,
  batchHref,
}: {
  tenant: string;
  projectId: string;
  canEdit: boolean;
  documents: boolean;
  config: AccreditationConfig;
  current: { id: string | null; name: string; builtin: boolean; width: number; height: number };
  preview: { svg: string; widthMm: number; heightMm: number };
  activeCount: number;
  labels: Option[];
  badges: Option[];
  editorBase: string;
  batchHref: string | null;
}) {
  const router = useRouter();
  const printer = usePrinter("LABEL");
  const [pending, start] = useTransition();
  const [labelId, setLabelId] = useState(config.labelTemplateId ?? AUTO);
  const [badgeId, setBadgeId] = useState(config.badgeTemplateId ?? AUTO);
  const [mode, setMode] = useState<"LABEL" | "BADGE">(config.deskPrintMode);
  const [darkness, setDarkness] = useState(String(config.zplDarkness));
  const [size, setSize] = useState("80x40");
  const [withQr, setWithQr] = useState(true);
  const [testing, setTesting] = useState(false);
  const [dots, setDots] = useState(false);
  const canvasHost = useRef<HTMLDivElement>(null);

  // Prévia fiel: o mesmo bitmap preto e branco que vai para a Zebra
  useEffect(() => {
    if (!dots) return;
    let alive = true;
    void rasterizeSvg(preview).then(({ canvas }) => {
      if (!alive || !canvasHost.current) return;
      canvas.className = "h-auto w-full [image-rendering:pixelated]";
      canvas.setAttribute("aria-label", "Prévia em 203 dpi");
      canvasHost.current.replaceChildren(canvas);
    });
    return () => {
      alive = false;
    };
  }, [dots, preview]);

  function save() {
    start(async () => {
      const r = await saveAccreditationSettings({
        tenant,
        projectId,
        labelTemplateId: labelId === AUTO ? null : labelId,
        badgeTemplateId: badgeId === AUTO ? null : badgeId,
        deskPrintMode: mode,
        zplDarkness: Math.max(-30, Math.min(30, Math.round(Number(darkness) || 0))),
        faceRetentionDays: config.faceRetentionDays,
        faceSelfEnrollment: config.faceSelfEnrollment,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Configuração salva.");
      router.refresh();
    });
  }

  function create() {
    const [w, h] = size.split("x").map(Number);
    start(async () => {
      const r = await createLabelTemplate({
        tenant,
        projectId,
        width: w ?? 80,
        height: h ?? 40,
        qr: withQr,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Etiqueta criada e posta em uso. Ajuste o desenho no editor.");
      setLabelId(r.data.id);
      router.refresh();
    });
  }

  async function test() {
    setTesting(true);
    try {
      await printer.run(async (driver) => {
        const r = await testPrint({
          tenant,
          projectId,
          driver: driver === "PDF" ? "BROWSER" : driver,
        });
        if (!r.ok) throw new Error(r.error);
        return r.data;
      });
      toast.success("Etiqueta de teste enviada.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível imprimir o teste.");
    } finally {
      setTesting(false);
    }
  }

  const ratio = preview.widthMm / preview.heightMm;

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0">
        <FormSection
          title="Modelo em uso"
          description="O balcão e os totens imprimem este modelo. Sem escolha, vale o padrão do projeto ou do cliente."
        >
          <Field label="Etiqueta (térmica)">
            {(i) => (
              <Select
                id={i.id}
                value={labelId}
                onValueChange={setLabelId}
                disabled={!canEdit}
                options={[
                  { value: AUTO, label: "Automático (padrão do projeto ou do cliente)" },
                  ...labels,
                ]}
              />
            )}
          </Field>
          <Field
            label="O balcão imprime"
            hint="Crachá completo sai em jato de tinta/laser pelo navegador ou PDF."
          >
            {(i) => (
              <Select
                id={i.id}
                value={mode}
                onValueChange={(v) => setMode(v === "BADGE" ? "BADGE" : "LABEL")}
                disabled={!canEdit}
                options={[
                  { value: "LABEL", label: "Etiqueta para colar no crachá" },
                  { value: "BADGE", label: "Crachá completo" },
                ]}
              />
            )}
          </Field>
          {mode === "BADGE" && (
            <Field label="Crachá">
              {(i) => (
                <Select
                  id={i.id}
                  value={badgeId}
                  onValueChange={setBadgeId}
                  disabled={!canEdit}
                  options={[{ value: AUTO, label: "Automático" }, ...badges]}
                />
              )}
            </Field>
          )}
          <Field
            label="Escurecimento na Zebra"
            hint="Ajuste fino de −30 a 30 (só na impressão direta pela USB). Aumente se a etiqueta sair clara."
          >
            {(i) => (
              <Input
                id={i.id}
                type="number"
                inputMode="numeric"
                min={-30}
                max={30}
                className="w-28"
                value={darkness}
                onChange={(e) => setDarkness(e.target.value)}
                disabled={!canEdit}
              />
            )}
          </Field>
          {canEdit && (
            <div>
              <Button loading={pending} onClick={save}>
                Salvar
              </Button>
            </div>
          )}
        </FormSection>

        {canEdit && (
          <FormSection
            title="Nova etiqueta"
            description="Comece pelo tamanho do rolo. O modelo já vem com nome, empresa, cargo, faixa da categoria e QR — ajuste no editor visual."
          >
            {documents ? (
              <>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tamanho">
                  {LABEL_SIZES.map((s) => {
                    const v = `${s.width}x${s.height}`;
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={size === v}
                        onClick={() => setSize(v)}
                        className="border-border-strong aria-checked:border-brand aria-checked:bg-brand-subtle aria-checked:text-brand-subtle-fg hover:bg-hover focus-visible:outline-brand-ring tabular h-10 rounded-sm border px-3 text-sm font-medium focus-visible:outline-2"
                      >
                        {s.width} × {s.height}
                      </button>
                    );
                  })}
                </div>
                <label className="flex items-center gap-3 text-sm">
                  <Switch checked={withQr} onCheckedChange={setWithQr} />
                  QR code e código de 6 dígitos à direita
                </label>
                <div>
                  <Button variant="secondary" loading={pending} onClick={create}>
                    <Plus /> Criar etiqueta {size.replace("x", " × ")} mm
                  </Button>
                </div>
              </>
            ) : (
              <Notice tone="info" title="Modelos personalizados dependem do módulo de Documentos">
                Sem ele, o balcão e o totem imprimem a etiqueta 80 × 40 mm padrão da plataforma.
              </Notice>
            )}
          </FormSection>
        )}

        <FormSection
          title="Lote por empresa"
          description="Todas as etiquetas ativas, agrupadas por empresa em ordem alfabética — para deixar prontas antes do evento."
        >
          {batchHref ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" asChild>
                <a href={`${batchHref}&formato=thermal`} target="_blank" rel="noopener noreferrer">
                  <Printer /> Imprimir {activeCount} etiqueta(s) na térmica
                </a>
              </Button>
              <Button variant="ghost" asChild>
                <a href={`${batchHref}&formato=pdf`} target="_blank" rel="noopener noreferrer">
                  <FileText /> Gerar PDF
                </a>
              </Button>
            </div>
          ) : (
            <p className="text-fg-subtle text-sm">
              Crie uma etiqueta do projeto para imprimir em lote. A padrão da plataforma serve só
              para o balcão e o totem.
            </p>
          )}
          <p className="text-fg-subtle flex items-center gap-1.5 text-xs">
            <Building2 className="size-3.5" /> O lote abre numa nova aba com a impressão no tamanho
            exato da etiqueta.
          </p>
        </FormSection>
      </div>

      <aside className="flex flex-col gap-4">
        <div className="border-border bg-surface rounded-lg border p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-fg-subtle text-xs font-medium">Prévia com dados de exemplo</p>
              <p className="truncate font-medium">{current.name}</p>
              <p className="text-fg-subtle tabular text-sm">
                {current.width} × {current.height} mm
              </p>
            </div>
            {current.id && documents && (
              <Button variant="ghost" size="sm" asChild>
                <a href={`${editorBase}/${current.id}`}>
                  <PencilRuler /> Editar
                </a>
              </Button>
            )}
          </div>
          <div className="bg-surface-sunken mt-4 grid place-items-center rounded-md p-4">
            <div
              className="w-full max-w-[360px] bg-white shadow-sm"
              style={{ aspectRatio: String(ratio) }}
            >
              {dots ? (
                <div ref={canvasHost} className="size-full" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt={`Prévia da etiqueta ${current.name}`}
                  className="size-full"
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg)}`}
                />
              )}
            </div>
          </div>
          <label className="mt-3 flex items-center gap-3 text-sm">
            <Switch checked={dots} onCheckedChange={setDots} />
            Ver como sai na térmica (203 dpi, preto e branco)
          </label>
        </div>

        <div className="border-border bg-surface flex flex-col gap-3 rounded-lg border p-5">
          <p className="font-medium">Teste nesta impressora</p>
          <PrinterControl printer={printer} onError={(m) => toast.error(m)} />
          <Button variant="secondary" loading={testing} onClick={() => void test()}>
            <Printer /> Imprimir etiqueta de teste
          </Button>
          {documents && (
            <a
              className="text-brand-text inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
              href={`/api/documents/calibration?tenant=${encodeURIComponent(tenant)}&page=${encodeURIComponent(
                JSON.stringify({ width: current.width, height: current.height }),
              )}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Página de calibração (régua e cruz) <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </aside>
    </div>
  );
}
