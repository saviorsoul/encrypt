import type { UploadedPrivateKeyMaterial } from '../crypto/privateKeyMaterial.ts';
import type {
  FeedLabBridgeEcdhAgreeResult,
  FeedLabBridgeEcdsaSignResult,
  FeedLabBridgeOracleOp,
} from './feedLabBridge.ts';

/**
 * Feed Lab bridge auth oracle — v9 ES256/ECDH path, disabled pending auth v3.
 *
 * ADR 0024 moved the Encrypt identity to ML-DSA-65 + ML-KEM-768; the private
 * key envelope (ADR 0025) no longer carries a P-256 key, so the bridge's
 * `ecdh-agree` / `ecdsa-sign` / `op-quick` operations cannot produce the
 * ES256 signatures the API auth v2 path expects. They fail closed here until
 * auth moves to v3 (ML-DSA — migration plan §6.5 / Phase 3).
 *
 * Proposal: replace with ML-DSA counterparts (`mlkem-agree` / `mldsa-sign`)
 * when the bridge protocol is versioned up alongside auth v3.
 */
export async function executeFeedLabBridgeOracle(
  material: UploadedPrivateKeyMaterial,
  op: FeedLabBridgeOracleOp,
  payload: unknown,
): Promise<FeedLabBridgeEcdhAgreeResult | FeedLabBridgeEcdsaSignResult> {
  void payload;
  throw new Error(
    `Feed bridge oracle "${op}" for identity ${material.keyId} is disabled: ` +
      'the v10 identity (ML-DSA-65 + ML-KEM-768) has no P-256 key for API ' +
      'auth v2. Pending auth v3 (migration plan Phase 3).',
  );
}