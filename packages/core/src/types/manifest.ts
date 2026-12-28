import type { MANIFEST_WRAP } from '../constants/manifest.ts';

/**
 * Recipient identity + public key-agreement material for v10 manifest KEK
 * derivation (encrypt path).
 *
 * v10 (ADR 0024): the agreement key is the recipient's ML-KEM-768 public key
 * (raw bytes), resolved out-of-band from the directory via the binding
 * credential (decision D2) — not echoed on the wire. Peer private keys never
 * belong here — demo decrypt uses `MockExternalRecipientMaterial`
 * (`mockExternalRecipient.ts`) instead.
 *
 * Proposal: rename to `ManifestRecipientKemKeys` — the v9 shape carried an
 * ECDH `CryptoKey`; this is now a PQ key-agreement key. Name kept for call-site
 * continuity during the migration.
 */
export interface ManifestRecipientKeys {
  /**
   * Map key in `keyManifest`: the recipient's v10 address — SHA-256 thumbprint
   * (base64url) of their ML-DSA-65 public key (`mlDsaPublicKeyKeyId` in
   * `pq/pqIdentity.ts`), not the v9 P-256 RFC 7638 thumbprint.
   */
  keyId: string;
  /** ML-KEM-768 public key (raw bytes) for per-recipient encapsulation. */
  mlKemPublicKey: Uint8Array;
}

/**
 * v10 sender identity carried into encryption: the ML-DSA-65 signing key
 * (core + signature) and the ML-KEM-768 agreement key (self-encryption shard
 * + directory publication).
 */
export type ManifestSenderIdentity = {
  /** ML-DSA-65 public key thumbprint (base64url) — the sender's address. */
  keyId: string;
  /** ML-DSA-65 public key (raw bytes) — carried in the manifest core. */
  mlDsaPublicKey: Uint8Array;
  /** ML-KEM-768 public key (raw bytes) — self-shard encapsulation. */
  mlKemPublicKey: Uint8Array;
};

/**
 * Per-recipient encrypted DEK in the key manifest; `keyId` matches the map key
 * in `keyManifest`.
 */
export interface KeyManifestRecipientPayload {
  keyId: string;
  /**
   * v10: ML-KEM-768 encapsulation ciphertext (standard Base64, 1088 B) — the
   * sole key-agreement material for this shard (migration plan §6.2). The
   * recipient decapsulates it with their local ML-KEM private key, selected by
   * `keyId`. Replaces the v9 inline `publicKey` ECDH JWK + the core's
   * `ephemeralPublicKey`.
   */
  kemCiphertext: string;
  iv: string;
  salt: string;
  encryptedDek: string;
}

export type KeyManifestMap = Record<string, KeyManifestRecipientPayload>;

/** AES-GCM ciphertext fields on the wire (iv + ciphertext). */
export type ManifestEncryptedContentSignableBody = {
  iv: string;
  ciphertext: string;
};

/** Fields covered by the top-level {@link ManifestPayload.senderSignature}. */
export type ManifestSignableBody = {
  version: number;
  wrap: typeof MANIFEST_WRAP;
  /**
   * v10: the sender's ML-DSA-65 public key (standard Base64) — identity and
   * signature verification key (replaces the v9 `senderPublicJwk` ECDH JWK +
   * `ephemeralPublicKey` pair).
   *
   * Proposal: `senderMlDsaPublicKey` is kept as-is; a future rename could be
   * `senderSigningPublicKey` if a second signing algorithm is ever introduced.
   */
  senderMlDsaPublicKey: string;
  encryptedContent: ManifestEncryptedContentSignableBody;
};

/** Signable body plus per-recipient key manifest, assembled before signing. */
export type ManifestAssembly = ManifestSignableBody & {
  keyManifest: KeyManifestMap;
};

export interface ManifestPayload extends ManifestAssembly {
  /** ML-DSA-65 (FIPS 204) over {@link ManifestSignableBody}, standard Base64. */
  senderSignature: string;
}

/** Manifest stored in IndexedDB without per-recipient keyManifest shards. */
export type ManifestCorePayload = ManifestSignableBody & {
  senderSignature: string;
};
