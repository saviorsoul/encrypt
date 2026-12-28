import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToBase64Url } from '../../utils/bytes.ts';
import type { MlDsaPublicKey } from './pqMlDsa.ts';

/**
 * v10 identity addressing (ADR 0024 Decision; migration plan §6.1): `keyId` —
 * the stable address in the DB, friendships, invitations, and shards — is the
 * SHA-256 thumbprint (base64url, no padding) of the ML-DSA-65 public key raw
 * bytes. This replaces the v9 P-256 RFC 7638 JWK thumbprint
 * (`ecPublicJwkThumbprintSha256`).
 *
 * The canonical serialization is the raw public-key encoding (the same bytes
 * that go on the wire as `senderMlDsaPublicKey`); RFC 0002 pins this formally.
 *
 * Synchronous: noble's SHA-256 needs no `crypto.subtle`, so keyId derivation
 * works on every runtime identically to the rest of the PQ backend.
 *
 * Proposal: rename existing call sites' helper usage to
 * `mlDsaPublicKeyKeyId` where they currently call `ecPublicJwkThumbprintSha256`
 * for identity purposes — same role (public-key thumbprint → user address),
 * new source key.
 */
export function mlDsaPublicKeyKeyId(mlDsaPublicKey: MlDsaPublicKey): string {
  const digest = sha256(mlDsaPublicKey);
  return bytesToBase64Url(digest);
}

/** SHA-256 digest (32 bytes) as base64url — same shape as the EC thumbprint constants. */
export const ML_DSA_KEY_ID_SHA256_BYTES = 32;

export const ML_DSA_KEY_ID_BASE64URL_LENGTH = Math.ceil(
  (ML_DSA_KEY_ID_SHA256_BYTES * 4) / 3,
);
