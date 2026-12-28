import { bytesToBase64 } from '../../utils/bytes.ts';
import { validateBaseJsonText } from '../../utils/validateBaseJsonText.ts';
import {
  ML_DSA_65_PUBLIC_KEY_BYTES,
  mlDsaPublicKeyFromBase64,
  type MlDsaPrivateKey,
  type MlDsaPublicKey,
} from './pqMlDsa.ts';
import {
  ML_KEM_768_PUBLIC_KEY_BYTES,
  mlKemPublicKeyFromBase64,
  type MlKemPublicKey,
} from './pqMlKem.ts';
import { mlDsaPublicKeyKeyId } from './pqIdentity.ts';
import {
  createSignedBindingCredential,
  verifySignedBindingCredential,
} from './pqBindingCredential.ts';

/**
 * v10 public key material — the out-of-band exchange artifact for a user's
 * identity + key-agreement keys (ADR 0024 decision D2: recipient keys are
 * resolved out-of-band, never echoed on the wire).
 *
 * ```json
 * {
 *   "keyId": "<base64url SHA-256 thumbprint of mlDsaPublicKey>",
 *   "mlDsaPublicKey": "<standard Base64>",
 *   "mlKemPublicKey": "<standard Base64>",
 *   "bindingCredential": "<ML-DSA-65 signature over { keyId, mlKemPublicKey }, standard Base64>"
 * }
 * ```
 *
 * `keyId` is re-derived from `mlDsaPublicKey` and cross-checked, so a
 * mismatched or substituted record is rejected at parse time.
 *
 * The `bindingCredential` (ADR 0024 Decision; migration plan §6.1) is the
 * owner's ML-DSA-65 **signature** over this record's own `{ keyId,
 * mlKemPublicKey }` fields — a single field, not a nested object, because a
 * user is always one ML-DSA + ML-KEM key pair and the payload needs no
 * duplicate copy. It binds the ML-KEM-768 public key to the identity: it makes
 * the artifact **self-authenticating for fully offline exchange** — a recipient
 * verifies the signature locally at import time, so a substituted KEM key
 * (directory poisoning, tampered local store, an untrusted exchange channel)
 * is rejected before it is ever used for encapsulation. The per-message format
 * is unchanged: the credential is checked at key-acquisition time, not per
 * message.
 *
 * Proposal: `PublicKeyEnvelope` — mirrors the private key envelope (ADR 0025)
 * naming; kept distinct to avoid confusion with the signing envelope.
 */
export type PublicKeyMaterial = {
  /** ML-DSA-65 public key thumbprint (base64url) — the user's v10 address. */
  keyId: string;
  /** ML-DSA-65 public key, standard Base64. */
  mlDsaPublicKey: string;
  /** ML-KEM-768 public key, standard Base64. */
  mlKemPublicKey: string;
  /**
   * Owner-signed binding of `mlKemPublicKey` to `keyId` (ADR 0024 Decision):
   * the ML-DSA-65 signature over this record's `{ keyId, mlKemPublicKey }`
   * fields. Verified at import / stored-record load; never re-checked per
   * message.
   */
  bindingCredential: string;
};

export type ParsePublicKeyMaterialResult =
  | { ok: true; material: PublicKeyMaterial }
  | { ok: false; error: string; empty?: boolean };

/**
 * Encode raw key bytes into a validated material record, signing the binding
 * credential with the owner's ML-DSA-65 secret key. Throws when the keys have
 * the wrong length or the thumbprint mismatches.
 *
 * Signature change: the input now carries `mlDsaPrivateKey` so the artifact
 * can ship a self-authenticating binding credential (offline exchange).
 * Proposal: `publicKeyMaterialFromKeys` → kept; `createSignedPublicKeyMaterial`
 * would describe the signing step better.
 */
export function publicKeyMaterialFromKeys(input: {
  mlDsaPublicKey: MlDsaPublicKey;
  mlKemPublicKey: MlKemPublicKey;
  mlDsaPrivateKey: MlDsaPrivateKey;
}): PublicKeyMaterial {
  const keyId = mlDsaPublicKeyKeyId(input.mlDsaPublicKey);
  const mlKemPublicKey = bytesToBase64(input.mlKemPublicKey);

  const material: PublicKeyMaterial = {
    keyId,
    mlDsaPublicKey: bytesToBase64(input.mlDsaPublicKey),
    mlKemPublicKey,
    bindingCredential: createSignedBindingCredential(
      { keyId, mlKemPublicKey },
      input.mlDsaPrivateKey,
    ),
  };
  assertPublicKeyMaterialValid(material);
  return material;
}

/**
 * Validate a parsed material record **structurally** (cheap — no signature
 * verification): Base64 decodability, key lengths, the `keyId` ↔ ML-DSA
 * thumbprint cross-check, and the presence of the binding-credential
 * signature. Throws on any mismatch.
 *
 * Use `verifyPublicKeyMaterialBindingCredential` for the full fail-closed
 * check (structure + ML-DSA signature) at trust points (import, stored load).
 *
 * Proposal: `assertPublicKeyMaterialStructure` — the v10 name implied full
 * validation; signature verification moved to the binding-credential check.
 */
export function assertPublicKeyMaterialValid(
  material: PublicKeyMaterial,
): void {
  const mlDsaPublicKey = mlDsaPublicKeyFromBase64(material.mlDsaPublicKey);
  const mlKemPublicKey = mlKemPublicKeyFromBase64(material.mlKemPublicKey);

  if (mlDsaPublicKey.length !== ML_DSA_65_PUBLIC_KEY_BYTES) {
    throw new Error(
      `ML-DSA-65 public key must be ${ML_DSA_65_PUBLIC_KEY_BYTES} bytes.`,
    );
  }
  if (mlKemPublicKey.length !== ML_KEM_768_PUBLIC_KEY_BYTES) {
    throw new Error(
      `ML-KEM-768 public key must be ${ML_KEM_768_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  const expectedKeyId = mlDsaPublicKeyKeyId(mlDsaPublicKey);
  if (material.keyId !== expectedKeyId) {
    throw new Error(
      'Public key material keyId does not match the ML-DSA-65 public key thumbprint.',
    );
  }

  if (
    typeof material.bindingCredential !== 'string' ||
    !material.bindingCredential
  ) {
    throw new Error(
      'Public key material is missing a binding credential (the ML-DSA-65 signature over the KEM key usage).',
    );
  }
}

/**
 * Full fail-closed validation of a material record: structural checks
 * (`assertPublicKeyMaterialValid`) plus ML-DSA-65 signature verification of
 * the binding credential against `mlDsaPublicKey`. Throws on any failure.
 *
 * Trust point for untrusted material (paste / file import) and for stored
 * records on load — this is what makes offline exchange safe without a
 * directory: verification is local and needs no connectivity.
 *
 * Proposal: `verifyPublicKeyMaterial` — "binding credential" is implicit in
 * the v10 material shape.
 */
export function verifyPublicKeyMaterialBindingCredential(
  material: PublicKeyMaterial,
): void {
  assertPublicKeyMaterialValid(material);
  verifySignedBindingCredential(
    material.bindingCredential,
    { keyId: material.keyId, mlKemPublicKey: material.mlKemPublicKey },
    mlDsaPublicKeyFromBase64(material.mlDsaPublicKey),
  );
}

function parseBindingCredentialShape(value: unknown): string | null {
  if (typeof value !== 'string' || !value) {
    return null;
  }
  return value;
}

/**
 * Parse + validate pasted / file-imported public key material text.
 * Never throws — returns `{ ok: false, error }` for untrusted input.
 *
 * Validation is fail-closed and includes binding-credential signature
 * verification, so substituted material is rejected at import (the key
 * acquisition trust point — see ADR 0024 Decision).
 */
export function parsePublicKeyMaterialText(
  text: string,
): ParsePublicKeyMaterialResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: '', empty: true };
  }

  const base = validateBaseJsonText(trimmed);
  if (base.ok === false) {
    return { ok: false, error: base.error };
  }

  const parsed = base.parsed as Record<string, unknown>;
  if (
    typeof parsed.keyId !== 'string' ||
    typeof parsed.mlDsaPublicKey !== 'string' ||
    typeof parsed.mlKemPublicKey !== 'string'
  ) {
    return {
      ok: false,
      error:
        'Public key material must include keyId, mlDsaPublicKey, and mlKemPublicKey.',
    };
  }

  const bindingCredential = parseBindingCredentialShape(
    parsed.bindingCredential,
  );
  if (!bindingCredential) {
    return {
      ok: false,
      error:
        'Public key material must include a bindingCredential signed by the ML-DSA-65 identity key.',
    };
  }

  const material: PublicKeyMaterial = {
    keyId: parsed.keyId,
    mlDsaPublicKey: parsed.mlDsaPublicKey,
    mlKemPublicKey: parsed.mlKemPublicKey,
    bindingCredential,
  };

  try {
    verifyPublicKeyMaterialBindingCredential(material);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : 'Invalid public key material.',
    };
  }

  return { ok: true, material };
}

/** Throwing parse helper for call sites that use exception-based control flow. */
export function readPublicKeyMaterialFromText(text: string): PublicKeyMaterial {
  const parsed = parsePublicKeyMaterialText(text);
  if (parsed.ok === false) {
    throw new Error(parsed.error || 'Public key material is empty.');
  }
  return parsed.material;
}

/** Pretty-printed material text (download / paste exchange). */
export function publicKeyMaterialToText(material: PublicKeyMaterial): string {
  return JSON.stringify(material, null, 2);
}

/**
 * Decode a material record into raw key bytes (structural validation only —
 * the binding credential signature is verified at import / stored load, not
 * per use).
 */
export function publicKeyMaterialBytes(material: PublicKeyMaterial): {
  mlDsaPublicKey: MlDsaPublicKey;
  mlKemPublicKey: MlKemPublicKey;
} {
  assertPublicKeyMaterialValid(material);
  return {
    mlDsaPublicKey: mlDsaPublicKeyFromBase64(material.mlDsaPublicKey),
    mlKemPublicKey: mlKemPublicKeyFromBase64(material.mlKemPublicKey),
  };
}
