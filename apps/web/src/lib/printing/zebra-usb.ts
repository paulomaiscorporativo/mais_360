/**
 * Impressora térmica pela USB (WebUSB) — Chrome no Android com a Zebra no
 * cabo OTG. Envia o programa ZPL direto ao endpoint de saída da impressora,
 * sem driver e sem diálogo.
 *
 * No Windows o driver da Zebra "segura" a USB e o Chrome não consegue abrir
 * o aparelho: lá o caminho é a impressão pelo navegador (ver print-client).
 */

// Tipos mínimos do WebUSB (não estão no lib "dom" do TypeScript)
type USBEndpoint = { endpointNumber: number; direction: "in" | "out"; type: string };
type USBAlternate = { endpoints: USBEndpoint[] };
type USBInterface = { interfaceNumber: number; claimed: boolean; alternates: USBAlternate[] };
type USBConfiguration = { interfaces: USBInterface[] };
type USBDevice = {
  vendorId: number;
  productName?: string;
  opened: boolean;
  configuration: USBConfiguration | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpoint: number, data: BufferSource): Promise<{ status: string }>;
};
type USB = {
  requestDevice(opts: { filters: { vendorId?: number; classCode?: number }[] }): Promise<USBDevice>;
  getDevices(): Promise<USBDevice[]>;
  addEventListener(type: "connect" | "disconnect", fn: (e: { device: USBDevice }) => void): void;
  removeEventListener(type: "connect" | "disconnect", fn: (e: { device: USBDevice }) => void): void;
};

const ZEBRA_VENDOR = 0x0a5f;
const PRINTER_CLASS = 7;
const CHUNK = 16 * 1024;

function usbApi(): USB | null {
  if (typeof navigator === "undefined" || !window.isSecureContext) return null;
  return (navigator as unknown as { usb?: USB }).usb ?? null;
}

export function webUsbAvailable(): boolean {
  return usbApi() !== null;
}

type Connected = { device: USBDevice; endpoint: number };
let current: Connected | null = null;

async function openDevice(device: USBDevice): Promise<Connected> {
  if (!device.opened) await device.open();
  if (device.configuration === null) await device.selectConfiguration(1);
  for (const itf of device.configuration?.interfaces ?? []) {
    for (const alt of itf.alternates) {
      const ep = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
      if (ep) {
        if (!itf.claimed) await device.claimInterface(itf.interfaceNumber);
        current = { device, endpoint: ep.endpointNumber };
        return current;
      }
    }
  }
  throw new Error("Este aparelho USB não tem saída de impressora.");
}

export function usbPrinterName(): string {
  return current ? current.device.productName || "Impressora USB" : "";
}

export function usbConnected(): boolean {
  return !!current?.device.opened;
}

/** Pede ao operador para escolher a impressora (precisa de um toque). */
export async function chooseUsbPrinter(): Promise<string> {
  const usb = usbApi();
  if (!usb)
    throw new Error(
      window.isSecureContext
        ? "Este navegador não tem WebUSB. Use o Google Chrome."
        : "A impressão pela USB exige o endereço com https://.",
    );
  const device = await usb.requestDevice({
    filters: [{ vendorId: ZEBRA_VENDOR }, { classCode: PRINTER_CLASS }],
  });
  try {
    await openDevice(device);
  } catch (e) {
    throw new Error(
      e instanceof Error && /access denied|Unable to claim/i.test(e.message)
        ? "O sistema está usando a impressora (driver instalado). No Windows, use a impressão pelo navegador."
        : "Não conseguimos abrir a impressora. Desconecte o cabo, conecte de novo e tente outra vez.",
    );
  }
  return usbPrinterName();
}

/** Reconecta sozinho a uma impressora já autorizada (sem toque). */
export async function reconnectUsbPrinter(): Promise<boolean> {
  const usb = usbApi();
  if (!usb) return false;
  if (usbConnected()) return true;
  const devices = await usb.getDevices();
  const device = devices.find((d) => d.vendorId === ZEBRA_VENDOR) ?? devices[0];
  if (!device) return false;
  try {
    await openDevice(device);
    return true;
  } catch {
    return false;
  }
}

/** Já há impressora autorizada neste navegador? */
export async function usbPaired(): Promise<boolean> {
  const usb = usbApi();
  if (!usb) return false;
  try {
    return (await usb.getDevices()).length > 0;
  } catch {
    return false;
  }
}

export async function sendZpl(zpl: string): Promise<void> {
  if (!usbConnected() && !(await reconnectUsbPrinter()))
    throw new Error("Impressora USB desconectada. Toque em “Conectar impressora”.");
  const c = current!;
  const bytes = new TextEncoder().encode(zpl);
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const r = await c.device.transferOut(c.endpoint, bytes.subarray(i, i + CHUNK));
    if (r.status !== "ok") throw new Error(`A impressora recusou os dados (${r.status}).`);
  }
}

/** Avisa quando a impressora é ligada/desligada do cabo. */
export function onUsbChange(fn: () => void): () => void {
  const usb = usbApi();
  if (!usb) return () => {};
  const off = (e: { device: USBDevice }) => {
    if (current && e.device === current.device) current = null;
    fn();
  };
  const on = () => {
    void reconnectUsbPrinter().then(fn);
  };
  usb.addEventListener("disconnect", off);
  usb.addEventListener("connect", on);
  return () => {
    usb.removeEventListener("disconnect", off);
    usb.removeEventListener("connect", on);
  };
}
