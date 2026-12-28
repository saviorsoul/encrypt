import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import type { ManifestPayload } from '@/types/manifest.ts';
import type { ThreadSide } from '@/types/oneToOne.ts';

/**
 * Resolve which side of a 1:1 thread sent a manifest.
 *
 * Signature change vs v9: the sender identity is now the ML-DSA-65 public key
 * carried in the manifest core (`senderMlDsaPublicKey`); its v10 address is
 * the synchronous SHA-256 thumbprint (`mlDsaPublicKeyKeyId`), replacing the
 * async ECDH JWK thumbprint. Proposal: rename to
 * `resolveMessageSideFromManifestSenderMlDsa` — kept for call-site continuity.
 */
export function resolveMessageSideFromManifestSender(
  manifest: ManifestPayload,
  senderKeyId: string | null,
  recipientKeyId: string | null,
): ThreadSide {
  const manifestSenderKeyId = mlDsaPublicKeyKeyId(
    mlDsaPublicKeyFromBase64(manifest.senderMlDsaPublicKey),
  );

  if (senderKeyId && manifestSenderKeyId === senderKeyId) {
    return 'sender';
  }
  if (recipientKeyId && manifestSenderKeyId === recipientKeyId) {
    return 'recipient';
  }

  throw new Error(
    'Manifest sender does not match the sender or recipient key of this conversation.',
  );
}
