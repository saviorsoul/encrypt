import { bytesToBase64 } from '@encrypt/core/utils/bytes';
import type { UploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import {
  ML_DSA_65_ENVELOPE_ALG,
  ML_KEM_768_ENVELOPE_ALG,
  PRIVATE_KEY_ENVELOPE_VERSION,
  type PrivateKeyEnvelope,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import {
  ML_DSA_65_PRIVATE_KEY_BYTES,
  ML_DSA_65_PUBLIC_KEY_BYTES,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  ML_KEM_768_PRIVATE_KEY_BYTES,
  ML_KEM_768_PUBLIC_KEY_BYTES,
} from '@encrypt/core/crypto/pq/pqMlKem';

/**
 * Shape-only v10 (ADR 0024/0025) test fixtures.
 *
 * The key bytes here are structurally valid (correct sizes) but
 * cryptographically meaningless — use them only where the code under test
 * passes the material/envelope through without doing PQ crypto on it (the
 * import step is usually mocked). For real crypto round-trips generate fresh
 * keys with `generateMlDsa65KeyPair()` / `generateMlKem768KeyPair()`.
 */

export function createTestPrivateKeyMaterial(
  keyId = 'test-key-id',
): UploadedPrivateKeyMaterial {
  return {
    keyId,
    senderPublicKey: new Uint8Array(ML_DSA_65_PUBLIC_KEY_BYTES),
    senderMlKemPublicKey: new Uint8Array(ML_KEM_768_PUBLIC_KEY_BYTES),
    mlDsaSignPrivateKey: new Uint8Array(ML_DSA_65_PRIVATE_KEY_BYTES),
    mlKemPrivateKey: new Uint8Array(ML_KEM_768_PRIVATE_KEY_BYTES),
  };
}

export function createTestPrivateKeyEnvelope(): PrivateKeyEnvelope {
  return {
    version: PRIVATE_KEY_ENVELOPE_VERSION,
    keys: {
      mlDsa65: {
        alg: ML_DSA_65_ENVELOPE_ALG,
        priv: bytesToBase64(new Uint8Array(ML_DSA_65_PRIVATE_KEY_BYTES)),
      },
      mlKem768: {
        alg: ML_KEM_768_ENVELOPE_ALG,
        priv: bytesToBase64(new Uint8Array(ML_KEM_768_PRIVATE_KEY_BYTES)),
      },
    },
  };
}
