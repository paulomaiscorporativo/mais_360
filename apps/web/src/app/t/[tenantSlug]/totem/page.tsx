import type { Metadata, Viewport } from "next";
import { MonitorOff } from "lucide-react";
import { currentKiosk, kioskConfigVersion } from "@/server/kiosk";
import { KioskApp } from "./kiosk-app";
import { Pairing } from "./pairing";

type Params = { params: Promise<{ tenantSlug: string }> };

export const metadata: Metadata = {
  title: { absolute: "Autoatendimento" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Tela de toque: sem zoom acidental
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1 };

/**
 * Totem de autocredenciamento (tela cheia). Sem pareamento, pede o código
 * gerado no console; pareado, roda o fluxo boas-vindas → identificação →
 * confirmação → check-in → etiqueta.
 */
export default async function KioskPage({ params }: Params) {
  const { tenantSlug } = await params;
  const s = await currentKiosk(tenantSlug);
  if (s.state === "UNPAIRED") return <Pairing tenantSlug={tenantSlug} />;
  if (s.state !== "READY")
    return (
      <main className="grid min-h-dvh place-items-center p-8 text-center">
        <div className="flex max-w-md flex-col items-center gap-4">
          <MonitorOff className="text-fg-subtle size-12" />
          <h1 className="text-3xl font-semibold tracking-tight">{s.name}</h1>
          <p className="text-fg-muted text-xl">
            {s.state === "DISABLED"
              ? "Este totem está desativado. Procure a recepção."
              : "O autoatendimento não está ligado neste evento. Procure a recepção."}
          </p>
        </div>
      </main>
    );
  const { kiosk, project, tenant, faceOn } = s.ctx;
  const logo = tenant.branding?.logoFileId ? `/api/files/${tenant.branding.logoFileId}` : null;
  return (
    <KioskApp
      tenantSlug={tenantSlug}
      title={kiosk.welcomeTitle || project.name}
      tenantName={tenant.name}
      logo={logo}
      methods={{
        face: faceOn,
        qr: kiosk.methods.includes("QR"),
        code: kiosk.methods.includes("LOGIN"),
      }}
      liveness={kiosk.livenessRequired}
      confirmBeforePrint={kiosk.confirmBeforePrint}
      printEnabled={kiosk.printEnabled}
      printMode={kiosk.printMode}
      driver={kiosk.printerDriver}
      idleSeconds={Math.max(10, kiosk.idleSeconds)}
      version={kioskConfigVersion(kiosk)}
    />
  );
}
