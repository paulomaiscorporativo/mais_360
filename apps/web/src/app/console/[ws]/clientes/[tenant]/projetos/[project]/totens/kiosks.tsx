"use client";

import {
  Copy,
  KeyRound,
  Link2Off,
  MoreHorizontal,
  Plus,
  Power,
  ScanFace,
  Settings2,
  Trash2,
  Tv,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { FACE_STRICTNESS } from "@mais/core/accreditation";
import { Badge, Button, EmptyState, Field, Input, Notice } from "@/components/ui";
import { Checkbox, Select, Switch } from "@/components/ui/controls";
import {
  ConfirmDialog,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Sheet,
} from "@/components/ui/overlay";
import { toast } from "@/components/ui/toast";
import {
  createKiosk,
  deleteKiosk,
  newPairingCode,
  setKioskEnabled,
  unpairKiosk,
  updateKiosk,
  type KioskConfigInput,
} from "./actions";

type Method = "FACE" | "QR" | "LOGIN";
type Driver = "AUTO" | "WEBUSB_ZPL" | "BROWSER_KIOSK" | "PDF";

export type KioskView = {
  id: string;
  name: string;
  location: string;
  welcomeTitle: string;
  status: "PENDING_PAIRING" | "ACTIVE" | "DISABLED";
  pairedAt: string | null;
  lastSeenAt: string | null;
  methods: Method[];
  printEnabled: boolean;
  printMode: "LABEL" | "BADGE";
  printerDriver: Driver;
  labelTemplateId: string | null;
  badgeTemplateId: string | null;
  faceThreshold: number;
  faceMargin: number;
  livenessRequired: boolean;
  confirmBeforePrint: boolean;
  allowReprint: boolean;
  idleSeconds: number;
  maxCodeFailures: number;
  stats: { checkins: number; failures: number; rejected: number; prints: number };
};

type Option = { value: string; label: string };
type Config = Omit<KioskConfigInput, "location" | "welcomeTitle"> & {
  location: string;
  welcomeTitle: string;
};

const AUTO = "__auto__";

const DEFAULTS: Config = {
  name: "",
  location: "",
  welcomeTitle: "",
  methods: ["QR", "LOGIN"],
  printEnabled: true,
  printMode: "LABEL",
  printerDriver: "AUTO",
  labelTemplateId: null,
  badgeTemplateId: null,
  faceThreshold: FACE_STRICTNESS.NORMAL,
  faceMargin: 0.06,
  livenessRequired: false,
  confirmBeforePrint: true,
  allowReprint: false,
  idleSeconds: 20,
  maxCodeFailures: 12,
};

const DRIVERS: { value: Driver; label: string }[] = [
  { value: "AUTO", label: "Automático (Android → USB; Windows → navegador)" },
  { value: "WEBUSB_ZPL", label: "Zebra direto pela USB (Android, ZPL)" },
  { value: "BROWSER_KIOSK", label: "Impressora do sistema (Chrome --kiosk-printing)" },
  { value: "PDF", label: "PDF (último recurso)" },
];

const METHOD_LABEL: Record<Method, string> = {
  FACE: "Rosto",
  QR: "QR do crachá digital",
  LOGIN: "Código de 6 dígitos",
};

function seenLabel(iso: string | null) {
  if (!iso) return "nunca conectado";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 2) return "on-line agora";
  if (min < 60) return `visto há ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `visto há ${h} h` : `visto há ${Math.round(h / 24)} dias`;
}

export function Kiosks({
  tenant,
  projectId,
  canEdit,
  faceAvailable,
  kioskUrl,
  kiosks,
  labels,
  badges,
}: {
  tenant: string;
  projectId: string;
  canEdit: boolean;
  faceAvailable: boolean;
  kioskUrl: string;
  timeZone: string;
  kiosks: KioskView[];
  labels: Option[];
  badges: Option[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<KioskView | "new" | null>(null);
  const [pairing, setPairing] = useState<{
    kiosk: KioskView;
    code: string;
    expiresAt: string;
  } | null>(null);
  const [removing, setRemoving] = useState<KioskView | null>(null);
  const [pending, start] = useTransition();

  // "Visto há…" sem precisar recarregar
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "Não foi possível concluir.");
      toast.success(done);
      router.refresh();
    });
  }

  function pair(k: KioskView) {
    start(async () => {
      const r = await newPairingCode({ tenant, projectId, id: k.id });
      if (!r.ok) return void toast.error(r.error);
      setPairing({ kiosk: k, ...r.data });
    });
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(kioskUrl);
      toast.success("Endereço do totem copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o endereço e copie manualmente.");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold">Totens de autocredenciamento</h2>
          <p className="text-fg-muted mt-1 text-base">
            Abra o endereço abaixo no tablet ou no computador do totem e digite o código de
            pareamento. O check-in feito no totem é o mesmo do balcão e dos convites.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="bg-surface-sunken rounded-sm px-2 py-1 font-mono text-sm break-all">
              {kioskUrl}
            </code>
            <Button variant="ghost" size="sm" onClick={() => void copyUrl()}>
              <Copy /> Copiar
            </Button>
          </div>
        </div>
        {canEdit && (
          <Button onClick={() => setEditing("new")}>
            <Plus /> Novo totem
          </Button>
        )}
      </div>

      {!faceAvailable && (
        <Notice tone="info" icon={<ScanFace />}>
          O reconhecimento facial está desligado neste projeto: os totens usam o QR do crachá
          digital e o código de 6 dígitos. Ligue “Reconhecimento facial” nas configurações do
          projeto para oferecer o rosto.
        </Notice>
      )}

      {kiosks.length === 0 ? (
        <EmptyState
          icon={<Tv />}
          title="Nenhum totem cadastrado"
          description="Cadastre um totem para cada aparelho de autoatendimento. Depois, pareie o aparelho com o código que aparece aqui."
          action={
            canEdit ? (
              <Button onClick={() => setEditing("new")}>
                <Plus /> Cadastrar o primeiro totem
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {kiosks.map((k) => (
            <li
              key={k.id}
              className="border-border bg-surface flex flex-col gap-4 rounded-lg border p-5"
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {k.name}
                    {k.status === "ACTIVE" ? (
                      <Badge tone="success" size="sm" dot>
                        Pareado
                      </Badge>
                    ) : k.status === "DISABLED" ? (
                      <Badge tone="danger" size="sm">
                        Desativado
                      </Badge>
                    ) : (
                      <Badge tone="warning" size="sm">
                        Aguardando pareamento
                      </Badge>
                    )}
                  </p>
                  <p className="text-fg-subtle text-sm">
                    {[k.location, k.status === "ACTIVE" ? seenLabel(k.lastSeenAt) : null]
                      .filter(Boolean)
                      .join(" · ") || "Sem local definido"}
                  </p>
                </div>
                {canEdit && (
                  <Menu>
                    <MenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Ações de ${k.name}`}>
                        <MoreHorizontal />
                      </Button>
                    </MenuTrigger>
                    <MenuContent>
                      <MenuItem onSelect={() => setEditing(k)}>
                        <Settings2 /> Configurar
                      </MenuItem>
                      {k.status !== "DISABLED" && (
                        <MenuItem onSelect={() => pair(k)}>
                          <KeyRound /> {k.status === "ACTIVE" ? "Parear outro aparelho" : "Parear"}
                        </MenuItem>
                      )}
                      {k.pairedAt && (
                        <MenuItem
                          onSelect={() =>
                            act(
                              () => unpairKiosk({ tenant, projectId, id: k.id }),
                              "Aparelho desconectado.",
                            )
                          }
                        >
                          <Link2Off /> Desfazer pareamento
                        </MenuItem>
                      )}
                      <MenuItem
                        onSelect={() =>
                          act(
                            () =>
                              setKioskEnabled({
                                tenant,
                                projectId,
                                id: k.id,
                                enabled: k.status === "DISABLED",
                              }),
                            k.status === "DISABLED" ? "Totem reativado." : "Totem desativado.",
                          )
                        }
                      >
                        <Power /> {k.status === "DISABLED" ? "Reativar" : "Desativar"}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem tone="danger" onSelect={() => setRemoving(k)}>
                        <Trash2 /> Excluir
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Check-ins (24 h)", k.stats.checkins],
                  ["Etiquetas", k.stats.prints],
                  ["Não reconhecidos", k.stats.failures],
                  ["“Não sou eu”", k.stats.rejected],
                ].map(([label, value]) => (
                  <div key={label as string}>
                    <dt className="text-fg-subtle text-xs">{label}</dt>
                    <dd className="tabular text-lg font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-fg-muted text-sm">
                {k.methods.map((m) => METHOD_LABEL[m]).join(" · ")}
                {" — "}
                {k.printEnabled
                  ? k.printMode === "BADGE"
                    ? "imprime crachá"
                    : "imprime etiqueta"
                  : "sem impressão"}
                {k.allowReprint ? ", segunda via com confirmação" : ""}
              </p>
              {canEdit && k.status === "PENDING_PAIRING" && (
                <div>
                  <Button variant="subtle" size="sm" loading={pending} onClick={() => pair(k)}>
                    <KeyRound /> Gerar código de pareamento
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <KioskSheet
          key={editing === "new" ? "new" : editing.id}
          kiosk={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          tenant={tenant}
          projectId={projectId}
          faceAvailable={faceAvailable}
          labels={labels}
          badges={badges}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}

      <Sheet
        open={!!pairing}
        onOpenChange={(o) => !o && setPairing(null)}
        title={`Parear ${pairing?.kiosk.name ?? ""}`}
        description="No aparelho do totem, abra o endereço do totem e digite este código."
        footer={<Button onClick={() => setPairing(null)}>Concluir</Button>}
      >
        {pairing && (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <p
              className="tabular font-mono text-5xl font-semibold tracking-[0.18em]"
              aria-label={`Código ${pairing.code.split("").join(" ")}`}
            >
              {pairing.code}
            </p>
            <p className="text-fg-subtle text-sm">
              Vale por 15 minutos, uma única vez. Parear outro aparelho desconecta o anterior.
            </p>
            <code className="bg-surface-sunken rounded-sm px-2 py-1 font-mono text-sm break-all">
              {kioskUrl}
            </code>
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Excluir “${removing?.name ?? ""}”?`}
        description="O aparelho é desconectado na hora. O histórico de check-ins e impressões continua nos relatórios."
        confirmLabel="Excluir totem"
        tone="danger"
        loading={pending}
        onConfirm={() => {
          const k = removing;
          if (!k) return;
          setRemoving(null);
          act(() => deleteKiosk({ tenant, projectId, id: k.id }), "Totem excluído.");
        }}
      />
    </div>
  );
}

function KioskSheet({
  kiosk,
  onClose,
  tenant,
  projectId,
  faceAvailable,
  labels,
  badges,
  onSaved,
}: {
  kiosk: KioskView | null;
  onClose: () => void;
  tenant: string;
  projectId: string;
  faceAvailable: boolean;
  labels: Option[];
  badges: Option[];
  onSaved: () => void;
}) {
  const [c, setC] = useState<Config>(
    kiosk
      ? {
          name: kiosk.name,
          location: kiosk.location,
          welcomeTitle: kiosk.welcomeTitle,
          methods: kiosk.methods,
          printEnabled: kiosk.printEnabled,
          printMode: kiosk.printMode,
          printerDriver: kiosk.printerDriver,
          labelTemplateId: kiosk.labelTemplateId,
          badgeTemplateId: kiosk.badgeTemplateId,
          faceThreshold: kiosk.faceThreshold,
          faceMargin: kiosk.faceMargin,
          livenessRequired: kiosk.livenessRequired,
          confirmBeforePrint: kiosk.confirmBeforePrint,
          allowReprint: kiosk.allowReprint,
          idleSeconds: kiosk.idleSeconds,
          maxCodeFailures: kiosk.maxCodeFailures,
        }
      : DEFAULTS,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const set = <K extends keyof Config>(k: K, v: Config[K]) => setC((s) => ({ ...s, [k]: v }));
  const toggleMethod = (m: Method, on: boolean) =>
    set("methods", on ? [...new Set([...c.methods, m])] : c.methods.filter((x) => x !== m));
  const strict = c.faceThreshold <= FACE_STRICTNESS.STRICT + 0.001;

  function save() {
    start(async () => {
      const payload = { ...c, tenant, projectId };
      const r = kiosk
        ? await updateKiosk({ ...payload, id: kiosk.id })
        : await createKiosk(payload);
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        return void toast.error(r.error);
      }
      toast.success(
        kiosk ? "Totem atualizado. O aparelho recarrega sozinho." : "Totem cadastrado.",
      );
      onSaved();
    });
  }

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={kiosk ? `Configurar ${kiosk.name}` : "Novo totem"}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={pending} onClick={save}>
            {kiosk ? "Salvar" : "Cadastrar"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome" error={errors.name}>
            {(i) => (
              <Input
                id={i.id}
                aria-invalid={i.invalid || undefined}
                value={c.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Totem 1 — Entrada principal"
                autoFocus
              />
            )}
          </Field>
          <Field label="Local" optional>
            {(i) => (
              <Input
                id={i.id}
                value={c.location}
                onChange={(e) => set("location", e.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Título da tela inicial" optional hint="Vazio usa o nome do projeto.">
          {(i) => (
            <Input
              id={i.id}
              value={c.welcomeTitle}
              onChange={(e) => set("welcomeTitle", e.target.value)}
            />
          )}
        </Field>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-medium">Como a pessoa se identifica</legend>
          {(["FACE", "QR", "LOGIN"] as const).map((m) => (
            <label key={m} className="flex items-center gap-3 text-base">
              <Checkbox
                checked={c.methods.includes(m)}
                disabled={m === "FACE" && !faceAvailable}
                onCheckedChange={(v) => toggleMethod(m, v === true)}
              />
              {METHOD_LABEL[m]}
              {m === "FACE" && !faceAvailable && (
                <span className="text-fg-subtle text-xs">
                  (reconhecimento facial desligado no projeto)
                </span>
              )}
            </label>
          ))}
          {errors.methods && <p className="text-danger text-xs font-medium">{errors.methods}</p>}
        </fieldset>

        {c.methods.includes("FACE") && faceAvailable && (
          <div className="border-border flex flex-col gap-4 rounded-md border p-4">
            <p className="text-sm font-medium">Reconhecimento facial</p>
            <Field
              label="Rigor"
              hint="Abaixo do limiar, ou com dois rostos parecidos demais, o totem pede o QR ou o código."
            >
              {(i) => (
                <Select
                  id={i.id}
                  value={strict ? "STRICT" : "NORMAL"}
                  onValueChange={(v) =>
                    set(
                      "faceThreshold",
                      v === "STRICT" ? FACE_STRICTNESS.STRICT : FACE_STRICTNESS.NORMAL,
                    )
                  }
                  options={[
                    { value: "NORMAL", label: "Normal (distância até 0,50)" },
                    { value: "STRICT", label: "Rigoroso (distância até 0,42)" },
                  ]}
                />
              )}
            </Field>
            <Field
              label="Folga até o segundo mais parecido"
              hint="Padrão 0,06. Maior = mais cauteloso."
            >
              {(i) => (
                <Input
                  id={i.id}
                  type="number"
                  step="0.01"
                  min={0}
                  max={0.2}
                  className="w-28"
                  value={c.faceMargin}
                  onChange={(e) => set("faceMargin", Number(e.target.value))}
                />
              )}
            </Field>
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">Prova de vida (piscar)</span>
                <span className="text-fg-subtle text-xs">
                  Pede uma piscada antes de ler — dificulta usar foto impressa.
                </span>
              </span>
              <Switch
                checked={c.livenessRequired}
                onCheckedChange={(v) => set("livenessRequired", v)}
              />
            </label>
          </div>
        )}

        <div className="border-border flex flex-col gap-4 rounded-md border p-4">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block text-sm font-medium">Imprimir no totem</span>
              <span className="text-fg-subtle text-xs">Jantares costumam dispensar etiqueta.</span>
            </span>
            <Switch checked={c.printEnabled} onCheckedChange={(v) => set("printEnabled", v)} />
          </label>
          {c.printEnabled && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="O que imprime">
                  {(i) => (
                    <Select
                      id={i.id}
                      value={c.printMode}
                      onValueChange={(v) => set("printMode", v === "BADGE" ? "BADGE" : "LABEL")}
                      options={[
                        { value: "LABEL", label: "Etiqueta (térmica)" },
                        { value: "BADGE", label: "Crachá completo" },
                      ]}
                    />
                  )}
                </Field>
                <Field label="Modelo">
                  {(i) => {
                    const list = c.printMode === "BADGE" ? badges : labels;
                    const key = c.printMode === "BADGE" ? "badgeTemplateId" : "labelTemplateId";
                    return (
                      <Select
                        id={i.id}
                        value={c[key] ?? AUTO}
                        onValueChange={(v) => set(key, v === AUTO ? null : v)}
                        options={[{ value: AUTO, label: "O do credenciamento" }, ...list]}
                      />
                    );
                  }}
                </Field>
              </div>
              <Field
                label="Caminho de impressão"
                hint="No Android com a Zebra no cabo OTG, use USB. No Windows com o driver da Zebra, use a impressora do sistema e abra o Chrome com --kiosk-printing."
              >
                {(i) => (
                  <Select
                    id={i.id}
                    value={c.printerDriver}
                    onValueChange={(v) => set("printerDriver", v as Driver)}
                    options={DRIVERS}
                  />
                )}
              </Field>
              <label className="flex items-center justify-between gap-4">
                <span>
                  <span className="block text-sm font-medium">Permitir segunda via no totem</span>
                  <span className="text-fg-subtle text-xs">
                    Só com nova confirmação da pessoa; uma via extra no máximo. Desligado, a segunda
                    via fica com o balcão.
                  </span>
                </span>
                <Switch checked={c.allowReprint} onCheckedChange={(v) => set("allowReprint", v)} />
              </label>
            </>
          )}
        </div>

        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-medium">Confirmar antes do check-in</span>
            <span className="text-fg-subtle text-xs">
              Mostra só nome e empresa e pergunta “É você?”. Recomendado.
            </span>
          </span>
          <Switch
            checked={c.confirmBeforePrint}
            onCheckedChange={(v) => set("confirmBeforePrint", v)}
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Volta ao início após" hint="Segundos sem toque." error={errors.idleSeconds}>
            {(i) => (
              <Input
                id={i.id}
                type="number"
                min={10}
                max={300}
                value={c.idleSeconds}
                onChange={(e) => set("idleSeconds", Number(e.target.value))}
              />
            )}
          </Field>
          <Field
            label="Bloqueio após erros de código"
            hint="Em 10 minutos. Depois disso, a pessoa vai à recepção."
          >
            {(i) => (
              <Input
                id={i.id}
                type="number"
                min={3}
                max={50}
                value={c.maxCodeFailures}
                onChange={(e) => set("maxCodeFailures", Number(e.target.value))}
              />
            )}
          </Field>
        </div>
      </div>
    </Sheet>
  );
}
