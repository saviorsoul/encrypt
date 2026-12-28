export * from '@encrypt/core/crypto/manifestShare';

import {
  buildManifestShareWithAccess,
  decryptParentMessageDekFromAccess,
  decryptSharedStoredMessage,
  getSharerKeyIdFromSharePayload,
  isShareDelivery,
} from '@encrypt/core/crypto/manifestShare';
import { resolveParentMessageAccessFromFeed } from '@encrypt/core/feed/access';
import type { ParentMessageAccess } from '@encrypt/core/feed/access';
import type { ManifestSenderIdentity } from '@encrypt/core/types/manifest';
import type { MlDsaPrivateKey } from '@encrypt/core/crypto/pq/pqMlDsa';
import type { MlKemPrivateKey } from '@encrypt/core/crypto/pq/pqMlKem';
import {
  assembleStoredMessagePayloadFromEntry,
  decryptWithManifest,
  getSenderKeyIdFromCorePayload,
} from '@encrypt/core/crypto/manifestDecrypt';
import type { ManifestRecipientKeys } from '@encrypt/core/crypto/manifestEncrypt';
import {
  getMessageKeyManifestEntry,
  hasMessageKeyManifestShard,
} from '@/services/db/storedMessageKeyManifest.ts';
import type { StoredMessage } from '@/services/db/storedMessages.ts';
import type { StoredShare } from '@/services/db/storedShares.ts';
import { getStoredMessageById } from '@/services/db/storedMessages.ts';
import { listShareDeliveriesForMessage } from '@/services/db/storedShares.ts';
import type { StoredFeedDelivery } from '@/services/db/storedMessages.ts';

export type { ParentMessageAccess };

async function listDeliveriesForAccess(
  parentMessageId: string,
): Promise<StoredFeedDelivery[]> {
  const parent = await getStoredMessageById(parentMessageId);
  if (!parent) {
    return [];
  }
  const shares = await listShareDeliveriesForMessage(parentMessageId);
  return [parent, ...shares];
}

/**
 * Build a share v2 core + key manifest for a stored parent message.
 *
 * Signature change vs v1: `sharerKeyId`/`sharerPrivateKey` (ECDH) +
 * `sharerPublicKey` (ECDH) + `sharerSigningPrivateKey` (ES256) collapse into
 * the sharer's v10 identity + ML-KEM/ML-DSA secret key bytes (ADR 0024).
 */
export async function buildManifestShare(
  parentMessageId: string,
  sharer: ManifestSenderIdentity,
  sharerMlKemPrivateKey: MlKemPrivateKey,
  sharerMlDsaPrivateKey: MlDsaPrivateKey,
  newRecipients: ManifestRecipientKeys[],
) {
  const deliveries = await listDeliveriesForAccess(parentMessageId);
  const access = await resolveParentMessageAccessFromFeed(
    parentMessageId,
    sharer.keyId,
    deliveries,
    (messageId, keyId) => getMessageKeyManifestEntry(messageId, keyId),
  );
  if (!access) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }
  return buildManifestShareWithAccess(
    access,
    sharer,
    sharerMlKemPrivateKey,
    sharerMlDsaPrivateKey,
    newRecipients,
    (messageId, keyId) => getMessageKeyManifestEntry(messageId, keyId),
  );
}

/**
 * Decrypt a stored delivery (message or share) with the recipient's
 * ML-KEM-768 secret key.
 *
 * Signature change vs v1: the recipient's ECDH `CryptoKey` → ML-KEM secret key.
 */
export async function decryptStoredDeliveryWithPrivateKey(
  delivery: StoredMessage | StoredShare,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<string> {
  if (!isShareDelivery(delivery)) {
    const access = await resolveParentMessageAccess(
      delivery.id,
      recipientKeyId,
    );
    if (!access) {
      throw new Error(
        'No key manifest entry for the given recipientKeyId (wrong key pair?).',
      );
    }

    if (access.deliveryMessageId === delivery.id) {
      const entry = await getMessageKeyManifestEntry(
        delivery.id,
        recipientKeyId,
      );
      if (!entry) {
        throw new Error(
          'No key manifest entry for the given recipientKeyId (wrong key pair?).',
        );
      }
      const assembledPayload = assembleStoredMessagePayloadFromEntry(
        delivery.payload,
        recipientKeyId,
        entry,
      );
      return decryptWithManifest(
        assembledPayload,
        mlKemPrivateKey,
        recipientKeyId,
      );
    }

    return decryptSharedStoredMessage(
      access.deliveryMessageId,
      access.parentMessageId,
      access.deliveryCorePayloadJson,
      access.parentCorePayloadJson,
      recipientKeyId,
      mlKemPrivateKey,
      (messageId, keyId) => getMessageKeyManifestEntry(messageId, keyId),
    );
  }

  const parent = await getStoredMessageById(delivery.messageId);
  if (!parent) {
    throw new Error(`Parent message not found: ${delivery.messageId}`);
  }

  return decryptSharedStoredMessage(
    delivery.id,
    delivery.messageId,
    delivery.payload,
    parent.payload,
    recipientKeyId,
    mlKemPrivateKey,
    (messageId, keyId) => getMessageKeyManifestEntry(messageId, keyId),
  );
}

export async function resolveParentMessageAccess(
  parentMessageId: string,
  recipientKeyId: string,
): Promise<ParentMessageAccess | null> {
  const deliveries = await listDeliveriesForAccess(parentMessageId);
  return await resolveParentMessageAccessFromFeed(
    parentMessageId,
    recipientKeyId,
    deliveries,
    (messageId, keyId) => getMessageKeyManifestEntry(messageId, keyId),
  );
}

export async function getSharerKeyIdForRecipientParentAccess(
  parentMessageId: string,
  recipientKeyId: string,
): Promise<string | null> {
  const access = await resolveParentMessageAccess(
    parentMessageId,
    recipientKeyId,
  );
  if (!access || access.deliveryMessageId === parentMessageId) {
    return null;
  }

  return getSharerKeyIdFromSharePayload(access.deliveryCorePayloadJson);
}

export async function recipientHasAccessToParentMessage(
  parentMessageId: string,
  recipientKeyId: string,
): Promise<boolean> {
  return (
    (await resolveParentMessageAccess(parentMessageId, recipientKeyId)) !== null
  );
}

export async function canCommentOnParentMessage(
  parentMessageId: string,
  recipientKeyId: string,
): Promise<boolean> {
  const parent = await getStoredMessageById(parentMessageId);
  if (!parent) {
    return false;
  }

  const senderKeyId = await getSenderKeyIdFromCorePayload(parent.payload);
  if (senderKeyId === recipientKeyId) {
    return true;
  }

  return recipientHasAccessToParentMessage(parentMessageId, recipientKeyId);
}

export async function decryptParentMessageDekForRecipient(
  parentMessageId: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<ArrayBuffer> {
  const access = await resolveParentMessageAccess(
    parentMessageId,
    recipientKeyId,
  );
  if (!access) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }

  return decryptParentMessageDekFromAccess(
    access,
    recipientKeyId,
    mlKemPrivateKey,
    (messageId, keyId) => getMessageKeyManifestEntry(messageId, keyId),
  );
}

export { hasMessageKeyManifestShard };
