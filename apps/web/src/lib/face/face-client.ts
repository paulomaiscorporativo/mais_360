"use client";

/**
 * RECONHECIMENTO FACIAL NO NAVEGADOR — face-api (vladmandic 1.7.15) servido
 * pela própria aplicação em /vendor/face-api: nenhum serviço externo, nenhuma
 * imagem sai do aparelho. Transforma o rosto numa assinatura de 128 números;
 * a comparação acontece no servidor, restrita ao projeto.
 *
 * Detector "tiny" + 68 pontos + reconhecimento. Rosto de perto (selfie,
 * totem) é achado com mais confiança em resolução menor (224/160).
 */

const BASE = "/vendor/face-api";

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
type Landmarks = { positions: Point[] };
type Detection = {
  detection: { box: Box; score: number };
  landmarks: Landmarks;
  alignedRect: unknown;
};
type FaceSource = HTMLCanvasElement | HTMLVideoElement | HTMLImageElement;

type FaceApi = {
  tf: { setBackend(b: string): Promise<boolean>; getBackend(): string; ready(): Promise<void> };
  nets: {
    tinyFaceDetector: { loadFromUri(u: string): Promise<void> };
    faceLandmark68Net: { loadFromUri(u: string): Promise<void> };
    faceRecognitionNet: { loadFromUri(u: string): Promise<void> };
  };
  TinyFaceDetectorOptions: new (o: { inputSize: number; scoreThreshold?: number }) => unknown;
  detectAllFaces(src: FaceSource, opts: unknown): { withFaceLandmarks(): Promise<Detection[]> };
  extractFaces(src: FaceSource, rects: unknown[]): Promise<HTMLCanvasElement[]>;
  computeFaceDescriptor(face: HTMLCanvasElement): Promise<Float32Array>;
};

declare global {
  interface Window {
    faceapi?: FaceApi;
  }
}

let loading: Promise<FaceApi> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.faceapi) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () =>
      reject(new Error("Não foi possível carregar o reconhecimento facial. Verifique a internet."));
    document.head.appendChild(s);
  });
}

/** Biblioteca + modelos (~7 MB na primeira vez; depois fica no cache do navegador). */
export function loadFaceApi(onProgress: (msg: string) => void = () => {}): Promise<FaceApi> {
  if (loading) return loading;
  loading = (async () => {
    onProgress("Carregando o reconhecimento facial…");
    await loadScript(`${BASE}/face-api.js`);
    const fa = window.faceapi;
    if (!fa) throw new Error("Reconhecimento facial indisponível neste navegador.");
    try {
      await fa.tf.setBackend("webgl");
    } catch {
      // segue com o padrão
    }
    if (fa.tf.getBackend() !== "webgl") {
      try {
        await fa.tf.setBackend("cpu");
      } catch {
        // sem alternativa
      }
    }
    await fa.tf.ready();
    onProgress("Preparando os modelos (só a primeira vez demora mais)…");
    const m = `${BASE}/model`;
    await Promise.all([
      fa.nets.tinyFaceDetector.loadFromUri(m),
      fa.nets.faceLandmark68Net.loadFromUri(m),
      fa.nets.faceRecognitionNet.loadFromUri(m),
    ]);
    // "Aquece" a GPU: a primeira inferência é lenta, melhor que seja agora
    const c = document.createElement("canvas");
    c.width = c.height = 160;
    try {
      await fa
        .detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 160 }))
        .withFaceLandmarks();
    } catch {
      // sem problema
    }
    return fa;
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

export type FaceRead = {
  box: Box;
  score: number;
  landmarks: Landmarks;
  count: number;
  aligned: unknown;
  source: FaceSource;
};

const area = (b: Box) => b.width * b.height;

/** Detecta o MAIOR rosto (quem está na frente), tentando resoluções em sequência. */
export async function detectFace(
  source: FaceSource,
  sizes: number[] = [224, 160, 320],
  minScore = 0.4,
): Promise<FaceRead | null> {
  const fa = await loadFaceApi();
  let found: Detection[] = [];
  for (const inputSize of sizes) {
    found = await fa
      .detectAllFaces(
        source,
        new fa.TinyFaceDetectorOptions({ inputSize, scoreThreshold: minScore }),
      )
      .withFaceLandmarks();
    if (found.length) break;
  }
  if (!found.length) return null;
  found.sort((a, b) => area(b.detection.box) - area(a.detection.box));
  const d = found[0]!;
  return {
    box: d.detection.box,
    score: d.detection.score,
    landmarks: d.landmarks,
    count: found.length,
    aligned: d.alignedRect,
    source,
  };
}

/** Assinatura (128 números) do rosto já detectado. */
export async function faceDescriptor(read: FaceRead): Promise<number[]> {
  const fa = await loadFaceApi();
  const [face] = await fa.extractFaces(read.source, [read.aligned]);
  if (!face) throw new Error("Não conseguimos recortar o rosto. Tente de novo.");
  return Array.from(await fa.computeFaceDescriptor(face));
}

function sizeOf(src: FaceSource) {
  if (src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight };
  if (src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight };
  return { w: src.width, h: src.height };
}

const mean = (pts: Point[]) => {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  return { x: x / pts.length, y: y / pts.length };
};

/** O rosto está bom para ler? Dica curta para a tela. */
export function assessFace(
  read: FaceRead | null,
  opts: { minSize?: number; maxSize?: number; slack?: number; onlyOne?: boolean } = {},
): { ok: boolean; hint: string } {
  const { minSize = 0.22, maxSize = 0.92, slack = 0.28, onlyOne = false } = opts;
  if (!read) return { ok: false, hint: "Posicione o rosto no oval" };
  if (onlyOne && read.count > 1) return { ok: false, hint: "Só uma pessoa na câmera, por favor" };
  const { w, h } = sizeOf(read.source);
  const b = read.box;
  if (b.width / w < minSize) return { ok: false, hint: "Aproxime-se um pouco" };
  if (b.width / w > maxSize) return { ok: false, hint: "Afaste-se um pouco" };
  const cx = (b.x + b.width / 2) / w;
  const cy = (b.y + b.height / 2) / h;
  if (Math.abs(cx - 0.5) > slack || Math.abs(cy - 0.5) > slack)
    return { ok: false, hint: "Centralize o rosto no oval" };
  if (b.x < 0 || b.y < 0 || b.x + b.width > w || b.y + b.height > h)
    return { ok: false, hint: "Centralize o rosto no oval" };
  const p = read.landmarks.positions;
  const left = mean(p.slice(36, 42));
  const right = mean(p.slice(42, 48));
  const nose = p[30] ?? left;
  const eyes = Math.hypot(right.x - left.x, right.y - left.y) || 1;
  const turn = Math.abs(nose.x - (left.x + right.x) / 2) / eyes;
  const tilt = (Math.abs(Math.atan2(right.y - left.y, right.x - left.x)) * 180) / Math.PI;
  if (turn > 0.22 || tilt > 18) return { ok: false, hint: "Olhe de frente para a câmera" };
  if (read.score < 0.5) return { ok: false, hint: "Melhore a luz no rosto" };
  return { ok: true, hint: "" };
}

/** Abertura dos olhos (EAR) — base da prova de vida por piscada. */
export function eyeAspectRatio(l: Landmarks): number {
  const p = l.positions;
  const d = (a: number, b: number) =>
    Math.hypot((p[a]?.x ?? 0) - (p[b]?.x ?? 0), (p[a]?.y ?? 0) - (p[b]?.y ?? 0));
  const e1 = (d(37, 41) + d(38, 40)) / (2 * d(36, 39) || 1);
  const e2 = (d(43, 47) + d(44, 46)) / (2 * d(42, 45) || 1);
  return (e1 + e2) / 2;
}

/** Piscada: olho aberto → fechado (≤ 72% do normal) → aberto de novo. */
export function blinkDetector() {
  let hist: { t: number; v: number }[] = [];
  let closed = false;
  return {
    feed(value: number): boolean {
      const t = performance.now();
      hist.push({ t, v: value });
      hist = hist.filter((h) => t - h.t < 2500);
      const base = Math.max(...hist.map((h) => h.v));
      if (base < 0.18 || hist.length < 3) return false;
      if (value < base * 0.72) closed = true;
      else if (closed && value > base * 0.88) {
        closed = false;
        hist = [];
        return true;
      }
      return false;
    },
    reset() {
      hist = [];
      closed = false;
    },
  };
}

/**
 * Copia para um canvas EXATAMENTE o que a pessoa vê no elemento com
 * object-fit: cover — detecção e assinatura saem do mesmo quadro.
 */
export function captureVisible(
  video: HTMLVideoElement,
  frame: HTMLElement,
  maxWidth = 640,
): HTMLCanvasElement {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const ar = frame.clientWidth / frame.clientHeight || 1;
  let w = vw;
  let h = vw / ar;
  if (h > vh) {
    h = vh;
    w = vh * ar;
  }
  const scale = Math.min(1, maxWidth / w);
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  c.getContext("2d")?.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, c.width, c.height);
  return c;
}
