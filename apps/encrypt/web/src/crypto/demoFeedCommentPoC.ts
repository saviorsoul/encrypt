import { encryptWithManifest } from '@/crypto/manifestEncrypt.ts';
import type { ManifestRecipientKeys } from '@/crypto/manifestEncrypt.ts';
import { generateMlDsa65KeyPair } from '@encrypt/core/crypto/pq/pqMlDsa';
import { generateMlKem768KeyPair } from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import type { MlDsaPrivateKey } from '@encrypt/core/crypto/pq/pqMlDsa';
import type { ManifestSenderIdentity } from '@/types/manifest.ts';

export const DEMO_PARENT_MESSAGE_ID = 'poc-feed-message-001';

export const DEMO_PARENT_FEED_PLAINTEXT =
  'This feed post was encrypted earlier. You are adding a comment under the same message DEK.';

export type DemoParentFeedMessage = {
  messageId: string;
  parentPayload: string;
  parentPlaintext: string;
  /** Current user — recipient on the parent post and comment author. */
  recipientKeyId: string;
};

const sessionByRecipientKeyId = new Map<
  string,
  Promise<DemoParentFeedMessage>
>();

/**
 * Ephemeral feed post sender (demo only; not the comment author).
 *
 * Signature change vs v9: the ECDH agreement key pair + ES256 signing key are
 * replaced by a fresh ML-KEM-768 + ML-DSA-65 key pair (ADR 0024). The author
 * identity carries the ML-DSA-65 public key thumbprint as `keyId`.
 */
function createDemoFeedAuthor(): ManifestSenderIdentity & {
  mlDsaPrivateKey: MlDsaPrivateKey;
} {
  const mlDsaKeyPair = generateMlDsa65KeyPair();
  const mlKemKeyPair = generateMlKem768KeyPair();
  return {
    keyId: mlDsaPublicKeyKeyId(mlDsaKeyPair.mlDsaPublicKey),
    mlDsaPublicKey: mlDsaKeyPair.mlDsaPublicKey,
    mlKemPublicKey: mlKemKeyPair.mlKemPublicKey,
    mlDsaPrivateKey: mlDsaKeyPair.mlDsaPrivateKey,
  };
}

async function createDemoParentFeedMessage(
  recipient: ManifestRecipientKeys,
): Promise<DemoParentFeedMessage> {
  const author = createDemoFeedAuthor();
  const parentPayload = await encryptWithManifest(
    DEMO_PARENT_FEED_PLAINTEXT,
    [recipient],
    author,
    author.mlDsaPrivateKey,
  );

  return {
    messageId: DEMO_PARENT_MESSAGE_ID,
    parentPayload,
    parentPlaintext: DEMO_PARENT_FEED_PLAINTEXT,
    recipientKeyId: recipient.keyId,
  };
}

/**
 * Session-scoped demo feed post addressed to the current user.
 *
 * Signature change vs v9: the recipient is described by their v10 public keys
 * (`ManifestRecipientKeys` — ML-KEM-768 public key + keyId) instead of an
 * ECDH `CryptoKey`.
 */
export function loadDemoParentFeedMessage(
  recipient: ManifestRecipientKeys,
): Promise<DemoParentFeedMessage> {
  const recipientKeyId = recipient.keyId;

  let cached = sessionByRecipientKeyId.get(recipientKeyId);
  if (!cached) {
    cached = createDemoParentFeedMessage(recipient).catch((error) => {
      sessionByRecipientKeyId.delete(recipientKeyId);
      throw error;
    });
    sessionByRecipientKeyId.set(recipientKeyId, cached);
  }

  return cached;
}
