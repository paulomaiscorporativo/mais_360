import { BadgeCheck, ClipboardList, ScanFace, Tags } from "lucide-react";
import { LinkTabs } from "@/components/ui/tabs";
import { guard } from "@/server/auth";
import { projectBase, requireProjectFeature } from "@/server/projects";

/**
 * Credenciamento (balcão, lista da recepção, etiquetas e biometria). A
 * checagem do recurso ACCREDITATION acontece aqui, antes de qualquer
 * streaming — recurso desligado vira 404 real.
 */
export default async function AccreditationLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ ws: string; tenant: string; project: string }>;
}) {
  const { ws, tenant, project } = await params;
  const p = await guard(requireProjectFeature(ws, tenant, project, "ACCREDITATION"));
  const base = `${projectBase(ws, tenant, project)}/credenciamento`;
  const items = [
    { href: base, label: "Balcão", icon: <BadgeCheck className="size-4" />, exact: true },
    {
      href: `${base}/recepcao`,
      label: "Lista da recepção",
      icon: <ClipboardList className="size-4" />,
    },
    { href: `${base}/etiquetas`, label: "Etiquetas", icon: <Tags className="size-4" /> },
  ];
  if (p.features.has("FACE_RECOGNITION"))
    items.push({
      href: `${base}/biometria`,
      label: "Biometria",
      icon: <ScanFace className="size-4" />,
    });
  return (
    <div className="flex flex-col gap-6">
      <LinkTabs items={items} className="-mt-2" />
      {children}
    </div>
  );
}
