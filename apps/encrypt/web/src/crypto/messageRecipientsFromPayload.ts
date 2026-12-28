import type { ManifestRecipientKeys } from '@/crypto/manifestEncrypt.ts';
import { parseManifestPayload } from '@/crypto/manifestDecrypt.ts';
import { loadStoredPublicKeyMaterialByKeyId } from '@/services/db/storedPublicKeys.ts';
import {
  getMessageKeyManifestEntry,
  listKeyIdsForMessage,
} from '@/services/db/storedMessageKeyManifest.ts';
import { base64ToBytes } from '@/utils/bytes.ts';

/**
 * Resolves a recipient's v10 key material for manifest decryption.
 *
 * Proposal: rename to "resolveRecipientKemKeys" once the v9 fallback is gone.
 *
 * v10 (ADR 0024): key-manifest entries carry only `keyId` + `kemCiphertext` —
 * the recipient's ML-KEM-768 public key is resolved out-of-band from the
 * locally stored user directory (decision D2), not from the manifest.
 */
async function resolveRecipientKeys(
  keyId: string,
): Promise<ManifestRecipientKeys> {
  const stored = await loadStoredPublicKeyMaterialByKeyId(keyId);
  if (!stored) {
    throw new Error(
      `Recipient ${keyId} is not in your stored contacts — add their public key material before decrypting.`,
    );
  }
  return {
    keyId,
    mlKemPublicKey: base64ToBytes(stored.mlKemPublicKey),
  };
}

export async function getRecipientsFromMessagePayload(
  payload: string,
): Promise<ManifestRecipientKeys[]> {
  const parsed = parseManifestPayload(payload);
  const entries = Object.values(parsed.keyManifest);

  if (entries.length === 0) {
    throw new Error('Message has no recipients in key manifest.');
  }

  return Promise.all(
    entries.map(async (entry) => resolveRecipientKeys(entry.keyId)),
  );
}

export async function getRecipientsFromStoredMessage(
  messageId: string,
): Promise<ManifestRecipientKeys[]> {
  const keyIds = await listKeyIdsForMessage(messageId);

  if (keyIds.length === 0) {
    throw new Error('Message has no recipients in key manifest.');
  }

  return Promise.all(
    keyIds.map(async (keyId) => {
      const entry = await getMessageKeyManifestEntry(messageId, keyId);
      if (!entry) {
        throw new Error(`Missing key manifest entry for recipient ${keyId}.`);
      }
      return resolveRecipientKeys(entry.keyId);
    }),
  );
}
