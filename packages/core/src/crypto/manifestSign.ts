import { base64ToBytes, bytesToBase64 } from '../utils/bytes.ts';
import { importPublicKeyForEcdsaVerify } from '../crypto/ecdsaKeys.ts';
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
 * Classical ECDSA (ES256) canonical-body signing — v9 mechanism.
 *
 * Kept for the API auth v2 path (`authProof.ts`), which still signs with a
 * P-256 key until auth v3 (ML-DSA) lands (migration plan §6.5 / Phase 3).
 * The v10 message protocol (cores, shares, comments) signs with ML-DSA — see
 * {@link signCanonicalBodyWithMlDsa}.
 *
 * Proposal: rename to `signCanonicalBodyEcdsa` when auth moves to v3, so the
 * unqualified name can describe the protocol signing path.
 */
export async function signCanonicalBody(
  senderSigningPrivateKey: CryptoKey,
  signableCanonical: Record<string, unknown>,
): Promise<string> {
  const signableBytes = serializeForSigning(signableCanonical);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    senderSigningPrivateKey,
    signableBytes,
  );
  return bytesToBase64(new Uint8Array(signature));
}

/**
 * Classical ECDSA (ES256) canonical-signature verification — v9 mechanism.
 * Kept for API auth v2; see {@link verifyCanonicalSignatureWithMlDsa} for the
 * v10 message protocol. Proposal: rename to `verifyCanonicalSignatureEcdsa`
 * when auth moves to v3.
 */
export async function verifyCanonicalSignature(
  senderPublicJwk: JsonWebKey,
  senderSignature: string,
  signableCanonical: Record<string, unknown>,
  failureMessage = 'Sender signature verification failed (payload may have been tampered with).',
): Promise<void> {
  if (!senderSignature) {
    throw new Error('Missing senderSignature in payload (invalid manifest).');
  }

  let signatureBytes: Uint8Array;
  try {
    signatureBytes = base64ToBytes(senderSignature);
  } catch {
    throw new Error('Invalid senderSignature encoding (expected Base64).');
  }

  const verifyKey = await importPublicKeyForEcdsaVerify(senderPublicJwk);
  const signableBytes = serializeForSigning(signableCanonical);

  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    new Uint8Array(signatureBytes),
    signableBytes,
  );

  if (!valid) {
    throw new Error(failureMessage);
  }
}

/**
 * v10 canonical-body signing — ML-DSA-65 (FIPS 204), hedged by default per
 * FIPS 204 (migration plan §6.7). Returns the signature as standard Base64.
 *
 * Proposal: once API auth moves to v3 and the ES256 helpers are retired, this
 * could take the unqualified `signCanonicalBody` name.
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
