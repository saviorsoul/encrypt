import type {
  KeyManifestMap,
  ManifestPayload,
  ManifestSenderIdentity,
} from '../types/manifest.ts';
import type {
  ManifestShareSignableBody,
  ManifestShareWirePayload,
} from '../types/manifestShare.ts';
import {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '../constants/manifestShare.ts';
import {
  derivePerRecipientKek,
  encryptManifestWithPerRecipientKek,
  recipientsIncludingSender,
  type ManifestRecipientKeys,
} from './manifestEncrypt.ts';
import {
  aesGcmDecryptManifestBody,
  decryptDekFromManifestEntry,
  importManifestDek,
  parseEncryptedContentFromPayload,
} from './manifestDecrypt.ts';
import {
  signCanonicalBodyWithMlDsa,
  verifyCanonicalSignatureWithMlDsa,
  verifyManifestSignature,
} from './manifestSign.ts';
import {
  mlDsaPublicKeyFromBase64,
  mlDsaPublicKeyToBase64,
  type MlDsaPrivateKey,
} from './pq/pqMlDsa.ts';
import { mlDsaPublicKeyKeyId } from './pq/pqIdentity.ts';
import type { MlKemPrivateKey } from './pq/pqMlKem.ts';
import { parseManifestCorePayload } from './manifestStorage.ts';
import { parseBaseJsonObjectOrThrow } from '../utils/validateBaseJsonText.ts';
import type { ParentMessageAccess, KeyManifestLookup } from '../feed/access.ts';
import { getManifestEntryOrThrow } from '../feed/access.ts';
import type { StoredFeedDelivery, StoredMessage } from '../feed/types.ts';

export type { ParentMessageAccess, KeyManifestLookup } from '../feed/access.ts';

export function isShareDelivery(
  delivery: StoredFeedDelivery,
): delivery is StoredFeedDelivery & { messageId: string } {
  return 'messageId' in delivery;
}

export function getCommentThreadMessageId(
  delivery: StoredFeedDelivery,
): string {
  return isShareDelivery(delivery) ? delivery.messageId : delivery.id;
}

export function parseManifestShareCorePayload(
  payloadJson: string,
): ManifestShareWirePayload {
  const payload = parseBaseJsonObjectOrThrow(
    payloadJson,
  ) as unknown as ManifestShareWirePayload;
  const validationError = validateManifestShareWirePayload(payload);
  if (validationError) {
    throw new Error(validationError);
  }
  return payload;
}

export function validateManifestShareWirePayload(
  payload: ManifestShareWirePayload,
): string | null {
  if (
    payload.version !== MANIFEST_SHARE_VERSION ||
    payload.wrap !== MANIFEST_SHARE_WRAP
  ) {
    return `Only supported version is ${MANIFEST_SHARE_VERSION}, wrap: ${MANIFEST_SHARE_WRAP}.`;
  }

  if (!payload.sharerMlDsaPublicKey) {
    return 'Missing sharerMlDsaPublicKey in share payload.';
  }

  if (!payload.sharerSignature) {
    return 'Missing sharerSignature in share payload.';
  }

  if (!payload.parentMessageId) {
    return 'Missing parentMessageId in share payload.';
  }

  return null;
}

/**
 * Share v2 signable body, in canonical signing order:
 * `{ version, wrap, parentMessageId, sharerMlDsaPublicKey }`. The v1
 * `sharerPublicJwk` (P-256 ECDH JWK) and `ephemeralPublicKey` fields are gone
 * (ADR 0024) — the sharer's re-wrap shards carry fresh ML-KEM encapsulations.
 */
export function manifestShareSignableBodyForSigning(
  body: ManifestShareSignableBody,
): Record<string, unknown> {
  return {
    version: body.version,
    wrap: body.wrap,
    parentMessageId: body.parentMessageId,
    sharerMlDsaPublicKey: body.sharerMlDsaPublicKey,
  };
}

/**
 * Sign a share body with the sharer's ML-DSA-65 secret key.
 *
 * Signature change vs v1: ES256 `CryptoKey` → ML-DSA raw bytes; synchronous
 * (noble). Proposal: `signManifestShareBodyMlDsa` describes it better.
 */
export function signManifestShareBody(
  sharerMlDsaPrivateKey: MlDsaPrivateKey,
  body: ManifestShareSignableBody,
): string {
  return signCanonicalBodyWithMlDsa(
    sharerMlDsaPrivateKey,
    manifestShareSignableBodyForSigning(body),
  );
}

/** Verify a share core signature (ML-DSA-65, fail-closed). */
export function verifyManifestShareSignature(
  payload: ManifestShareWirePayload,
): void {
  const { sharerSignature, ...signableBody } = payload;
  verifyCanonicalSignatureWithMlDsa(
    mlDsaPublicKeyFromBase64(payload.sharerMlDsaPublicKey),
    sharerSignature,
    manifestShareSignableBodyForSigning(signableBody),
    'Share signature verification failed (payload may have been tampered with).',
  );
}

/**
 * Sharer address: SHA-256 thumbprint of the ML-DSA-65 public key carried in
 * the share core (v10 identity addressing). Synchronous.
 */
export function getSharerKeyIdFromSharePayload(payload: string): string | null {
  try {
    const parsed = parseManifestShareCorePayload(payload);
    return mlDsaPublicKeyKeyId(
      mlDsaPublicKeyFromBase64(parsed.sharerMlDsaPublicKey),
    );
  } catch {
    return null;
  }
}

/**
 * Recover the parent message DEK for a delivery (parent shard or share shard).
 *
 * Signature change vs v1: the recipient's ECDH `CryptoKey` is replaced by the
 * ML-KEM-768 secret key; v10 cores/shares carry no `ephemeralPublicKey` —
 * each shard's `kemCiphertext` supplies the key-agreement material.
 */
export async function decryptParentMessageDekFromDelivery(
  parentMessageId: string,
  parentCorePayloadJson: string,
  deliveryMessageId: string,
  deliveryCorePayloadJson: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  getManifestEntry: KeyManifestLookup,
): Promise<ArrayBuffer> {
  if (deliveryMessageId === parentMessageId) {
    const entry = await getManifestEntryOrThrow(
      getManifestEntry,
      parentMessageId,
      recipientKeyId,
    );
    const parentCore = parseManifestCorePayload(parentCorePayloadJson);
    const { rawDek } = await decryptDekFromManifestEntry(
      entry,
      mlKemPrivateKey,
      // ADR 0027 context binding: parent shards are bound to the message
      // sender's keyId (recomputed from the signed core).
      mlDsaPublicKeyKeyId(
        mlDsaPublicKeyFromBase64(parentCore.senderMlDsaPublicKey),
      ),
    );
    return rawDek;
  }

  const shareCore = parseManifestShareCorePayload(deliveryCorePayloadJson);
  if (shareCore.parentMessageId !== parentMessageId) {
    throw new Error('Share delivery does not match the parent message.');
  }

  const entry = await getManifestEntryOrThrow(
    getManifestEntry,
    deliveryMessageId,
    recipientKeyId,
  );

  const { rawDek } = await decryptDekFromManifestEntry(
    entry,
    mlKemPrivateKey,
    // ADR 0027 context binding: share shards are bound to the *sharer's*
    // keyId (recomputed from the signed share core).
    mlDsaPublicKeyKeyId(
      mlDsaPublicKeyFromBase64(shareCore.sharerMlDsaPublicKey),
    ),
  );
  return rawDek;
}

export async function decryptParentMessageDekFromAccess(
  access: ParentMessageAccess,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  getManifestEntry: KeyManifestLookup,
): Promise<ArrayBuffer> {
  return decryptParentMessageDekFromDelivery(
    access.parentMessageId,
    access.parentCorePayloadJson,
    access.deliveryMessageId,
    access.deliveryCorePayloadJson,
    recipientKeyId,
    mlKemPrivateKey,
    getManifestEntry,
  );
}

export type BuildManifestShareResult = {
  shareCoreJson: string;
  keyManifest: KeyManifestMap;
};

/**
 * Build a share v2 core + per-recipient key manifest from an existing
 * parent-message access.
 *
 * Flow (ADR 0024 / plan §6.3): verify the parent core signature → unwrap the
 * parent DEK through the sharer's own shard (ML-KEM decapsulation) →
 * re-encapsulate a fresh ML-KEM ciphertext per new recipient → re-wrap the
 * same DEK → sign the share core with the sharer's ML-DSA-65 key.
 *
 * Signature change vs v1: `sharerKeyId`/`sharerPrivateKey` (ECDH) +
 * `sharerPublicKey` (ECDH) + `sharerSigningPrivateKey` (ES256) collapse into
 * the sharer's v10 {@link ManifestSenderIdentity} + ML-KEM/ML-DSA secret key
 * bytes. Proposal: `buildManifestShareWithAccessV2` — name kept for
 * call-site continuity.
 */
export async function buildManifestShareWithAccess(
  access: ParentMessageAccess,
  sharer: ManifestSenderIdentity,
  sharerMlKemPrivateKey: MlKemPrivateKey,
  sharerMlDsaPrivateKey: MlDsaPrivateKey,
  newRecipients: ManifestRecipientKeys[],
  getManifestEntry: KeyManifestLookup,
): Promise<BuildManifestShareResult> {
  if (newRecipients.length === 0) {
    throw new Error('Select at least one recipient to share with.');
  }

  const parentCore = parseManifestCorePayload(access.parentCorePayloadJson);
  verifyManifestSignature(parentCore);

  const rawDek = await decryptParentMessageDekFromAccess(
    access,
    sharer.keyId,
    sharerMlKemPrivateKey,
    getManifestEntry,
  );

  const allRecipients = await recipientsIncludingSender(newRecipients, sharer);

  // ADR 0027 context binding: re-wrap shards bind the sharer's keyId.
  const recipientsWithKek = await derivePerRecipientKek(
    allRecipients,
    sharer.keyId,
  );
  const keyManifest = await encryptManifestWithPerRecipientKek(
    recipientsWithKek,
    { rawDek },
  );

  const signableBody: ManifestShareSignableBody = {
    version: MANIFEST_SHARE_VERSION,
    wrap: MANIFEST_SHARE_WRAP,
    parentMessageId: access.parentMessageId,
    sharerMlDsaPublicKey: mlDsaPublicKeyToBase64(sharer.mlDsaPublicKey),
  };

  const sharerSignature = signManifestShareBody(
    sharerMlDsaPrivateKey,
    signableBody,
  );

  const shareCoreJson = JSON.stringify({
    sharerSignature,
    ...signableBody,
  });

  return { shareCoreJson, keyManifest };
}

/**
 * Decrypt an imported share payload (share core + parent core + inline key
 * manifest) using the recipient's ML-KEM secret key.
 */
export async function decryptShareImportPayload(
  shareCorePayloadJson: string,
  parentCorePayloadJson: string,
  keyManifest: KeyManifestMap,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<string> {
  const shareCore = parseManifestShareCorePayload(shareCorePayloadJson);
  verifyManifestShareSignature(shareCore);

  const parentCore = parseManifestCorePayload(parentCorePayloadJson);
  verifyManifestSignature(parentCore);

  const entry = keyManifest[recipientKeyId];
  if (!entry) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }

  const { rawDek } = await decryptDekFromManifestEntry(
    entry,
    mlKemPrivateKey,
    // ADR 0027 context binding: share shards are bound to the sharer's keyId.
    mlDsaPublicKeyKeyId(
      mlDsaPublicKeyFromBase64(shareCore.sharerMlDsaPublicKey),
    ),
  );
  const dek = await importManifestDek(rawDek);
  const encryptedContent = parseEncryptedContentFromPayload(
    parentCore as ManifestPayload,
  );
  return aesGcmDecryptManifestBody(dek, encryptedContent);
}

/**
 * Decrypt a stored shared message (share delivery referencing a parent
 * message) using the recipient's ML-KEM secret key.
 */
export async function decryptSharedStoredMessage(
  shareId: string,
  parentMessageId: string,
  shareCorePayloadJson: string,
  parentCorePayloadJson: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  getManifestEntry: KeyManifestLookup,
): Promise<string> {
  const shareCore = parseManifestShareCorePayload(shareCorePayloadJson);
  verifyManifestShareSignature(shareCore);

  const parentCore = parseManifestCorePayload(parentCorePayloadJson);
  verifyManifestSignature(parentCore);
  if (shareCore.parentMessageId !== parentMessageId) {
    throw new Error('Share delivery does not match the parent message.');
  }

  const rawDek = await decryptParentMessageDekFromDelivery(
    parentMessageId,
    parentCorePayloadJson,
    shareId,
    shareCorePayloadJson,
    recipientKeyId,
    mlKemPrivateKey,
    getManifestEntry,
  );
  const dek = await importManifestDek(rawDek);
  const encryptedContent = parseEncryptedContentFromPayload(
    parentCore as ManifestPayload,
  );
  return aesGcmDecryptManifestBody(dek, encryptedContent);
}

export function pickCanonicalFeedMessage(
  threadMessages: StoredFeedDelivery[],
): StoredMessage | null {
  return threadMessages.find((message) => !isShareDelivery(message)) ?? null;
}
