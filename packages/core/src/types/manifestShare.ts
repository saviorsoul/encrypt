import type { MANIFEST_SHARE_WRAP } from '../constants/manifestShare.ts';

export type ManifestShareSignableBody = {
  version: number;
  wrap: typeof MANIFEST_SHARE_WRAP;
  parentMessageId: string;
  /**
   * Share v2 (ADR 0024 / plan §6.3): the sharer's ML-DSA-65 public key
   * (standard Base64) — replaces the v1 `sharerPublicJwk` (P-256 ECDH JWK) and
   * the `ephemeralPublicKey` field, which disappears with ephemeral ECDH.
   *
   * Proposal: `sharerMlDsaPublicKey` kept for continuity; could be renamed
   * `sharerSigningPublicKey` in a future pass.
   */
  sharerMlDsaPublicKey: string;
};

/** Share metadata in export/import JSON and stored delivery core (no keyManifest). */
export type ManifestShareWirePayload = ManifestShareSignableBody & {
  sharerSignature: string;
};
