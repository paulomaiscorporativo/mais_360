"use client";

import { CameraOff, Eye, ScanFace } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import {
  assessFace,
  blinkDetector,
  captureVisible,
  detectFace,
  eyeAspectRatio,
  faceDescriptor,
  loadFaceApi,
} from "@/lib/face/face-client";

/**
 * Câmera com oval de enquadramento para o reconhecimento facial.
 *  • "enroll"   — cadastro: 3 leituras firmes do mesmo rosto.
 *  • "identify" — totem: 2 leituras rápidas.
 * Com `liveness`, pede uma piscada antes de ler (prova de vida simples contra
 * foto impressa). Nenhuma imagem sai do aparelho: só as assinaturas.
 */
export function FaceCapture({
  mode,
  liveness = false,
  onDescriptors,
  paused = false,
  className,
  size = "md",
}: {
  mode: "enroll" | "identify";
  liveness?: boolean;
  onDescriptors: (descriptors: number[][], meta: { durationMs: number; liveness: boolean }) => void;
  paused?: boolean;
  className?: string;
  size?: "md" | "lg";
}) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const cbRef = useRef(onDescriptors);
  const pausedRef = useRef(paused);
  const [hint, setHint] = useState("Abrindo a câmera…");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [good, setGood] = useState(false);
  const [needBlink, setNeedBlink] = useState(liveness);

  useEffect(() => {
    cbRef.current = onDescriptors;
    pausedRef.current = paused;
  });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const blink = blinkDetector();
    let blinked = !liveness;
    let reads: number[][] = [];
    let started = 0;
    const target = mode === "enroll" ? 3 : 2;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          window.isSecureContext
            ? "Este navegador não libera a câmera."
            : "A câmera exige o endereço com https://.",
        );
        return;
      }
      try {
        const loadingModels = loadFaceApi((m) => !stopped && setHint(m));
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play().catch(() => {});
        await loadingModels;
      } catch (e) {
        setError(
          e instanceof Error && e.name === "NotAllowedError"
            ? "A câmera foi bloqueada. Libere o acesso nas permissões do navegador."
            : e instanceof Error && e.message.includes("reconhecimento")
              ? e.message
              : "Não conseguimos abrir a câmera deste aparelho.",
        );
        return;
      }
      if (stopped) return;
      setHint(liveness ? "Olhe para a câmera e pisque devagar" : "Posicione o rosto no oval");
      started = performance.now();
      loop();
    }

    async function loop() {
      if (stopped) return;
      const v = video.current;
      const f = frame.current;
      if (v && f && v.readyState >= 2 && !pausedRef.current) {
        try {
          const shot = captureVisible(v, f);
          const read = await detectFace(shot);
          const check = assessFace(read, { onlyOne: mode === "enroll" });
          setGood(check.ok);
          if (!check.ok || !read) {
            setHint(check.hint);
          } else if (!blinked) {
            setHint("Agora pisque devagar");
            if (blink.feed(eyeAspectRatio(read.landmarks))) {
              blinked = true;
              setNeedBlink(false);
            }
          } else {
            setHint(mode === "enroll" ? "Fique parado(a)…" : "Lendo…");
            reads.push(await faceDescriptor(read));
            setProgress(reads.length / target);
            if (reads.length >= target) {
              const out = reads;
              reads = [];
              setProgress(0);
              cbRef.current(out, {
                durationMs: Math.round(performance.now() - started),
                liveness: blinked && liveness,
              });
              // Uma nova rodada só depois de o pai "despausar"
              pausedRef.current = true;
              blinked = !liveness;
              setNeedBlink(liveness);
              blink.reset();
              started = performance.now();
            }
          }
        } catch {
          setHint("Ajuste o rosto no oval");
        }
      } else if (pausedRef.current) {
        reads = [];
      }
      timer = setTimeout(loop, mode === "enroll" ? 220 : 120);
    }

    void start();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [mode, liveness]);

  if (error)
    return (
      <div
        role="alert"
        className={cn(
          "border-border-strong bg-surface-muted text-fg-muted flex aspect-[3/4] w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-6 text-center text-base",
          className,
        )}
      >
        <CameraOff className="text-fg-subtle size-8" />
        {error}
      </div>
    );

  return (
    <div className={cn("flex w-full flex-col items-center gap-4", className)}>
      <div
        ref={frame}
        className={cn(
          "relative w-full overflow-hidden rounded-lg bg-black",
          size === "lg" ? "aspect-[3/4] max-w-md" : "aspect-[3/4] max-w-sm",
        )}
      >
        <video
          ref={video}
          muted
          playsInline
          className="absolute inset-0 size-full -scale-x-100 object-cover"
        />
        {/* Oval de enquadramento: fora dele escurece; a borda acende quando o rosto está bom */}
        <svg
          aria-hidden
          viewBox="0 0 300 400"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 size-full"
        >
          <defs>
            <mask id="oval-cut">
              <rect width="300" height="400" fill="white" />
              <ellipse cx="150" cy="190" rx="105" ry="140" fill="black" />
            </mask>
          </defs>
          <rect width="300" height="400" fill="rgb(0 0 0 / 0.55)" mask="url(#oval-cut)" />
          <ellipse
            cx="150"
            cy="190"
            rx="105"
            ry="140"
            fill="none"
            strokeWidth="3"
            className={cn(
              "transition-[stroke] duration-200",
              good ? "stroke-success" : "stroke-white/70",
            )}
            strokeDasharray={good ? undefined : "8 8"}
          />
        </svg>
        {progress > 0 && (
          <div className="absolute inset-x-6 bottom-5 h-1.5 overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full rounded-full bg-white transition-[width] duration-150"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        )}
      </div>
      <p
        role="status"
        aria-live="polite"
        className={cn(
          "flex min-h-7 items-center gap-2 text-center font-medium",
          size === "lg" ? "text-xl" : "text-base",
        )}
      >
        {needBlink && liveness ? (
          <Eye className="text-brand-text size-5 shrink-0" />
        ) : (
          <ScanFace className="text-brand-text size-5 shrink-0" />
        )}
        {hint}
      </p>
    </div>
  );
}
