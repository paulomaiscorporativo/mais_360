"use client";

import {
  ArrowLeft,
  CheckCircle2,
  Delete,
  KeyRound,
  Printer,
  QrCode,
  ScanFace,
  TriangleAlert,
  Usb,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PrintDriverChoice } from "@mais/core/accreditation";
import { FaceCapture } from "@/components/accreditation/face-capture";
import { usePrinter } from "@/components/accreditation/printer";
import { QrScanner } from "@/components/events/qr-scanner";
import { Button, Spinner } from "@/components/ui";
import { cn } from "@/lib/cn";
import { printPayload } from "@/lib/printing/print-client";
import {
  kioskConfirmAction,
  kioskHeartbeat,
  kioskIdentify,
  kioskIdentifyFace,
  kioskPrintFailed,
  kioskReject,
} from "./actions";

type Who = {
  ticket: string;
  name: string;
  company: string;
  alreadyCheckedIn: boolean;
  print: "WILL_PRINT" | "REPRINT_OFFER" | "ALREADY_PRINTED" | "OFF";
};

type Screen =
  | { s: "welcome" }
  | { s: "face" }
  | { s: "qr" }
  | { s: "code" }
  | { s: "working"; message: string }
  | { s: "confirm"; who: Who }
  | { s: "reprint"; who: Who }
  | { s: "done"; firstName: string; already: boolean; printed: boolean; note: string | null }
  | { s: "error"; message: string; retry: "face" | "qr" | "code" | null };

const DRIVER: Record<string, PrintDriverChoice> = {
  AUTO: "AUTO",
  WEBUSB_ZPL: "WEBUSB_ZPL",
  BROWSER_KIOSK: "BROWSER",
  PDF: "PDF",
  LOCAL_AGENT: "AUTO",
};

/**
 * Fluxo do totem (tela cheia, toque): boas-vindas → rosto / QR / código →
 * "É você?" (só nome e empresa) → check-in → etiqueta automática.
 * Volta sozinho ao início depois de `idleSeconds` sem toque.
 */
export function KioskApp({
  tenantSlug,
  title,
  tenantName,
  logo,
  methods,
  liveness,
  confirmBeforePrint,
  printEnabled,
  printMode,
  driver,
  idleSeconds,
  version,
}: {
  tenantSlug: string;
  title: string;
  tenantName: string;
  logo: string | null;
  methods: { face: boolean; qr: boolean; code: boolean };
  liveness: boolean;
  confirmBeforePrint: boolean;
  printEnabled: boolean;
  printMode: "LABEL" | "BADGE";
  driver: string;
  idleSeconds: number;
  version: string;
}) {
  const [screen, setScreen] = useState<Screen>({ s: "welcome" });
  const [busy, setBusy] = useState(false);
  const printer = usePrinter(printMode, DRIVER[driver] ?? "AUTO");
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const home = useCallback(() => {
    setBusy(false);
    setScreen({ s: "welcome" });
  }, []);

  // Volta ao início sem toque (não deixa dados de alguém na tela)
  const poke = useCallback(() => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(home, idleSeconds * 1000);
  }, [home, idleSeconds]);
  useEffect(() => {
    if (screen.s === "welcome") return;
    poke();
    const onTouch = () => poke();
    window.addEventListener("pointerdown", onTouch);
    return () => {
      window.removeEventListener("pointerdown", onTouch);
      if (idle.current) clearTimeout(idle.current);
    };
  }, [screen, poke]);

  // Sinal de vida; configuração mudou no console (ou o totem foi desligado)
  // → recarrega, mas só na tela inicial, sem interromper ninguém
  const screenRef = useRef(screen);
  useEffect(() => {
    screenRef.current = screen;
  });
  useEffect(() => {
    const beat = async () => {
      const r = await kioskHeartbeat({ tenantSlug, appVersion: "web-1" });
      const changed = !r.ok || r.data.version !== version;
      if (changed && screenRef.current.s === "welcome") window.location.reload();
    };
    const t = setInterval(() => void beat(), 60_000);
    return () => clearInterval(t);
  }, [tenantSlug, version]);

  async function finish(who: Who, reprint: boolean) {
    setScreen({ s: "working", message: "Fazendo seu check-in…" });
    const plan = printer.plan;
    const drv = plan?.driver ?? "BROWSER";
    const r = await kioskConfirmAction({ tenantSlug, ticket: who.ticket, reprint, driver: drv });
    if (!r.ok) return setScreen({ s: "error", message: r.error, retry: null });
    const d = r.data;
    let printed = false;
    let note = d.printNote;
    if (d.output && d.printId) {
      setScreen({ s: "working", message: "Imprimindo sua etiqueta…" });
      try {
        await printPayload(d.output);
        printed = true;
      } catch {
        await kioskPrintFailed({ tenantSlug, printId: d.printId });
        note =
          "Seu check-in foi feito, mas a impressora não respondeu. Procure a recepção para retirar a etiqueta.";
      }
    }
    navigator.vibrate?.(60);
    setScreen({ s: "done", firstName: d.firstName, already: d.already, printed, note });
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(home, 7000);
  }

  function onIdentified(who: Who) {
    setBusy(false);
    if (!confirmBeforePrint && who.print !== "REPRINT_OFFER") return void finish(who, false);
    setScreen({ s: "confirm", who });
  }

  async function identify(method: "QR" | "LOGIN", value: string) {
    setBusy(true);
    setScreen({ s: "working", message: "Procurando sua inscrição…" });
    const r = await kioskIdentify({ tenantSlug, method, value });
    setBusy(false);
    if (!r.ok) return setScreen({ s: "error", message: r.error, retry: null });
    if ("error" in r.data)
      return setScreen({
        s: "error",
        message: r.data.error,
        retry: method === "QR" ? "qr" : "code",
      });
    onIdentified(r.data);
  }

  async function identifyFace(
    descriptors: number[][],
    meta: { durationMs: number; liveness: boolean },
  ) {
    setBusy(true);
    const r = await kioskIdentifyFace({ tenantSlug, descriptors, ...meta });
    if (!r.ok) {
      setBusy(false);
      return setScreen({ s: "error", message: r.error, retry: null });
    }
    if ("error" in r.data) {
      setBusy(false);
      return setScreen({ s: "error", message: r.data.error, retry: "face" });
    }
    onIdentified(r.data);
  }

  const anyMethod = methods.face || methods.qr || methods.code;

  return (
    <div className="flex min-h-dvh flex-col select-none">
      <header className="bg-brand text-brand-fg flex items-center gap-4 px-6 py-5 sm:px-10">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logo}
            alt={tenantName}
            className="h-10 w-auto max-w-[180px] rounded-sm bg-white/95 object-contain p-1"
          />
        ) : (
          <span className="text-lg font-semibold">{tenantName}</span>
        )}
        <span className="ml-auto text-right text-base opacity-85">{title}</span>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-8 sm:px-10">
        {screen.s === "welcome" && (
          <section className="flex w-full max-w-2xl flex-col items-center gap-10 text-center">
            <div>
              <p className="text-fg-muted text-xl">Bem-vindo(a) a</p>
              <h1 className="font-display mt-1 text-5xl leading-tight tracking-tight sm:text-6xl">
                {title}
              </h1>
              <p className="text-fg-muted mt-4 text-xl">
                Faça seu check-in{printEnabled ? " e retire sua etiqueta" : ""}.
              </p>
            </div>
            {anyMethod ? (
              <div className="grid w-full gap-4">
                {methods.face && (
                  <BigChoice
                    icon={<ScanFace />}
                    title="Olhar para a câmera"
                    hint="Para quem cadastrou o rosto"
                    onClick={() => setScreen({ s: "face" })}
                    primary
                  />
                )}
                {methods.qr && (
                  <BigChoice
                    icon={<QrCode />}
                    title="Mostrar o QR do crachá digital"
                    hint="No celular, com o brilho no máximo"
                    onClick={() => setScreen({ s: "qr" })}
                    primary={!methods.face}
                  />
                )}
                {methods.code && (
                  <BigChoice
                    icon={<KeyRound />}
                    title="Digitar meu código"
                    hint="Os 6 números do crachá digital"
                    onClick={() => setScreen({ s: "code" })}
                  />
                )}
              </div>
            ) : (
              <p className="text-fg-muted text-xl">
                Nenhuma forma de identificação ligada. Procure a recepção.
              </p>
            )}
          </section>
        )}

        {screen.s === "face" && (
          <Step title="Olhe para a câmera" onBack={home}>
            <FaceCapture
              mode="identify"
              liveness={liveness}
              size="lg"
              paused={busy}
              onDescriptors={(d, m) => void identifyFace(d, m)}
            />
            {busy && (
              <p className="text-fg-muted flex items-center gap-2 text-lg">
                <Spinner /> Comparando…
              </p>
            )}
          </Step>
        )}

        {screen.s === "qr" && (
          <Step title="Aproxime o QR do crachá digital" onBack={home}>
            <QrScanner
              facingMode="user"
              paused={busy}
              onScan={(v) => void identify("QR", v)}
              className="aspect-[3/4] w-full max-w-md rounded-lg"
            />
          </Step>
        )}

        {screen.s === "code" && (
          <Step title="Digite seu código" onBack={home}>
            <Keypad onSubmit={(c) => void identify("LOGIN", c)} busy={busy} />
          </Step>
        )}

        {screen.s === "working" && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col items-center gap-5 text-center"
          >
            <Spinner className="size-12" />
            <p className="text-2xl font-medium">{screen.message}</p>
          </div>
        )}

        {screen.s === "confirm" && (
          <section
            className="flex w-full max-w-xl flex-col items-center gap-8 text-center"
            aria-live="polite"
          >
            <p className="text-fg-muted text-2xl">É você?</p>
            <div>
              <p className="text-5xl font-semibold tracking-tight">{screen.who.name}</p>
              {screen.who.company && (
                <p className="text-fg-muted mt-3 text-2xl">{screen.who.company}</p>
              )}
            </div>
            {screen.who.alreadyCheckedIn && (
              <p className="text-info text-lg">Seu check-in já estava feito.</p>
            )}
            <div className="grid w-full gap-3 sm:grid-cols-2">
              <Button
                size="lg"
                className="h-16 text-xl"
                onClick={() =>
                  screen.who.print === "REPRINT_OFFER"
                    ? setScreen({ s: "reprint", who: screen.who })
                    : void finish(screen.who, false)
                }
              >
                Sou eu
              </Button>
              <Button
                size="lg"
                variant="secondary"
                className="h-16 text-xl"
                onClick={() => {
                  void kioskReject({ tenantSlug, ticket: screen.who.ticket });
                  setScreen({
                    s: "error",
                    message: "Tudo bem. Tente de novo pelo QR ou pelo código.",
                    retry: null,
                  });
                }}
              >
                Não sou eu
              </Button>
            </div>
          </section>
        )}

        {screen.s === "reprint" && (
          <section className="flex w-full max-w-xl flex-col items-center gap-8 text-center">
            <Printer className="text-fg-subtle size-14" />
            <p className="text-3xl font-semibold tracking-tight">Sua etiqueta já foi impressa.</p>
            <p className="text-fg-muted text-xl">
              Quer imprimir outra? Ela fica registrada como segunda via.
            </p>
            <div className="grid w-full gap-3 sm:grid-cols-2">
              <Button
                size="lg"
                className="h-16 text-xl"
                onClick={() => void finish(screen.who, true)}
              >
                Imprimir outra
              </Button>
              <Button
                size="lg"
                variant="secondary"
                className="h-16 text-xl"
                onClick={() => void finish(screen.who, false)}
              >
                Não precisa
              </Button>
            </div>
          </section>
        )}

        {screen.s === "done" && (
          <section
            role="status"
            aria-live="assertive"
            className="animate-rise flex max-w-xl flex-col items-center gap-6 text-center"
          >
            <CheckCircle2 className="text-success size-20" />
            <p className="text-5xl font-semibold tracking-tight">
              {screen.already ? "Tudo certo" : "Bem-vindo(a)"}
              {screen.firstName ? `, ${screen.firstName}` : ""}!
            </p>
            <p className="text-fg-muted text-2xl">
              {screen.printed
                ? printMode === "BADGE"
                  ? "Retire seu crachá na impressora."
                  : "Retire sua etiqueta e cole no crachá."
                : screen.already
                  ? "Seu check-in já estava registrado."
                  : "Seu check-in foi registrado."}
            </p>
            {screen.note && <p className="text-warning text-lg">{screen.note}</p>}
            <Button variant="ghost" size="lg" onClick={home}>
              Concluir
            </Button>
          </section>
        )}

        {screen.s === "error" && (
          <section role="alert" className="flex max-w-xl flex-col items-center gap-6 text-center">
            <TriangleAlert className="text-warning size-16" />
            <p className="text-3xl font-semibold tracking-tight">{screen.message}</p>
            <div className="grid w-full gap-3 sm:grid-cols-2">
              {screen.retry && (
                <Button
                  size="lg"
                  className="h-16 text-xl"
                  onClick={() => setScreen({ s: screen.retry! })}
                >
                  Tentar de novo
                </Button>
              )}
              {methods.qr && screen.retry !== "qr" && (
                <Button
                  size="lg"
                  variant="secondary"
                  className="h-16 text-xl"
                  onClick={() => setScreen({ s: "qr" })}
                >
                  <QrCode /> Usar o QR
                </Button>
              )}
              {methods.code && screen.retry !== "code" && (
                <Button
                  size="lg"
                  variant="secondary"
                  className="h-16 text-xl"
                  onClick={() => setScreen({ s: "code" })}
                >
                  <KeyRound /> Digitar o código
                </Button>
              )}
            </div>
            <Button variant="ghost" size="lg" onClick={home}>
              Voltar ao início
            </Button>
          </section>
        )}
      </main>

      {printEnabled &&
        printer.driver === "WEBUSB_ZPL" &&
        !printer.usb.connected &&
        printer.usb.available && (
          <footer className="flex justify-center px-6 pb-6">
            <Button variant="secondary" onClick={() => void printer.connectUsb().catch(() => {})}>
              <Usb /> Conectar a impressora (equipe)
            </Button>
          </footer>
        )}
    </div>
  );
}

function BigChoice({
  icon,
  title,
  hint,
  onClick,
  primary,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "focus-visible:outline-brand-ring flex min-h-24 w-full items-center gap-5 rounded-lg border px-6 py-5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 active:translate-y-px [&_svg]:size-9 [&_svg]:shrink-0",
        primary
          ? "bg-brand text-brand-fg hover:bg-brand-hover border-transparent"
          : "border-border-strong bg-surface hover:bg-surface-muted",
      )}
    >
      {icon}
      <span>
        <span className="block text-2xl font-semibold">{title}</span>
        <span className={cn("block text-base", primary ? "opacity-85" : "text-fg-muted")}>
          {hint}
        </span>
      </span>
    </button>
  );
}

function Step({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="flex w-full max-w-xl flex-col items-center gap-6">
      <div className="flex w-full items-center gap-3">
        <Button variant="ghost" size="lg" onClick={onBack} aria-label="Voltar ao início">
          <ArrowLeft /> Voltar
        </Button>
      </div>
      <h1 className="text-center text-3xl font-semibold tracking-tight">{title}</h1>
      {children}
    </section>
  );
}

/** Teclado numérico na tela (6 dígitos). */
function Keypad({ onSubmit, busy }: { onSubmit: (code: string) => void; busy: boolean }) {
  const [code, setCode] = useState("");
  const submitRef = useRef(onSubmit);
  useEffect(() => {
    submitRef.current = onSubmit;
  });
  const press = (d: string) => setCode((c) => (c.length < 6 ? c + d : c));
  // Envia sozinho ao completar os 6 números (uma vez por código)
  useEffect(() => {
    if (code.length === 6) submitRef.current(code);
  }, [code]);
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-6">
      <div
        className="flex gap-2"
        aria-label={`Código digitado: ${code.length} de 6 números`}
        role="status"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <span
            key={i}
            className={cn(
              "tabular grid h-16 w-12 place-items-center rounded-md border font-mono text-3xl font-semibold",
              i < code.length ? "border-brand" : "border-border-strong",
            )}
          >
            {code[i] ?? ""}
          </span>
        ))}
      </div>
      <div className="grid w-full grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <KeyButton key={d} onClick={() => press(d)} disabled={busy}>
            {d}
          </KeyButton>
        ))}
        <KeyButton onClick={() => setCode("")} disabled={busy || !code} label="Limpar">
          <span className="text-base font-medium">Limpar</span>
        </KeyButton>
        <KeyButton onClick={() => press("0")} disabled={busy}>
          0
        </KeyButton>
        <KeyButton
          onClick={() => setCode((c) => c.slice(0, -1))}
          disabled={busy || !code}
          label="Apagar o último número"
        >
          <Delete className="size-7" />
        </KeyButton>
      </div>
    </div>
  );
}

function KeyButton({
  children,
  onClick,
  disabled,
  label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="border-border-strong bg-surface hover:bg-surface-muted focus-visible:outline-brand-ring active:bg-pressed tabular grid h-18 place-items-center rounded-lg border text-3xl font-semibold focus-visible:outline-2 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
