import type { CommentPayload, CommentSignableBody } from '../types/comment.ts';
import { base64ToBytes, bytesToBase64 } from '../utils/bytes.ts';
import {
  COMMENT_HKDF_INFO,
  COMMENT_VERSION,
  COMMENT_WRAP,
} from '../constants/comment.ts';
import { HKDF_SALT_LENGTH } from '../constants/manifest.ts';
import {
  aesGcmDecryptManifestBody,
  parseEncryptedContentWire,
} from '../crypto/manifestDecrypt.ts';
import { decryptParentMessageDekFromAccess } from '../crypto/manifestShare.ts';
import type { KeyManifestLookup, ParentMessageAccess } from '../feed/access.ts';
import {
  aesGcmEncryptManifestBody,
  deriveAesGcmKeyFromHkdfMaterial,
  encryptedContentToSignableBody,
  importSharedSecretAsHkdfKeyMaterial,
  type ManifestEncryptedContent,
} from '../crypto/manifestEncrypt.ts';
import {
  signCanonicalBodyWithMlDsa,
  verifyCanonicalSignatureWithMlDsa,
} from '../crypto/manifestSign.ts';
import {
  mlDsaPublicKeyFromBase64,
  mlDsaPublicKeyToBase64,
  type MlDsaPrivateKey,
  type MlDsaPublicKey,
} from './pq/pqMlDsa.ts';
import { mlDsaPublicKeyKeyId } from './pq/pqIdentity.ts';
import type { MlKemPrivateKey } from './pq/pqMlKem.ts';
import { parseBaseJsonObjectOrThrow } from '../utils/validateBaseJsonText.ts';

function parseCommentHkdfSalt(saltBase64: string): Uint8Array<ArrayBuffer> {
  const salt = new Uint8Array(base64ToBytes(saltBase64));
  if (salt.length !== HKDF_SALT_LENGTH) {
    throw new Error(
      `Comment HKDF salt must be ${HKDF_SALT_LENGTH} bytes after base64 decode.`,
    );
  }
  return salt;
}

export function generateCommentHkdfSalt(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(HKDF_SALT_LENGTH));
}

export async function importCommentHkdfKeyMaterialFromDek(
  rawDek: ArrayBuffer,
): Promise<{
  hkdfKeyMaterial: CryptoKey;
  dekBase64: string;
  hkdfMaterialFingerprintBase64: string;
}> {
  const hkdfKeyMaterial = await importSharedSecretAsHkdfKeyMaterial(rawDek);
  const digest = await crypto.subtle.digest('SHA-256', rawDek);
  return {
    hkdfKeyMaterial,
    dekBase64: bytesToBase64(new Uint8Array(rawDek)),
    hkdfMaterialFingerprintBase64: bytesToBase64(new Uint8Array(digest)),
  };
}

export async function deriveCommentKeyFromDek(
  rawDek: ArrayBuffer,
  hkdfSalt: Uint8Array<ArrayBuffer>,
  options: { extractable?: boolean } = {},
): Promise<CryptoKey> {
  const hkdfKeyMaterial = await importSharedSecretAsHkdfKeyMaterial(rawDek);
  return deriveCommentKeyFromHkdfMaterial(hkdfKeyMaterial, hkdfSalt, options);
}

export async function deriveCommentKeyFromHkdfMaterial(
  hkdfKeyMaterial: CryptoKey,
  hkdfSalt: Uint8Array<ArrayBuffer>,
  options: { extractable?: boolean } = {},
): Promise<CryptoKey> {
  return deriveAesGcmKeyFromHkdfMaterial(hkdfKeyMaterial, hkdfSalt, {
    info: COMMENT_HKDF_INFO,
    keyUsages: ['encrypt', 'decrypt'],
    extractable: options.extractable,
  });
}

export async function encryptCommentBody(
  commentKey: CryptoKey,
  commentText: string,
): Promise<ManifestEncryptedContent> {
  return aesGcmEncryptManifestBody(commentKey, commentText);
}

export function validateCommentPayload(payload: CommentPayload): string | null {
  if (payload.version !== COMMENT_VERSION) {
    return `Unsupported comment version: ${payload.version}`;
  }
  if (payload.wrap !== COMMENT_WRAP) {
    return `Unsupported comment wrap: ${payload.wrap}`;
  }
  if (typeof payload.messageId !== 'string' || !payload.messageId) {
    return 'Comment is missing messageId.';
  }
  if (
    !payload.senderMlDsaPublicKey ||
    typeof payload.senderSignature !== 'string'
  ) {
    return 'Comment is missing signature fields.';
  }
  if (typeof payload.salt !== 'string' || !payload.salt) {
    return 'Comment is missing HKDF salt.';
  }
  if (!payload.encryptedContent) {
    return 'Comment is missing encryptedContent.';
  }
  return null;
}

/**
 * Verify a comment signature (ML-DSA-65 over the signable body, fail-closed).
 *
 * Signature change vs v1: ES256 JWK → the sender's ML-DSA-65 public key
 * carried as `senderMlDsaPublicKey`; synchronous (noble).
 */
export function verifyCommentSignature(payload: CommentPayload): void {
  const validationError = validateCommentPayload(payload);
  if (validationError) {
    throw new Error(validationError);
  }

  const { senderSignature, ...signableBody } = payload;
  verifyCanonicalSignatureWithMlDsa(
    mlDsaPublicKeyFromBase64(payload.senderMlDsaPublicKey),
    senderSignature,
    signableBody,
    'Comment signature verification failed (payload may have been tampered with).',
  );
}

/**
 * Build the comment v2 signable body.
 *
 * Signature change vs v1: `senderPublicKey` was an ES256 `CryptoKey` exported
 * as a JWK; it is now the sender's ML-DSA-65 public key raw bytes, carried as
 * `senderMlDsaPublicKey` (standard Base64). Synchronous.
 */
export function buildCommentSignableBody({
  messageId,
  senderPublicKey,
  hkdfSalt,
  encryptedContent,
}: {
  messageId: string;
  senderPublicKey: MlDsaPublicKey;
  hkdfSalt: Uint8Array<ArrayBuffer>;
  encryptedContent: ManifestEncryptedContent;
}): CommentSignableBody {
  return {
    version: COMMENT_VERSION,
    wrap: COMMENT_WRAP,
    messageId,
    senderMlDsaPublicKey: mlDsaPublicKeyToBase64(senderPublicKey),
    salt: bytesToBase64(hkdfSalt),
    encryptedContent: encryptedContentToSignableBody(encryptedContent),
  };
}

/**
 * Serialize a signed comment payload (signature + signable body).
 *
 * Signature change vs v1: ES256 `CryptoKey` → ML-DSA-65 secret key bytes;
 * synchronous (noble). Proposal: `signCommentPayloadMlDsa` — name kept for
 * call-site continuity.
 */
export function signCommentPayload(
  signableBody: CommentSignableBody,
  senderMlDsaPrivateKey: MlDsaPrivateKey,
): string {
  const senderSignature = signCanonicalBodyWithMlDsa(
    senderMlDsaPrivateKey,
    signableBody,
  );
  return JSON.stringify({ senderSignature, ...signableBody });
}

/**
 * Encrypt a comment under the parent message DEK (HKDF-derived — unchanged by
 * the v10 migration). Only the author's own key-manifest shard and ML-KEM
 * secret key are required.
 *
 * Signature change vs v1: `recipientPrivateKey` (ECDH `CryptoKey`) → the
 * author's ML-KEM-768 secret key; `senderPublicKey` (ES256 `CryptoKey`) →
 * ML-DSA-65 public key bytes; `senderSigningPrivateKey` (ES256) → ML-DSA-65
 * secret key bytes.
 */
export async function encryptCommentWithMessageKey(
  commentText: string,
  messageId: string,
  access: ParentMessageAccess,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  senderPublicKey: MlDsaPublicKey,
  senderMlDsaPrivateKey: MlDsaPrivateKey,
  getManifestEntry: KeyManifestLookup,
): Promise<string> {
  const rawDek = await decryptParentMessageDekFromAccess(
    access,
    recipientKeyId,
    mlKemPrivateKey,
    getManifestEntry,
  );
  const hkdfSalt = generateCommentHkdfSalt();
  const commentKey = await deriveCommentKeyFromDek(rawDek, hkdfSalt);
  const encryptedContent = await encryptCommentBody(commentKey, commentText);
  const signableBody = buildCommentSignableBody({
    messageId,
    senderPublicKey,
    hkdfSalt,
    encryptedContent,
  });
  return signCommentPayload(signableBody, senderMlDsaPrivateKey);
}

/**
 * Decrypt a comment using the parent message DEK.
 *
 * Signature change vs v1: the recipient's ECDH `CryptoKey` is replaced by the
 * recipient's ML-KEM-768 secret key.
 */
export async function decryptComment(
  payloadJson: string,
  messageId: string,
  access: ParentMessageAccess,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  getManifestEntry: KeyManifestLookup,
): Promise<string> {
  const payload = parseBaseJsonObjectOrThrow(
    payloadJson,
  ) as unknown as CommentPayload;

  if (payload.messageId !== messageId) {
    throw new Error('Comment messageId does not match the parent message.');
  }

  verifyCommentSignature(payload);

  const rawDek = await decryptParentMessageDekFromAccess(
    access,
    recipientKeyId,
    mlKemPrivateKey,
    getManifestEntry,
  );
  const commentKey = await deriveCommentKeyFromDek(
    rawDek,
    parseCommentHkdfSalt(payload.salt),
  );

  return aesGcmDecryptManifestBody(
    commentKey,
    parseEncryptedContentWire(payload.encryptedContent),
  );
}

/**
 * Comment author address: SHA-256 thumbprint of the ML-DSA-65 public key
 * carried in the payload (v10 identity addressing). Synchronous.
 */
export function getCommentAuthorKeyIdFromPayload(
  payload: string,
): string | null {
  try {
    const parsed = parseBaseJsonObjectOrThrow(
      payload,
    ) as unknown as CommentPayload;
    return mlDsaPublicKeyKeyId(
      mlDsaPublicKeyFromBase64(parsed.senderMlDsaPublicKey),
    );
  } catch {
    return null;
  }
}
