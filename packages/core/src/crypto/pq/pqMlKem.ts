import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { base64ToBytes, bytesToBase64 } from '../../utils/bytes.ts';

/**
 * ML-KEM-768 (FIPS 203) provider — the v10 key-agreement backend (ADR 0024).
 *
 * Pure-noble: every operation is the plain noble implementation, so keys are
 * raw bytes on every runtime (no non-extractable `CryptoKey` path — ADR 0024
 * decision D5). Symmetric crypto (AES-GCM / HKDF) stays on WebCrypto; this
 * module is PQ-only. Protocol code must go through these functions rather than
 * calling noble directly, so the backend stays swappable (parameter agility).
 */

/** ML-KEM-768 public key (raw bytes; 1184 B). Published via the directory binding credential. */
export type MlKemPublicKey = Uint8Array;
/** ML-KEM-768 secret key (raw bytes; 2400 B). Held in the private key envelope (ADR 0025). */
export type MlKemPrivateKey = Uint8Array;
/** ML-KEM-768 encapsulation ciphertext (1088 B) — the per-shard key-agreement material in v10. */
export type MlKemCiphertext = Uint8Array;
/** ML-KEM-768 shared secret (32 B) — the sole HKDF input for the per-recipient KEK (v10). */
export type MlKemSharedSecret = Uint8Array;

export const ML_KEM_768_PUBLIC_KEY_BYTES = 1184;
export const ML_KEM_768_PRIVATE_KEY_BYTES = 2400;
export const ML_KEM_768_CIPHERTEXT_BYTES = 1088;
export const ML_KEM_768_SHARED_SECRET_BYTES = 32;

export type MlKemKeyPair = {
  mlKemPublicKey: MlKemPublicKey;
  mlKemPrivateKey: MlKemPrivateKey;
};

export type MlKemEncapsulation = {
  kemCiphertext: MlKemCiphertext;
  kemSharedSecret: MlKemSharedSecret;
};

/** Generate a fresh ML-KEM-768 key pair (randomized keygen). */
export function generateMlKem768KeyPair(): MlKemKeyPair {
  const { secretKey, publicKey } = ml_kem768.keygen();
  return {
    mlKemPublicKey: publicKey,
    mlKemPrivateKey: secretKey,
  };
}

/**
 * ML-KEM-768.Encaps(recipientPublicKey) → (ciphertext, shared secret).
 *
 * Randomized per call, so every message gets fresh key-agreement material —
 * the v10 replacement for the v9 ephemeral ECDH pair (ADR 0003 → 0024). The
 * sender holds no private key that pairs with the recipient's public key, so
 * recipient-only shard binding is inherent.
 */
export function kemEncapsulate(
  mlKemPublicKey: MlKemPublicKey,
): MlKemEncapsulation {
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(mlKemPublicKey);
  return {
    kemCiphertext: cipherText,
    kemSharedSecret: sharedSecret,
  };
}

/**
 * ML-KEM-768.Decaps(ciphertext, recipientSecretKey) → shared secret.
 *
 * Fail-closed correctness is implicit: the derived KEK must unwrap the DEK, so
 * a wrong key fails the downstream AES-GCM tag check instead of yielding a bad
 * secret (migration plan §6.2).
 */
export function kemDecapsulate(
  kemCiphertext: MlKemCiphertext,
  mlKemPrivateKey: MlKemPrivateKey,
): MlKemSharedSecret {
  return ml_kem768.decapsulate(kemCiphertext, mlKemPrivateKey);
}

/** Recover the ML-KEM-768 public key from a secret key (directory publication). */
export function mlKem768PublicKeyFromPrivateKey(
  mlKemPrivateKey: MlKemPrivateKey,
): MlKemPublicKey {
  return ml_kem768.getPublicKey(mlKemPrivateKey);
}

function assertMlKemPublicKeyBytes(bytes: Uint8Array): void {
  if (bytes.length !== ML_KEM_768_PUBLIC_KEY_BYTES) {
    throw new Error(
      `ML-KEM-768 public key must be ${ML_KEM_768_PUBLIC_KEY_BYTES} bytes, got ${bytes.length}.`,
    );
  }
}

/** Wire encoding: standard Base64 (same alphabet as the other manifest fields). */
export function mlKemPublicKeyToBase64(publicKey: MlKemPublicKey): string {
  assertMlKemPublicKeyBytes(publicKey);
  return bytesToBase64(publicKey);
}

export function mlKemPublicKeyFromBase64(value: string): MlKemPublicKey {
  const bytes = base64ToBytes(value);
  assertMlKemPublicKeyBytes(bytes);
  return bytes;
}
