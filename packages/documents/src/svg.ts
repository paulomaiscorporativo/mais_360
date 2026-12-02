import {
  PT_TO_MM,
  pageGeometry,
  parseDefinition,
  type DocumentData,
  type DocumentDefinition,
  type DocumentDefinitionInput,
} from "@mais/core";
import { CSS_FAMILIES, fontBytes } from "./fonts";
import { prepareRecord, type DisplayItem, type TextItem } from "./prepare";

/**
 * SVG autossuficiente de cada página (fontes e imagens embutidas), na folha
 * que sai da impressora — já com rotação e ajuste fino do modelo. Usa a MESMA
 * lista de exibição do PDF e do HTML térmico.
 *
 * Uso principal: o navegador desenha este SVG num canvas a 8 pontos/mm e
 * envia à Zebra como ZPL ^GFA (WebUSB). Também serve de pré-visualização.
 */

export type RenderSvgOptions = {
  /** URL (de preferência data URL) de uma imagem pelo id; null = omite. */
  assetUrl?: (fileId: string) => string | null;
};

export type SvgPage = {
  svg: string;
  /** Folha em mm (após rotação). */
  widthMm: number;
  heightMm: number;
};

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
const n = (v: number) => Number(v.toFixed(3));

function textSvg(item: TextItem, fonts: Set<string>): string {
  const css = CSS_FAMILIES[item.fontFile] ?? { family: "Mais Sans", weight: 400 };
  fonts.add(item.fontFile);
  const swap = item.rotate === 90 || item.rotate === 270;
  const lw = swap ? item.h : item.w;
  const lh = swap ? item.w : item.h;
  // Mesmo enquadramento do HTML: caixa local girada em torno do centro
  const frame = item.rotate
    ? `translate(${n(item.x + item.w / 2)} ${n(item.y + item.h / 2)}) rotate(${item.rotate}) translate(${n(-lw / 2)} ${n(-lh / 2)})`
    : `translate(${n(item.x)} ${n(item.y)})`;
  const bg = item.background
    ? `<rect width="${n(lw)}" height="${n(lh)}" rx="${n(item.radius)}" fill="${item.background}"/>`
    : "";
  const lines = item.lines
    .map(
      (l) => `<text x="${n(l.x)}" y="${n(l.baseline)}" xml:space="preserve">${esc(l.text)}</text>`,
    )
    .join("");
  const font = `font-family="${css.family}" font-weight="${css.weight}" font-size="${n(item.size * PT_TO_MM)}" letter-spacing="${n(item.letterSpacing * PT_TO_MM)}"`;
  return `<g transform="${frame}">${bg}<g fill="${item.color}" ${font}>${lines}</g></g>`;
}

function itemSvg(
  item: DisplayItem,
  opts: RenderSvgOptions,
  fonts: Set<string>,
  clipId: () => string,
): string {
  switch (item.kind) {
    case "rect": {
      if (!item.fill && !item.stroke) return "";
      // A borda do HTML fica para dentro da caixa; no SVG o traço é centrado
      const sw = item.stroke ? item.strokeWidth : 0;
      return `<rect x="${n(item.x + sw / 2)}" y="${n(item.y + sw / 2)}" width="${n(Math.max(0, item.w - sw))}" height="${n(Math.max(0, item.h - sw))}" rx="${n(item.radius)}" fill="${item.fill ?? "none"}"${item.stroke ? ` stroke="${item.stroke}" stroke-width="${n(sw)}"` : ""} opacity="${item.opacity}"/>`;
    }
    case "text":
      return textSvg(item, fonts);
    case "qr": {
      const size = item.modules.length;
      let d = "";
      item.modules.forEach((row, r) => {
        let start = -1;
        for (let c = 0; c <= size; c++) {
          const dark = c < size && row[c];
          if (dark && start < 0) start = c;
          if (!dark && start >= 0) {
            d += `M${start} ${r}h${c - start}v1h-${c - start}z`;
            start = -1;
          }
        }
      });
      const k = item.size / size;
      return `<path transform="translate(${n(item.x)} ${n(item.y)}) scale(${n(k)})" fill="${item.color}" shape-rendering="crispEdges" d="${d}"/>`;
    }
    case "barcode": {
      const bars = item.bars
        .map((b) => `<rect x="${n(b.x)}" width="${n(b.w)}" height="${n(item.h)}"/>`)
        .join("");
      return (
        `<g transform="translate(${n(item.x)} ${n(item.y)})" fill="${item.color}" shape-rendering="crispEdges">${bars}</g>` +
        (item.text ? textSvg(item.text, fonts) : "")
      );
    }
    case "image": {
      const url = opts.assetUrl?.(item.fileId);
      if (!url) return "";
      const x = item.align === "left" ? "xMin" : item.align === "right" ? "xMax" : "xMid";
      const par = `${x}YMid ${item.fit === "cover" ? "slice" : "meet"}`;
      let clip = "";
      let defs = "";
      if (item.circle || item.fit === "cover") {
        const id = clipId();
        const shape = item.circle
          ? `<ellipse cx="${n(item.x + item.w / 2)}" cy="${n(item.y + item.h / 2)}" rx="${n(item.w / 2)}" ry="${n(item.h / 2)}"/>`
          : `<rect x="${n(item.x)}" y="${n(item.y)}" width="${n(item.w)}" height="${n(item.h)}"/>`;
        defs = `<clipPath id="${id}">${shape}</clipPath>`;
        clip = ` clip-path="url(#${id})"`;
      }
      return `${defs}<image href="${esc(url)}" x="${n(item.x)}" y="${n(item.y)}" width="${n(item.w)}" height="${n(item.h)}" preserveAspectRatio="${par}"${clip}/>`;
    }
  }
}

function fontFaces(files: Set<string>): string {
  return [...files]
    .map((file) => {
      const css = CSS_FAMILIES[file];
      if (!css) return "";
      const b64 = Buffer.from(fontBytes(file)).toString("base64");
      return `@font-face{font-family:"${css.family}";font-weight:${css.weight};src:url(data:font/ttf;base64,${b64}) format("truetype")}`;
    })
    .join("");
}

function pageSvg(def: DocumentDefinition, items: DisplayItem[], opts: RenderSvgOptions): SvgPage {
  const page = def.page;
  const g = pageGeometry(page);
  const fonts = new Set<string>();
  let clips = 0;
  const body = items.map((i) => itemSvg(i, opts, fonts, () => `c${++clips}`)).join("");
  const rot = {
    0: "",
    90: `translate(${n(g.sheetW)} 0) rotate(90)`,
    180: `translate(${n(g.sheetW)} ${n(g.sheetH)}) rotate(180)`,
    270: `translate(0 ${n(g.sheetH)}) rotate(270)`,
  }[page.rotate];
  const transform = `translate(${n(page.offsetX)} ${n(page.offsetY)}) ${rot} translate(${n(page.bleed)} ${n(page.bleed)})`;
  const style = fonts.size ? `<style>${fontFaces(fonts)}</style>` : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(g.sheetW)}mm" height="${n(g.sheetH)}mm" viewBox="0 0 ${n(g.sheetW)} ${n(g.sheetH)}">` +
    `${style}<rect width="100%" height="100%" fill="#fff"/>` +
    `<g transform="${transform.trim()}">${body}</g></svg>`;
  return { svg, widthMm: g.sheetW, heightMm: g.sheetH };
}

/** Uma página SVG por etiqueta/crachá (multipágina vira várias). */
export function renderSvgPages(
  definition: DocumentDefinition | DocumentDefinitionInput,
  records: DocumentData[],
  opts: RenderSvgOptions = {},
): SvgPage[] {
  const def = parseDefinition(definition);
  const out: SvgPage[] = [];
  for (const data of records.length ? records : [{}])
    for (const p of prepareRecord(def, data)) out.push(pageSvg(def, p.items, opts));
  return out;
}
