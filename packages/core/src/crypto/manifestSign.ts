import { base64ToBytes, bytesToBase64 } from '../utils/bytes.ts';
import {
  mlDsa65Sign,
  mlDsa65Verify,
  mlDsaPublicKeyFromBase64,
  type MlDsaPrivateKey,
  type MlDsaPublicKey,
} from './pq/pqMlDsa.ts';
import type {
  ManifestCorePayload,
  ManifestPayload,
  ManifestAssembly,
  ManifestSignableBody,
} from '../types/manifest.ts';

/** Deterministic UTF-8 bytes for signing — canonical JSON with explicit property order. */
export function serializeForSigning(
  canonical: Record<string, unknown>,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(canonical));
}

/**
 * v10 canonical-body signing — ML-DSA-65 (FIPS 204), hedged by default per
 * FIPS 204 (migration plan §6.7). Returns the signature as standard Base64.
 */
export function signCanonicalBodyWithMlDsa(
  mlDsaPrivateKey: MlDsaPrivateKey,
  signableCanonical: Record<string, unknown>,
): string {
  const signableBytes = serializeForSigning(signableCanonical);
  const signature = mlDsa65Sign(mlDsaPrivateKey, signableBytes);
  return bytesToBase64(signature);
}

/**
 * v10 canonical-signature verification — ML-DSA-65 over the sender's public
 * key raw bytes. Fail-closed: malformed signatures, wrong keys, and tampered
 * bodies all throw {@link failureMessage}.
 */
export function verifyCanonicalSignatureWithMlDsa(
  mlDsaPublicKey: MlDsaPublicKey,
  senderSignature: string,
  signableCanonical: Record<string, unknown>,
  failureMessage = 'Sender signature verification failed (payload may have been tampered with).',
): void {
  if (!senderSignature) {
    throw new Error('Missing senderSignature in payload (invalid manifest).');
  }

  let signatureBytes: Uint8Array;
  try {
    signatureBytes = base64ToBytes(senderSignature);
  } catch {
    throw new Error('Invalid senderSignature encoding (expected Base64).');
  }

  const signableBytes = serializeForSigning(signableCanonical);

  let valid = false;
  try {
    valid = mlDsa65Verify(mlDsaPublicKey, signableBytes, signatureBytes);
  } catch {
    // Malformed signature/public-key encodings are verification failures.
    valid = false;
  }

  if (!valid) {
    throw new Error(failureMessage);
  }
}

/**
 * v10 manifest signable body, in canonical signing order:
 * `{ version, wrap, senderMlDsaPublicKey, encryptedContent }`. The v9
 * `ephemeralPublicKey` field is gone (ML-KEM replaces ephemeral ECDH).
 */
export function manifestSignableBodyForSigning(
  body: ManifestSignableBody,
): Record<string, unknown> {
  return {
    version: body.version,
    wrap: body.wrap,
    senderMlDsaPublicKey: body.senderMlDsaPublicKey,
    encryptedContent: body.encryptedContent,
  };
}

/**
 * Sign a v10 manifest body with the sender's ML-DSA-65 secret key.
 *
 * Proposal: the parameter used to be an ES256 `CryptoKey`; the name is kept
 * for call-site continuity — `signManifestBodyMlDsa` would describe it better.
 */
export function signManifestBody(
  mlDsaPrivateKey: MlDsaPrivateKey,
  body: ManifestSignableBody | ManifestAssembly,
): string {
  return signCanonicalBodyWithMlDsa(
    mlDsaPrivateKey,
    manifestSignableBodyForSigning(body),
  );
}

/** Verify a v10 manifest core/payload signature (ML-DSA-65, fail-closed). */
export function verifyManifestSignature(
  payload: ManifestPayload | ManifestCorePayload,
): void {
  const { senderSignature, ...signableBody } = payload;
  verifyCanonicalSignatureWithMlDsa(
    mlDsaPublicKeyFromBase64(payload.senderMlDsaPublicKey),
    senderSignature,
    manifestSignableBodyForSigning(signableBody),
  );
}
