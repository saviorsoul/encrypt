import {
  privateKeyEnvelopeKeys,
  type PrivateKeyEnvelope,
} from './pq/pqKeyEnvelope.ts';
import {
  mlDsa65PublicKeyFromPrivateKey,
  type MlDsaPrivateKey,
  type MlDsaPublicKey,
} from './pq/pqMlDsa.ts';
import {
  mlKem768PublicKeyFromPrivateKey,
  type MlKemPrivateKey,
  type MlKemPublicKey,
} from './pq/pqMlKem.ts';
import { mlDsaPublicKeyKeyId } from './pq/pqIdentity.ts';

/**
 * v10 private key material derived from an ADR 0025 envelope.
 *
 * Signature change vs v9: the material was an imported P-256 JWK with
 * non-extractable `CryptoKey`s; it is now raw ML-DSA-65 + ML-KEM-768 secret
 * key bytes plus the derived public keys (ADR 0024 D5 — no CryptoKey path for
 * PQ ops). Proposal: rename to `PrivateKeyEnvelopeMaterial` — `Uploaded...`
 * described the old file-upload flow.
 */
export type UploadedPrivateKeyMaterial = {
  /** ML-DSA-65 public key thumbprint (base64url) — the user's v10 address. */
  keyId: string;
  /** ML-DSA-65 public key (raw bytes) — identity + signature verification. */
  senderPublicKey: MlDsaPublicKey;
  /** ML-KEM-768 public key (raw bytes) — self-shard + directory publication. */
  senderMlKemPublicKey: MlKemPublicKey;
  /** ML-DSA-65 secret key (raw bytes) — v10 message signing. */
  mlDsaSignPrivateKey: MlDsaPrivateKey;
  /** ML-KEM-768 secret key (raw bytes) — shard decapsulation. */
  mlKemPrivateKey: MlKemPrivateKey;
};

export class PrivateKeyMismatchError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export function isPrivateKeyMismatchError(
  error: unknown,
): error is PrivateKeyMismatchError {
  return error instanceof PrivateKeyMismatchError;
}

/**
 * Derive the v10 material from a parsed private key envelope (ADR 0025).
 *
 * Signature change vs v9: a P-256 `JsonWebKey` is replaced by the envelope;
 * `keyId` is now the SHA-256 thumbprint of the recovered ML-DSA-65 public key
 * (synchronous — no `crypto.subtle` needed).
 */
export function importUploadedPrivateKeyMaterial(
  envelope: PrivateKeyEnvelope,
): UploadedPrivateKeyMaterial {
  const { mlDsaPrivateKey, mlKemPrivateKey } =
    privateKeyEnvelopeKeys(envelope);

  const senderPublicKey = mlDsa65PublicKeyFromPrivateKey(mlDsaPrivateKey);
  const senderMlKemPublicKey =
    mlKem768PublicKeyFromPrivateKey(mlKemPrivateKey);
  const keyId = mlDsaPublicKeyKeyId(senderPublicKey);

  return {
    keyId,
    senderPublicKey,
    senderMlKemPublicKey,
    mlDsaSignPrivateKey: mlDsaPrivateKey,
    mlKemPrivateKey,
  };
}

export function assertUploadedPrivateKeyMatchesKeyId(
  material: UploadedPrivateKeyMaterial,
  expectedKeyId: string,
  message = 'Uploaded private key does not match the publicKeyJwk for this side.',
): void {
  if (material.keyId !== expectedKeyId) {
    throw new PrivateKeyMismatchError(message);
  }
}