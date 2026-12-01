import "server-only";
import { parseKey } from "@mais/core/crypto";

/**
 * Chave da biometria: a mesma ENCRYPTION_KEY dos segredos do banco. A
 * assinatura facial nunca é gravada em claro (ver face-core.ts).
 */
let key: Buffer | null = null;
export const faceKey = () => (key ??= parseKey(process.env.ENCRYPTION_KEY));

export {
  enrollFace,
  faceStats,
  identifyFace,
  invalidateFaceCache,
  purgeProjectFaces,
  removeFace,
} from "./face-core";
