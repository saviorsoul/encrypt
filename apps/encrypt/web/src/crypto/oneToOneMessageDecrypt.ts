import { resolveMessageSideFromManifestSender } from '@/crypto/oneToOneManifest.ts';
import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import type { MlKemPrivateKey } from '@encrypt/core/crypto/pq/pqMlKem';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import {
  decryptWithManifest,
  parseManifestPayload,
} from '@/crypto/manifestDecrypt.ts';
import { errorMessage } from '@/utils/errorMessage.ts';
import { logError } from '@/utils/logError.ts';
import type {
  OneToOneThreadItem,
  PartyKeyIds,
  ThreadSide,
} from '@/types/oneToOne.ts';

export type DecryptedOneToOnePayload = {
  text: string;
  side: ThreadSide;
  manifestSenderKeyId: string;
};

export type OneToOneDecryptionResult = {
  text: string | null;
  error: string | null;
};

/**
 * Decrypt one 1:1 manifest with the uploaded private key material.
 *
 * Signature change vs v9: the ECDH `CryptoKey` is replaced by the recipient's
 * ML-KEM-768 secret key bytes, and the sender address is the synchronous
 * ML-DSA-65 thumbprint of `senderMlDsaPublicKey`.
 */
async function decryptOneToOnePayloadWithPrivateKey(
  encryptedPayload: string,
  partyKeyIds: PartyKeyIds,
  mlKemPrivateKey: MlKemPrivateKey,
  uploadedKeyId: string,
): Promise<DecryptedOneToOnePayload> {
  const { senderKeyId, recipientKeyId } = partyKeyIds;
  const manifest = parseManifestPayload(encryptedPayload);

  if (!manifest.keyManifest[uploadedKeyId]) {
    throw new Error(
      'Uploaded private key is not listed in this payload keyManifest.',
    );
  }

  if (uploadedKeyId !== senderKeyId && uploadedKeyId !== recipientKeyId) {
    throw new Error(
      'Uploaded private key does not match the sender or recipient of this conversation.',
    );
  }

  const side = resolveMessageSideFromManifestSender(
    manifest,
    senderKeyId,
    recipientKeyId,
  );
  const text = await decryptWithManifest(
    encryptedPayload,
    mlKemPrivateKey,
    uploadedKeyId,
  );
  const manifestSenderKeyId = mlDsaPublicKeyKeyId(
    mlDsaPublicKeyFromBase64(manifest.senderMlDsaPublicKey),
  );

  return { text, side, manifestSenderKeyId };
}

export async function decryptOneToOnePayload(
  encryptedPayload: string,
  partyKeyIds: PartyKeyIds,
): Promise<DecryptedOneToOnePayload> {
  return withUploadedPrivateKey(async (material) => {
    return decryptOneToOnePayloadWithPrivateKey(
      encryptedPayload,
      partyKeyIds,
      material.mlKemPrivateKey,
      material.keyId,
    );
  });
}

export async function decryptOneToOneThreadItemsWithUploadedPrivateKey(
  items: OneToOneThreadItem[],
  partyKeyIds: PartyKeyIds,
): Promise<Record<string, OneToOneDecryptionResult>> {
  return withUploadedPrivateKey(async (material) => {
    const results: Record<string, OneToOneDecryptionResult> = {};

    for (const item of items) {
      try {
        const { text } = await decryptOneToOnePayloadWithPrivateKey(
          item.encryptedPayload,
          partyKeyIds,
          material.mlKemPrivateKey,
          material.keyId,
        );
        results[item.id] = { text, error: null };
      } catch (e) {
        logError('decryptOneToOneThreadItemsWithUploadedPrivateKey', e, {
          messageId: item.id,
        });
        results[item.id] = {
          text: null,
          error: errorMessage(e, 'Decryption failed.'),
        };
      }
    }

    return results;
  });
}

export { isPrivateKeyFileSelectionCancelled };
