import { bytesToBase64, base64ToBytes } from '../utils/bytes.ts';
import type { UploadedPrivateKeyMaterial } from '../crypto/privateKeyMaterial.ts';
import { kemDecapsulate } from '../crypto/pq/pqMlKem.ts';
import { signCanonicalBodyWithMlDsa } from '../crypto/manifestSign.ts';
import {
  parseFeedLabBridgeQuickOpPayload,
  quickOpPayloadToSignable,
} from './feedLabBridgeQuickOp.ts';
import type {
  FeedLabBridgeKemDecapsulatePayload,
  FeedLabBridgeKemDecapsulateResult,
  FeedLabBridgeMlDsaSignPayload,
  FeedLabBridgeMlDsaSignResult,
  FeedLabBridgeOracleOp,
} from './feedLabBridge.ts';

export type FeedLabBridgeOracleResult =
  | FeedLabBridgeKemDecapsulateResult
  | FeedLabBridgeMlDsaSignResult;

/**
 * Feed Lab bridge op executor — v10 (ML-DSA-65 + ML-KEM-768), run inside the
 * Encrypt app against the user's ADR 0025 key material.
 *
 * `mlkem-decapsulate` recovers a shard's shared secret, `mldsa-sign` signs a
 * canonical body, and `op-quick` signs an auto-approvable API auth GET
 * (auth v3). Symmetric crypto never crosses the bridge — it stays in feed-lab.
 */
export function executeFeedLabBridgeOracle(
  material: UploadedPrivateKeyMaterial,
  op: FeedLabBridgeOracleOp,
  payload: unknown,
): FeedLabBridgeOracleResult {
  switch (op) {
    case 'mlkem-decapsulate': {
      const { kemCiphertext } = payload as FeedLabBridgeKemDecapsulatePayload;
      const sharedSecret = kemDecapsulate(
        base64ToBytes(kemCiphertext),
        material.mlKemPrivateKey,
      );
      return { sharedSecret: bytesToBase64(sharedSecret) };
    }
    case 'mldsa-sign': {
      const { signable } = payload as FeedLabBridgeMlDsaSignPayload;
      return {
        signature: signCanonicalBodyWithMlDsa(
          material.mlDsaSignPrivateKey,
          signable,
        ),
      };
    }
    case 'op-quick': {
      const parsed = parseFeedLabBridgeQuickOpPayload(payload);
      if (!parsed) {
        throw new Error(
          'op-quick payload is not an auto-approvable API auth request.',
        );
      }
      const signable = quickOpPayloadToSignable(parsed);
      return {
        signature: signCanonicalBodyWithMlDsa(
          material.mlDsaSignPrivateKey,
          signable as unknown as Record<string, unknown>,
        ),
      };
    }
  }
}
