/**
 * ESCOLHA DO CAMINHO DE IMPRESSÃO (regra pura).
 *
 *  • WEBUSB_ZPL  — Android (Chrome) com a Zebra no cabo OTG: a etiqueta vai
 *                  em ZPL direto pela USB, sem diálogo e sem driver.
 *  • BROWSER     — Windows/macOS com o driver da impressora: impressão pelo
 *                  navegador no tamanho exato da etiqueta. Com o Chrome em
 *                  `--kiosk-printing`, sai sem diálogo na impressora padrão.
 *  • PDF         — último recurso: abre o PDF para imprimir/baixar.
 *
 * No Windows o driver "segura" a USB e o WebUSB não consegue abrir a Zebra;
 * por isso, no automático, WebUSB só é escolhido no Android (ou quando a
 * impressora já foi autorizada neste navegador).
 */

export const PRINT_DRIVERS = ["AUTO", "WEBUSB_ZPL", "BROWSER", "PDF"] as const;
export type PrintDriverChoice = (typeof PRINT_DRIVERS)[number];
export type PrintDriver = Exclude<PrintDriverChoice, "AUTO">;

export const PRINT_DRIVER_LABEL: Record<PrintDriverChoice, string> = {
  AUTO: "Automático",
  WEBUSB_ZPL: "Zebra direto pela USB (ZPL)",
  BROWSER: "Impressora do sistema (navegador)",
  PDF: "PDF",
};

export type PrintEnvironment = {
  platform: "android" | "windows" | "mac" | "ios" | "linux" | "other";
  /** navigator.usb existe e a página está em contexto seguro (https/localhost). */
  webUsb: boolean;
  /** Já existe impressora USB autorizada neste navegador. */
  usbPaired: boolean;
};

/** Plataforma pelo user agent (só para escolher o padrão; o operador pode trocar). */
export function detectPlatform(userAgent: string): PrintEnvironment["platform"] {
  const ua = userAgent.toLowerCase();
  if (ua.includes("android")) return "android";
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (ua.includes("windows")) return "windows";
  if (ua.includes("mac os") || ua.includes("macintosh")) return "mac";
  if (ua.includes("linux")) return "linux";
  return "other";
}

export type PrintPlan = { driver: PrintDriver; reason: string; fallbacks: PrintDriver[] };

/**
 * Decide o caminho. `mode` BADGE (crachá completo em jato de tinta/laser)
 * nunca vai por ZPL. Escolha manual indisponível cai no próximo da fila.
 */
export function choosePrintDriver(
  choice: PrintDriverChoice,
  env: PrintEnvironment,
  mode: "LABEL" | "BADGE" = "LABEL",
): PrintPlan {
  const usbOk = env.webUsb && mode === "LABEL";
  const order: PrintDriver[] = [];
  if (choice === "WEBUSB_ZPL") {
    if (usbOk) order.push("WEBUSB_ZPL");
    order.push("BROWSER", "PDF");
  } else if (choice === "BROWSER") {
    order.push("BROWSER", "PDF");
  } else if (choice === "PDF") {
    order.push("PDF");
  } else {
    // Automático
    if (usbOk && (env.platform === "android" || env.usbPaired)) order.push("WEBUSB_ZPL");
    if (env.platform === "ios") order.push("PDF", "BROWSER");
    else order.push("BROWSER", "PDF");
  }
  const unique = [...new Set(order)];
  const driver = unique[0] ?? "PDF";
  const reason =
    choice !== "AUTO" && driver !== choice
      ? `${PRINT_DRIVER_LABEL[choice]} indisponível neste aparelho; usando ${PRINT_DRIVER_LABEL[driver].toLowerCase()}.`
      : driver === "WEBUSB_ZPL"
        ? "Impressora Zebra pela USB (sem diálogo)."
        : driver === "BROWSER"
          ? "Impressão pelo navegador no tamanho da etiqueta."
          : "PDF para imprimir ou baixar.";
  return { driver, reason, fallbacks: unique.slice(1) };
}
