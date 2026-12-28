export * from '@encrypt/core/crypto/manifestDecrypt';

import {
  decryptMessageDekFromCore,
  assembleStoredMessagePayloadFromEntry,
} from '@encrypt/core/crypto/manifestDecrypt';
import type { MlKemPrivateKey } from '@encrypt/core/crypto/pq/pqMlKem';
import { getMessageKeyManifestEntry } from '@/services/db/storedMessageKeyManifest.ts';

/**
 * Recover the DEK for a stored message using the recipient's ML-KEM-768
 * secret key.
 *
 * Signature change vs v9: the recipient's ECDH `CryptoKey` → ML-KEM secret key.
 */
export async function decryptStoredMessageDek(
  messageId: string,
  messageCorePayload: string,
  recipientKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
): Promise<ArrayBuffer> {
  const entry = await getMessageKeyManifestEntry(messageId, recipientKeyId);
  if (!entry) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }
  return decryptMessageDekFromCore(messageCorePayload, entry, mlKemPrivateKey);
}

export async function assembleStoredMessagePayload(
  messageId: string,
  corePayloadJson: string,
  recipientKeyId: string,
): Promise<string> {
  const entry = await getMessageKeyManifestEntry(messageId, recipientKeyId);
  if (!entry) {
    throw new Error(
      'No key manifest entry for the given recipientKeyId (wrong key pair?).',
    );
  }
  return assembleStoredMessagePayloadFromEntry(
    corePayloadJson,
    recipientKeyId,
    entry,
  );
}
