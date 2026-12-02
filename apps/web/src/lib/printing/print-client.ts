"use client";

import {
  choosePrintDriver,
  detectPlatform,
  labelDots,
  monoToZpl,
  rgbaToMono,
  type MonoBitmap,
  type PrintDriver,
  type PrintDriverChoice,
  type PrintPlan,
} from "@mais/core/accreditation";
import { sendZpl, usbPaired, webUsbAvailable } from "./zebra-usb";

/**
 * IMPRESSÃO NO NAVEGADOR — recebe o que o servidor gerou (SVG, HTML no
 * tamanho exato ou PDF) e manda pelo caminho escolhido:
 *   WEBUSB_ZPL → SVG desenhado em canvas a 8 pontos/mm → ZPL ^GFA → USB
 *   BROWSER    → HTML com @page do tamanho da etiqueta → window.print()
 *                (sem diálogo com o Chrome em --kiosk-printing)
 *   PDF        → abre o PDF numa aba
 */

export type PrintPayload =
  | { format: "svg"; pages: { svg: string; widthMm: number; heightMm: number }[]; darkness: number }
  | { format: "html"; html: string }
  | { format: "pdf"; base64: string; fileName: string };

/** Formato que o servidor precisa gerar para cada caminho. */
export const FORMAT_FOR: Record<PrintDriver, "svg" | "html" | "pdf"> = {
  WEBUSB_ZPL: "svg",
  BROWSER: "html",
  PDF: "pdf",
};

export async function printEnvironment() {
  return {
    platform: detectPlatform(navigator.userAgent),
    webUsb: webUsbAvailable(),
    usbPaired: await usbPaired(),
  };
}

export async function planPrint(
  choice: PrintDriverChoice,
  mode: "LABEL" | "BADGE" = "LABEL",
): Promise<PrintPlan> {
  return choosePrintDriver(choice, await printEnvironment(), mode);
}

// ── Preferência do aparelho (cada balcão/totem escolhe o seu) ────────────────

const KEY = "mais:impressao";

export function storedDriver(): PrintDriverChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "WEBUSB_ZPL" || v === "BROWSER" || v === "PDF" || v === "AUTO") return v;
  } catch {
    // navegação privada sem armazenamento: usa o automático
  }
  return "AUTO";
}

export function storeDriver(choice: PrintDriverChoice) {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // sem armazenamento local: vale só nesta sessão
  }
}

// ── SVG → bitmap 203 dpi → ZPL ───────────────────────────────────────────────

async function loadSvg(svg: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "sync";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // Pequena espera: alguns navegadores ainda leem o blob logo após decode()
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}

/** Desenha a página na resolução da impressora e devolve o bitmap 1 bit. */
export async function rasterizeSvg(
  page: { svg: string; widthMm: number; heightMm: number },
  dpmm = 8,
): Promise<{ mono: MonoBitmap; canvas: HTMLCanvasElement }> {
  const { width, height } = labelDots(page.widthMm, page.heightMm, dpmm);
  const img = await loadSvg(page.svg);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("O navegador não liberou o desenho da etiqueta.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height);
  const mono = rgbaToMono(data.data, width, height);
  // Mostra o resultado exatamente como sai na térmica (preto e branco puro)
  for (let i = 0, p = 0; p < mono.dots.length; i += 4, p++) {
    const v = mono.dots[p] ? 0 : 255;
    data.data[i] = data.data[i + 1] = data.data[i + 2] = v;
    data.data[i + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  return { mono, canvas };
}

export async function svgPagesToZpl(
  pages: { svg: string; widthMm: number; heightMm: number }[],
  darkness = 0,
): Promise<string> {
  let out = "";
  for (const p of pages) {
    const { mono } = await rasterizeSvg(p);
    out += monoToZpl(mono, { darkness });
  }
  return out;
}

// ── HTML no tamanho exato → janela de impressão ──────────────────────────────

function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText =
      "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
    iframe.srcdoc = html;
    const cleanup = () => setTimeout(() => iframe.remove(), 60_000);
    iframe.onload = async () => {
      try {
        const w = iframe.contentWindow;
        if (!w) throw new Error("Não foi possível preparar a impressão.");
        await w.document.fonts?.ready;
        await new Promise((r) => setTimeout(r, 150));
        w.focus();
        w.print();
        resolve();
      } catch (e) {
        reject(e instanceof Error ? e : new Error("Falha ao abrir a impressão."));
      } finally {
        cleanup();
      }
    };
    document.body.appendChild(iframe);
  });
}

function openPdf(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  return url;
}

/** Imprime pelo caminho do payload. Lança erro com mensagem pronta para a tela. */
export async function printPayload(payload: PrintPayload): Promise<void> {
  if (payload.format === "svg") {
    const zpl = await svgPagesToZpl(payload.pages, payload.darkness);
    await sendZpl(zpl);
    return;
  }
  if (payload.format === "html") {
    await printHtml(payload.html);
    return;
  }
  openPdf(payload.base64);
}
