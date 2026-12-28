import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { listStoredUsers } from '@/services/db/storedPublicKeys.ts';
import { parseImportPayloadText } from '@/utils/parseImportPayloadText.ts';
import { validateBaseJsonText } from '@/utils/validateBaseJsonText.ts';

export const UNKNOWN_SENDER_LABEL = 'Not known';

export async function resolveUsernameForKeyId(
  keyId: string | null,
): Promise<string> {
  if (!keyId) {
    return UNKNOWN_SENDER_LABEL;
  }

  const users = await listStoredUsers();
  const match = users.find((user) => user.keyId === keyId);
  return match?.username ?? UNKNOWN_SENDER_LABEL;
}

/**
 * v10 sender addressing (ADR 0024 / migration plan §6.1): the sender's
 * `keyId` is the base64url SHA-256 thumbprint of the sender's ML-DSA-65
 * public key — replacing the v9 P-256 JWK thumbprint
 * (`ecPublicJwkThumbprintSha256`) over `senderPublicJwk` /
 * `sharerPublicJwk`, which v10 cores/shares no longer carry.
 *
 * Returns `null` for missing or malformed key material: the label path runs
 * on untrusted import text and must never throw — an unresolvable sender
 * degrades to {@link UNKNOWN_SENDER_LABEL}.
 */
function keyIdFromMlDsaPublicKeyBase64(value: unknown): string | null {
  if (typeof value !== 'string' || !value) {
    return null;
  }
  try {
    // `mlDsaPublicKeyFromBase64` is fail-closed on Base64 and key length.
    return mlDsaPublicKeyKeyId(mlDsaPublicKeyFromBase64(value));
  } catch {
    return null;
  }
}

export async function resolveSenderLabelFromImportText(
  manifestText: string,
): Promise<string> {
  const parsed = parseImportPayloadText(manifestText);
  if (parsed.ok === false) {
    return UNKNOWN_SENDER_LABEL;
  }

  if (parsed.payload.kind === 'share') {
    // Share v2 (ADR 0024): `sharerMlDsaPublicKey` replaces the v1
    // `sharerPublicJwk`. The share object is already structurally validated
    // by `parseImportPayloadText`; the typeof/length check above stays
    // fail-closed on the unchecked field casts.
    const senderKeyId = keyIdFromMlDsaPublicKeyBase64(
      parsed.payload.share.sharerMlDsaPublicKey,
    );
    return resolveUsernameForKeyId(senderKeyId);
  }

  const manifestBase = validateBaseJsonText(parsed.payload.fullPayloadJson);
  if (manifestBase.ok === false) {
    return UNKNOWN_SENDER_LABEL;
  }

  // v10 core: `senderMlDsaPublicKey` replaces the v1 `senderPublicJwk`.
  const senderKeyId = keyIdFromMlDsaPublicKeyBase64(
    manifestBase.parsed.senderMlDsaPublicKey,
  );
  return resolveUsernameForKeyId(senderKeyId);
}

/** @deprecated Use resolveSenderLabelFromImportText */
export async function resolveSenderLabelFromManifestText(
  manifestText: string,
): Promise<string> {
  return resolveSenderLabelFromImportText(manifestText);
}
