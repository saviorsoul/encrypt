import { parseManifestShareCorePayload } from '@encrypt/core/crypto/manifestShare';
import { parseManifestCorePayload } from '@encrypt/core/crypto/manifestStorage';
import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import type { CommentPayload } from '@encrypt/core/types/comment';
import { parseBaseJsonObjectOrThrow } from '@encrypt/core/utils/validateBaseJsonText';

export type FeedIdentity = {
  keyId: string;
  /** ML-DSA-65 public key (standard Base64) carried on the wire payload. */
  mlDsaPublicKey: string;
};

function identityFromMlDsaPublicKey(mlDsaPublicKey: string): FeedIdentity {
  return {
    keyId: mlDsaPublicKeyKeyId(mlDsaPublicKeyFromBase64(mlDsaPublicKey)),
    mlDsaPublicKey,
  };
}

export function getSenderIdentityFromCorePayload(
  payload: string,
): FeedIdentity | null {
  try {
    const parsed = parseManifestCorePayload(payload);
    return identityFromMlDsaPublicKey(parsed.senderMlDsaPublicKey);
  } catch {
    return null;
  }
}

export function getCommentAuthorIdentityFromPayload(
  payload: string,
): FeedIdentity | null {
  try {
    const parsed = parseBaseJsonObjectOrThrow(
      payload,
    ) as unknown as CommentPayload;
    return identityFromMlDsaPublicKey(parsed.senderMlDsaPublicKey);
  } catch {
    return null;
  }
}

export function getSharerIdentityFromSharePayload(
  payload: string,
): FeedIdentity | null {
  try {
    const parsed = parseManifestShareCorePayload(payload);
    return identityFromMlDsaPublicKey(parsed.sharerMlDsaPublicKey);
  } catch {
    return null;
  }
}
