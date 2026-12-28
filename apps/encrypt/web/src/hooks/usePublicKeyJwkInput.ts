import { useMemo } from 'react';
import {
  parsePublicKeyMaterialText,
  type PublicKeyMaterial,
} from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import {
  mlDsaPublicKeyFromBase64,
  type MlDsaPublicKey,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  mlKemPublicKeyFromBase64,
  type MlKemPublicKey,
} from '@encrypt/core/crypto/pq/pqMlKem';

/**
 * Parse a pasted / prefilled public key text into v10 key material.
 *
 * Proposal: rename to `usePublicKeyMaterialInput` — the v9 hook parsed an EC
 * P-256 JWK and asynchronously imported a `CryptoKey`; v10 parses an ADR 0024
 * `PublicKeyMaterial` JSON document (ML-DSA-65 + ML-KEM-768), and noble parses
 * it synchronously (no `crypto.subtle` import step). Name kept for call-site
 * continuity during the migration.
 */
export type PublicKeyJwkInputState = {
  /** ML-DSA-65 public key thumbprint (base64url), or null when unparsed. */
  keyId: string | null;
  /** ML-DSA-65 public key (raw bytes), or null when unparsed. */
  mlDsaPublicKey: MlDsaPublicKey | null;
  /** ML-KEM-768 public key (raw bytes), or null when unparsed. */
  mlKemPublicKey: MlKemPublicKey | null;
  /** Validated material record, or null when unparsed. */
  material: PublicKeyMaterial | null;
  isValid: boolean;
  /**
   * Kept for UI compatibility — always false: PQ parsing is synchronous, so
   * there is no import phase like the v9 `crypto.subtle.importKey` step.
   */
  importing: boolean;
  /** Parse / validation error, or null. */
  jwkError: string | null;
};

export function usePublicKeyJwkInput(
  publicKeyText: string,
): PublicKeyJwkInputState {
  const parsed = useMemo(
    () => parsePublicKeyMaterialText(publicKeyText),
    [publicKeyText],
  );

  if (parsed.ok === false) {
    return {
      keyId: null,
      mlDsaPublicKey: null,
      mlKemPublicKey: null,
      material: null,
      isValid: false,
      importing: false,
      jwkError: parsed.empty ? null : parsed.error,
    };
  }

  const material = parsed.material;

  return {
    keyId: material.keyId,
    mlDsaPublicKey: mlDsaPublicKeyFromBase64(material.mlDsaPublicKey),
    mlKemPublicKey: mlKemPublicKeyFromBase64(material.mlKemPublicKey),
    material,
    isValid: true,
    importing: false,
    jwkError: null,
  };
}
