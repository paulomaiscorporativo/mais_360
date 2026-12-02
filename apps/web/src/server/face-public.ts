import "server-only";
import { faceRetentionUntil } from "@mais/core/accreditation";
import type { Credential } from "./invite-public";

/**
 * Selfie na credencial pública: só aparece (e só funciona no servidor) com
 * credenciamento + reconhecimento facial ligados no projeto, a opção ativa
 * no credenciamento e a inscrição válida. Quem não quiser usa QR ou código.
 */
export async function selfEnrollment(c: Credential) {
  const reg = c.registration;
  const settings = await c.db.accreditationSettings.findFirst({
    where: { projectId: c.project.id },
  });
  const enabled =
    c.features.has("ACCREDITATION") &&
    c.features.has("FACE_RECOGNITION") &&
    (settings?.faceSelfEnrollment ?? true) &&
    reg.status !== "CANCELED";
  if (!enabled) return null;
  const now = new Date();
  const deleteAt = faceRetentionUntil({
    startsAt: c.project.startsAt,
    endsAt: c.project.endsAt,
    retentionDays: settings?.faceRetentionDays ?? 7,
    enrolledAt: now,
  });
  // Projeto já encerrado e fora do prazo: não faz sentido cadastrar
  if (c.eventEnd && c.eventEnd < now) return null;
  const current = await c.db.faceEnrollment.findFirst({
    where: { projectId: c.project.id, personId: reg.personId, expiresAt: { gt: now } },
    select: { expiresAt: true },
  });
  return { enrolledUntil: current?.expiresAt ?? null, deleteAt };
}
