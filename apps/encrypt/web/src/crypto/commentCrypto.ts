export * from '@encrypt/core/crypto/commentCrypto';

import { encryptCommentWithMessageKey as encryptCommentWithAccess } from '@encrypt/core/crypto/commentCrypto';
import { decryptComment as decryptCommentWithAccess } from '@encrypt/core/crypto/commentCrypto';
import type {
  MlDsaPrivateKey,
  MlDsaPublicKey,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import type { MlKemPrivateKey } from '@encrypt/core/crypto/pq/pqMlKem';
import { resolveParentMessageAccess } from '@/crypto/manifestShare.ts';
import { getMessageKeyManifestEntry } from '@/services/db/storedMessageKeyManifest.ts';

/**
 * Encrypt a comment under the parent message key, resolving parent access from
 * the local DB.
 *
 * Signature change vs v9: `recipientPrivateKey` (ECDH `CryptoKey`) → the
 * author's ML-KEM-768 secret key; `senderPublicKey` (ES256 `CryptoKey`) →
 * ML-DSA-65 public key bytes; `senderSigningPrivateKey` (ES256) → ML-DSA-65
 * secret key bytes (ADR 0024).
 */
export async function encryptCommentWithMessageKey(
  commentText: string,
  messageId: string,
  _messageCorePayload: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  senderPublicKey: MlDsaPublicKey,
  senderMlDsaPrivateKey: MlDsaPrivateKey,
): Promise<string> {
  const access = await resolveParentMessageAccess(messageId, recipientKeyId);
  if (!access) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }
  return encryptCommentWithAccess(
    commentText,
    messageId,
    access,
    recipientKeyId,
    mlKemPrivateKey,
    senderPublicKey,
    senderMlDsaPrivateKey,
    (id, keyId) => getMessageKeyManifestEntry(id, keyId),
  );
}

/**
 * Decrypt a comment, resolving parent access from the local DB.
 *
 * Signature change vs v9: the recipient's ECDH `CryptoKey` → ML-KEM-768
 * secret key.
 */
export async function decryptComment(
  payloadJson: string,
  messageId: string,
  _messageCorePayload: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<string> {
  const access = await resolveParentMessageAccess(messageId, recipientKeyId);
  if (!access) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }
  return decryptCommentWithAccess(
    payloadJson,
    messageId,
    access,
    recipientKeyId,
    mlKemPrivateKey,
    (id, keyId) => getMessageKeyManifestEntry(id, keyId),
  );
}
