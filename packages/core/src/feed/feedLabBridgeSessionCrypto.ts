import { bytesToBase64, base64ToBytes } from '../utils/bytes.ts';
import {
  generateMlKem768KeyPair,
  kemDecapsulate,
  kemEncapsulate,
  type MlKemKeyPair,
  type MlKemPrivateKey,
  type MlKemPublicKey,
} from '../crypto/pq/pqMlKem.ts';
import { deriveKekFromSharedSecret } from '../crypto/manifestEncrypt.ts';
import { assertBrowserSubtleCrypto } from '../crypto/webCryptoContext.ts';

const FEED_BRIDGE_SESSION_HKDF_INFO_VERSION = 'feed-bridge-v1';

/**
 * ADR 0027 context binding for the bridge session KEK: purpose label +
 * derivation-scheme version + the session id, so the derivation is a pure
 * function of the wire material and never crosses session contexts.
 */
function feedBridgeSessionKekHkdfInfo(
  sessionKeyId: string,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    `feed-bridge-session|${FEED_BRIDGE_SESSION_HKDF_INFO_VERSION}|session=${sessionKeyId}`,
  );
}

export type FeedBridgeSessionEnvelope = {
  /** ML-KEM-768 encapsulation ciphertext (standard Base64). */
  kemCiphertext: string;
  /** Random per-envelope HKDF salt (standard Base64). */
  salt: string;
  iv: string;
  ciphertext: string;
};

export type FeedBridgeEncryptedStorageRecord = {
  sessionKeyId: string;
  envelope?: FeedBridgeSessionEnvelope;
  error?: string;
};

export function generateFeedBridgeSessionKeyPair(): MlKemKeyPair & {
  sessionKeyId: string;
} {
  const keyPair = generateMlKem768KeyPair();
  const sessionKeyId =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { sessionKeyId, ...keyPair };
}

export async function encryptFeedBridgeSessionPayload(
  sessionKeyId: string,
  mlKemPublicKey: MlKemPublicKey,
  payload: unknown,
): Promise<FeedBridgeSessionEnvelope> {
  assertBrowserSubtleCrypto();
  const { kemCiphertext, kemSharedSecret } = kemEncapsulate(mlKemPublicKey);
  const { kek, hkdfSalt } = await deriveKekFromSharedSecret(kemSharedSecret, {
    info: feedBridgeSessionKekHkdfInfo(sessionKeyId),
    keyUsages: ['encrypt'],
  });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    kek,
    plaintext,
  );
  return {
    kemCiphertext: bytesToBase64(kemCiphertext),
    salt: bytesToBase64(hkdfSalt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptFeedBridgeSessionPayload<T>(
  sessionKeyId: string,
  mlKemPrivateKey: MlKemPrivateKey,
  envelope: FeedBridgeSessionEnvelope,
): Promise<T> {
  assertBrowserSubtleCrypto();
  const sharedSecret = kemDecapsulate(
    base64ToBytes(envelope.kemCiphertext),
    mlKemPrivateKey,
  );
  const { kek } = await deriveKekFromSharedSecret(sharedSecret, {
    salt: new Uint8Array(base64ToBytes(envelope.salt)),
    info: feedBridgeSessionKekHkdfInfo(sessionKeyId),
    keyUsages: ['decrypt'],
  });
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.slice().buffer },
    kek,
    ciphertext.slice().buffer,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}
