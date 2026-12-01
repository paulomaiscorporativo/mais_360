/**
 * ETIQUETA TÉRMICA → ZPL (regras puras).
 *
 * A etiqueta é desenhada pelo motor de documentos e rasterizada no navegador
 * na resolução da impressora (203 dpi = 8 pontos/mm). Aqui o bitmap vira
 * monocromático, gira se a impressora alimenta "deitada" e é empacotado como
 * gráfico ZPL (^GFA). Qualquer tamanho e qualquer fonte funcionam, com
 * acentos, sem depender das fontes internas da Zebra.
 */

/** 203 dpi ≈ 8 pontos por milímetro (Zebra ZD220, ZD230, GC420…). */
export const ZPL_DOTS_PER_MM = 8;

export type MonoBitmap = {
  width: number;
  height: number;
  /** Uma posição por ponto, linha a linha: true = preto. */
  dots: Uint8Array;
};

/** Tamanho em pontos de uma etiqueta em mm. */
export function labelDots(widthMm: number, heightMm: number, dpmm = ZPL_DOTS_PER_MM) {
  return {
    width: Math.max(1, Math.round(widthMm * dpmm)),
    height: Math.max(1, Math.round(heightMm * dpmm)),
  };
}

/**
 * RGBA (ImageData do canvas) → monocromático. Transparente conta como branco
 * (fundo do papel). `threshold` em luminância 0–255: abaixo dele é preto.
 */
export function rgbaToMono(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 150,
): MonoBitmap {
  if (rgba.length < width * height * 4) throw new Error("Imagem menor que o tamanho informado.");
  const dots = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < dots.length; i += 4, p++) {
    const a = (rgba[i + 3] ?? 255) / 255;
    const lum =
      ((rgba[i] ?? 255) * 0.299 + (rgba[i + 1] ?? 255) * 0.587 + (rgba[i + 2] ?? 255) * 0.114) * a +
      255 * (1 - a);
    dots[p] = lum < threshold ? 1 : 0;
  }
  return { width, height, dots };
}

/** Gira o bitmap em múltiplos de 90° (sentido horário). */
export function rotateMono(bmp: MonoBitmap, degrees: 0 | 90 | 180 | 270): MonoBitmap {
  if (degrees === 0) return bmp;
  const { width: w, height: h, dots } = bmp;
  const swap = degrees === 90 || degrees === 270;
  const W = swap ? h : w;
  const H = swap ? w : h;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = dots[y * w + x] ?? 0;
      if (!v) continue;
      let nx: number;
      let ny: number;
      if (degrees === 90) {
        nx = h - 1 - y;
        ny = x;
      } else if (degrees === 180) {
        nx = w - 1 - x;
        ny = h - 1 - y;
      } else {
        nx = y;
        ny = w - 1 - x;
      }
      out[ny * W + nx] = 1;
    }
  return { width: W, height: H, dots: out };
}

const HEX = "0123456789ABCDEF";

/** Linhas em hexadecimal, 1 bit por ponto (bit mais alto = ponto mais à esquerda). */
export function monoToHexRows(bmp: MonoBitmap): { bytesPerRow: number; rows: string[] } {
  const bytesPerRow = Math.ceil(bmp.width / 8);
  const rows: string[] = [];
  for (let y = 0; y < bmp.height; y++) {
    let line = "";
    for (let b = 0; b < bytesPerRow; b++) {
      let byte = 0;
      for (let k = 0; k < 8; k++) {
        const x = b * 8 + k;
        if (x < bmp.width && bmp.dots[y * bmp.width + x]) byte |= 0x80 >> k;
      }
      line += HEX[byte >> 4]! + HEX[byte & 15]!;
    }
    rows.push(line);
  }
  return { bytesPerRow, rows };
}

/**
 * Compressão ZPL das linhas (^GFA "ACS"): repetição de caracteres vira
 * contador (G–Y = 1–19, g–z = 20–400), linha só de zeros vira ",", só de F
 * vira "!", e linha igual à anterior vira ":". Reduz muito o envio por USB.
 */
export function compressHexRows(rows: string[]): string {
  const counter = (n: number) => {
    let out = "";
    while (n > 0) {
      if (n >= 20) {
        const twenties = Math.min(20, Math.floor(n / 20));
        out += String.fromCharCode("g".charCodeAt(0) + twenties - 1);
        n -= twenties * 20;
      } else {
        out += String.fromCharCode("G".charCodeAt(0) + n - 1);
        n = 0;
      }
    }
    return out;
  };
  let prev: string | null = null;
  let out = "";
  for (const row of rows) {
    if (row === prev) {
      out += ":";
      continue;
    }
    prev = row;
    if (/^0+$/.test(row)) {
      out += ",";
      continue;
    }
    if (/^F+$/.test(row)) {
      out += "!";
      continue;
    }
    // Zeros até o fim da linha também viram ","
    const trimmed = row.replace(/0+$/, "");
    let line = "";
    for (let i = 0; i < trimmed.length;) {
      const ch = trimmed[i]!;
      let j = i + 1;
      while (j < trimmed.length && trimmed[j] === ch) j++;
      const run = j - i;
      line += run > 1 ? counter(run) + ch : ch;
      i = j;
    }
    out += line + (trimmed.length < row.length ? "," : "");
  }
  return out;
}

export type ZplOptions = {
  /** Escurecimento relativo (^MD), de -30 a 30. */
  darkness?: number;
  copies?: number;
  /** Compressão ACS (padrão: ligada). */
  compress?: boolean;
};

/** Um bitmap monocromático → programa ZPL completo de uma etiqueta. */
export function monoToZpl(bmp: MonoBitmap, opts: ZplOptions = {}): string {
  const { bytesPerRow, rows } = monoToHexRows(bmp);
  const total = bytesPerRow * bmp.height;
  const data = opts.compress === false ? rows.join("") : compressHexRows(rows);
  const md = Math.max(-30, Math.min(30, Math.round(opts.darkness ?? 0)));
  const copies = Math.max(1, Math.min(99, Math.floor(opts.copies ?? 1)));
  return (
    `^XA^CI28^PW${bmp.width}^LL${bmp.height}^LH0,0^MD${md}` +
    `^FO0,0^GFA,${total},${total},${bytesPerRow},${data}^FS^PQ${copies}^XZ`
  );
}

/** Descompacta o ^GFA (para testes e para conferir o que foi enviado). */
export function expandCompressedRows(data: string, bytesPerRow: number): string[] {
  const width = bytesPerRow * 2;
  const rows: string[] = [];
  let line = "";
  let prev = "0".repeat(width);
  let pending = 0;
  const flush = (fill: string) => {
    rows.push((line + fill.repeat(width)).slice(0, width));
    prev = rows[rows.length - 1]!;
    line = "";
  };
  for (const ch of data) {
    if (ch === ",") {
      flush("0");
      continue;
    }
    if (ch === "!") {
      flush("F");
      continue;
    }
    if (ch === ":") {
      rows.push(prev);
      continue;
    }
    if (ch >= "G" && ch <= "Y") {
      pending += ch.charCodeAt(0) - "G".charCodeAt(0) + 1;
      continue;
    }
    if (ch >= "g" && ch <= "z") {
      pending += (ch.charCodeAt(0) - "g".charCodeAt(0) + 1) * 20;
      continue;
    }
    line += ch.repeat(pending || 1);
    pending = 0;
    if (line.length >= width) flush("0");
  }
  return rows;
}
