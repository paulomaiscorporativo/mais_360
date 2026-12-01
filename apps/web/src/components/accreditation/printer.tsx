"use client";

import { Check, ChevronDown, FileText, Monitor, Printer, Usb } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  PRINT_DRIVER_LABEL,
  type PrintDriver,
  type PrintDriverChoice,
  type PrintPlan,
} from "@mais/core/accreditation";
import { Button } from "@/components/ui";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/overlay";
import { cn } from "@/lib/cn";
import {
  planPrint,
  printPayload,
  storeDriver,
  storedDriver,
  type PrintPayload,
} from "@/lib/printing/print-client";
import {
  chooseUsbPrinter,
  onUsbChange,
  reconnectUsbPrinter,
  usbConnected,
  usbPrinterName,
  webUsbAvailable,
} from "@/lib/printing/zebra-usb";

/**
 * Estado da impressora DESTE aparelho (cada balcão/totem escolhe o seu):
 * caminho automático ou manual, e a Zebra conectada pela USB.
 */
export function usePrinter(
  mode: "LABEL" | "BADGE" = "LABEL",
  /** Caminho fixado pela organização (totem); sem ele, vale a escolha do aparelho. */
  fixed?: PrintDriverChoice,
) {
  const [choice, setChoiceState] = useState<PrintDriverChoice>("AUTO");
  const [plan, setPlan] = useState<PrintPlan | null>(null);
  const [usb, setUsb] = useState({ connected: false, name: "", available: false });

  const refreshUsb = useCallback(() => {
    setUsb({ connected: usbConnected(), name: usbPrinterName(), available: webUsbAvailable() });
  }, []);

  useEffect(() => {
    // Preferência guardada neste aparelho (lida só no navegador)
    void Promise.resolve().then(() => setChoiceState(fixed ?? storedDriver()));
    void reconnectUsbPrinter().then(refreshUsb);
    return onUsbChange(refreshUsb);
  }, [refreshUsb, fixed]);

  useEffect(() => {
    let alive = true;
    void planPrint(choice, mode).then((p) => alive && setPlan(p));
    return () => {
      alive = false;
    };
  }, [choice, mode, usb.connected]);

  const setChoice = useCallback((c: PrintDriverChoice) => {
    storeDriver(c);
    setChoiceState(c);
  }, []);

  const connectUsb = useCallback(async () => {
    await chooseUsbPrinter();
    refreshUsb();
    setChoice("WEBUSB_ZPL");
  }, [refreshUsb, setChoice]);

  /**
   * Gera (no servidor) e imprime pelo caminho atual. `make` recebe o caminho
   * para pedir o formato certo; devolve o payload e o id da via, se houver.
   */
  const run = useCallback(
    async (make: (driver: PrintDriver) => Promise<PrintPayload>) => {
      const p = plan ?? (await planPrint(choice, mode));
      const payload = await make(p.driver);
      await printPayload(payload);
      return p.driver;
    },
    [plan, choice, mode],
  );

  return { choice, setChoice, plan, usb, connectUsb, run, driver: plan?.driver ?? null };
}

export type PrinterState = ReturnType<typeof usePrinter>;

const SHORT: Record<PrintDriver, string> = {
  WEBUSB_ZPL: "Zebra pela USB",
  BROWSER: "Impressora do sistema",
  PDF: "PDF",
};

const ICON: Record<PrintDriver, React.ReactNode> = {
  WEBUSB_ZPL: <Usb />,
  BROWSER: <Monitor />,
  PDF: <FileText />,
};

/** Botão compacto com o caminho de impressão e a troca manual. */
export function PrinterControl({
  printer,
  className,
  onError,
}: {
  printer: PrinterState;
  className?: string;
  onError: (message: string) => void;
}) {
  const { choice, plan, usb } = printer;
  const driver = plan?.driver;
  const status =
    driver === "WEBUSB_ZPL"
      ? usb.connected
        ? usb.name || "Zebra conectada"
        : "Zebra desconectada"
      : driver
        ? SHORT[driver]
        : "Verificando…";
  const warn = driver === "WEBUSB_ZPL" && !usb.connected;

  async function connect() {
    try {
      await printer.connectUsb();
    } catch (e) {
      if (e instanceof Error && e.name === "NotFoundError") return; // fechou a janela
      onError(e instanceof Error ? e.message : "Não foi possível conectar a impressora.");
    }
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="secondary" size="sm" aria-label="Escolher a impressora">
            <span className={cn("[&_svg]:size-3.5", warn ? "text-warning" : "text-fg-subtle")}>
              {driver ? ICON[driver] : <Printer />}
            </span>
            <span className="max-w-[200px] truncate">{status}</span>
            {choice === "AUTO" && <span className="text-fg-faint">· automático</span>}
            <ChevronDown className="text-fg-subtle" />
          </Button>
        </MenuTrigger>
        <MenuContent className="w-72">
          <MenuLabel>Como este aparelho imprime</MenuLabel>
          {(["AUTO", "WEBUSB_ZPL", "BROWSER", "PDF"] as const).map((c) => (
            <MenuItem key={c} onSelect={() => printer.setChoice(c)}>
              <span className="w-4">{choice === c && <Check />}</span>
              <span className="flex flex-col">
                <span>{PRINT_DRIVER_LABEL[c]}</span>
                <span className="text-fg-subtle text-xs">
                  {c === "AUTO"
                    ? "Android usa a Zebra pela USB; Windows usa o navegador"
                    : c === "WEBUSB_ZPL"
                      ? "Chrome no Android, cabo OTG, sem diálogo"
                      : c === "BROWSER"
                        ? "Driver da impressora; sem diálogo com --kiosk-printing"
                        : "Abre o arquivo para imprimir ou salvar"}
                </span>
              </span>
            </MenuItem>
          ))}
          {usb.available && (
            <>
              <MenuSeparator />
              <MenuItem onSelect={() => void connect()}>
                <Usb /> {usb.connected ? "Trocar a impressora USB" : "Conectar impressora USB"}
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>
      {warn && usb.available && (
        <Button variant="subtle" size="sm" onClick={() => void connect()}>
          <Usb /> Conectar impressora
        </Button>
      )}
      {plan && choice !== "AUTO" && plan.driver !== choice && (
        <span className="text-warning text-xs">{plan.reason}</span>
      )}
    </div>
  );
}
