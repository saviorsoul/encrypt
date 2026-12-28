import { base64ToBytes, bytesToBase64 } from '../../utils/bytes.ts';
import {
  mlDsa65Sign,
  mlDsa65Verify,
  type MlDsaPrivateKey,
  type MlDsaPublicKey,
} from './pqMlDsa.ts';
import { mlDsaPublicKeyKeyId } from './pqIdentity.ts';

/**
 * Binding credential (ADR 0024 Decision; migration plan §6.1): binds the
 * recipient's ML-KEM-768 public key to the ML-DSA-65 identity.
 *
 * The credential is a **single field** — the owner's ML-DSA-65 `signature`
 * over the canonical `{ keyId, mlKemPublicKey }` payload. The payload is *not*
 * stored inside the credential: it is the key material's own top-level fields
 * (a user is always represented by a single ML-DSA + ML-KEM key pair), so a
 * verifier reconstructs it from the material and there is no nested copy that
 * could disagree with the record. Rotation therefore updates exactly two
 * things: the KEM public key and this signature.
 *
 * The ML-DSA public key itself is authenticated by the `keyId` thumbprint
 * match, so the credential closes the only substitution gap — swapping the KEM
 * key without changing the address.
 *
 * No timestamp is signed: KEM rotation is handled by replacing the stored
 * record for a `keyId`, so a creation time would be inert metadata inside the
 * signed payload.
 */

/**
 * The signed binding payload — the material's own `{ keyId, mlKemPublicKey }`
 * fields. Not stored inside the credential; reconstructed from the material for
 * signing and verification.
 *
 * Proposal: `BindingCredentialPayload` — the credential itself is now just the
 * signature, so this type names the signed claim rather than the credential.
 */
export type BindingCredential = {
  /** ML-DSA-65 public key thumbprint (base64url) — the bound identity. */
  keyId: string;
  /** ML-KEM-768 public key, standard Base64. */
  mlKemPublicKey: string;
};

/**
 * Canonical signing bytes: fixed property order, same rule as manifest
 * signing (RFC 0001 §10.2.5). The credential fields are signed verbatim.
 */
function credentialSignableBytes(payload: BindingCredential): Uint8Array {
  const canonical = JSON.stringify({
    keyId: payload.keyId,
    mlKemPublicKey: payload.mlKemPublicKey,
  });
  return new TextEncoder().encode(canonical);
}

/**
 * Sign the binding payload with the owner's ML-DSA-65 secret key and return the
 * signature (standard Base64) — the whole binding credential.
 *
 * Signature change: used to return a `{ credential, signature }` object that
 * duplicated the payload; the credential is now just the signature, because the
 * payload is the material's own fields.
 * Proposal: `signBindingCredential` — reads better now that it returns only a
 * signature string.
 */
export function createSignedBindingCredential(
  payload: BindingCredential,
  mlDsaPrivateKey: MlDsaPrivateKey,
): string {
  return bytesToBase64(
    mlDsa65Sign(mlDsaPrivateKey, credentialSignableBytes(payload)),
  );
}

/**
 * Verify a binding credential signature against the owner's ML-DSA-65 public
 * key and the payload it must cover. Fail-closed: throws when the signature is
 * invalid, the payload's `keyId` does not match the public-key thumbprint, or
 * `mlKemPublicKey` is not decodable Base64.
 *
 * Signature change: the credential is now a bare signature string, so the
 * payload is passed explicitly (it comes from the material's own fields) and
 * the signed `{ keyId, mlKemPublicKey }` pair is verified as a unit — a
 * substituted KEM key or a wrong signer both fail here.
 */
export function verifySignedBindingCredential(
  signature: string,
  payload: BindingCredential,
  mlDsaPublicKey: MlDsaPublicKey,
): void {
  const expectedKeyId = mlDsaPublicKeyKeyId(mlDsaPublicKey);
  if (payload.keyId !== expectedKeyId) {
    throw new Error(
      'Binding credential keyId does not match the ML-DSA public key thumbprint.',
    );
  }

  try {
    base64ToBytes(payload.mlKemPublicKey);
  } catch {
    throw new Error('Binding credential mlKemPublicKey is not valid Base64.');
  }

  let signatureBytes: Uint8Array;
  try {
    signatureBytes = base64ToBytes(signature);
  } catch {
    throw new Error('Binding credential signature is not valid Base64.');
  }

  let valid = false;
  try {
    valid = mlDsa65Verify(
      mlDsaPublicKey,
      credentialSignableBytes(payload),
      signatureBytes,
    );
  } catch {
    // A throw during verification is treated as an invalid signature;
    // `valid` keeps its initial `false`.
  }

  if (!valid) {
    throw new Error(
      'Binding credential signature verification failed — the signed keyId / mlKemPublicKey payload does not match this record.',
    );
  }
}
