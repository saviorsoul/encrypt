import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { base64ToBytes, bytesToBase64 } from '../../utils/bytes.ts';

/**
 * ML-DSA-65 (FIPS 204) provider — the v10 signing + identity backend (ADR 0024).
 *
 * Pure-noble: raw key bytes on every runtime (ADR 0024 D5). ML-DSA is hedged by
 * default per FIPS 204 — fresh randomness is mixed into every signature — which
 * closes the platform-ECDSA nonce-reuse / fault-attack surface that ES256 left
 * open (migration plan §6.7). Protocol code must go through these functions
 * rather than calling noble directly.
 */

/** ML-DSA-65 public key (raw bytes; 1952 B). The v10 identity key — `keyId` is its thumbprint. */
export type MlDsaPublicKey = Uint8Array;
/** ML-DSA-65 secret key (raw bytes; 4032 B). Held in the private key envelope (ADR 0025). */
export type MlDsaPrivateKey = Uint8Array;
/** ML-DSA-65 signature (variable length, ≤ 3309 B). */
export type MlDsaSignature = Uint8Array;

export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA_65_PRIVATE_KEY_BYTES = 4032;
export const ML_DSA_65_SIGNATURE_MAX_BYTES = 3309;

export type MlDsaKeyPair = {
  mlDsaPublicKey: MlDsaPublicKey;
  mlDsaPrivateKey: MlDsaPrivateKey;
};

/** Generate a fresh ML-DSA-65 key pair (randomized keygen). */
export function generateMlDsa65KeyPair(): MlDsaKeyPair {
  const { secretKey, publicKey } = ml_dsa65.keygen();
  return {
    mlDsaPublicKey: publicKey,
    mlDsaPrivateKey: secretKey,
  };
}

/**
 * ML-DSA-65.Sign(secretKey, message) — hedged by default per FIPS 204.
 * Note the noble argument order is `(message, secretKey)`; this wrapper keeps
 * the protocol-side order (key first).
 */
export function mlDsa65Sign(
  mlDsaPrivateKey: MlDsaPrivateKey,
  message: Uint8Array,
): MlDsaSignature {
  return ml_dsa65.sign(message, mlDsaPrivateKey);
}

/**
 * ML-DSA-65.Verify(publicKey, message, signature).
 * Malformed signature encodings throw inside noble; callers that need a
 * boolean should treat throws as invalid (see `verifyCanonicalSignatureWithMlDsa`).
 */
export function mlDsa65Verify(
  mlDsaPublicKey: MlDsaPublicKey,
  message: Uint8Array,
  signature: MlDsaSignature,
): boolean {
  return ml_dsa65.verify(signature, message, mlDsaPublicKey);
}

/** Recover the ML-DSA-65 public key from a secret key (identity publication). */
export function mlDsa65PublicKeyFromPrivateKey(
  mlDsaPrivateKey: MlDsaPrivateKey,
): MlDsaPublicKey {
  return ml_dsa65.getPublicKey(mlDsaPrivateKey);
}

function assertMlDsaPublicKeyBytes(bytes: Uint8Array): void {
  if (bytes.length !== ML_DSA_65_PUBLIC_KEY_BYTES) {
    throw new Error(
      `ML-DSA-65 public key must be ${ML_DSA_65_PUBLIC_KEY_BYTES} bytes, got ${bytes.length}.`,
    );
  }
}

/** Wire encoding: standard Base64 (same alphabet as the other manifest fields). */
export function mlDsaPublicKeyToBase64(publicKey: MlDsaPublicKey): string {
  assertMlDsaPublicKeyBytes(publicKey);
  return bytesToBase64(publicKey);
}

export function mlDsaPublicKeyFromBase64(value: string): MlDsaPublicKey {
  const bytes = base64ToBytes(value);
  assertMlDsaPublicKeyBytes(bytes);
  return bytes;
}
