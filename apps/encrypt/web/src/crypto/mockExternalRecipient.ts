import {
  generateMlDsa65KeyPair,
  type MlDsaPrivateKey,
  type MlDsaPublicKey,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  generateMlKem768KeyPair,
  type MlKemPrivateKey,
} from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { createSignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import { bytesToBase64 } from '@encrypt/core/utils/bytes';
import type { ManifestRecipientKeys } from '@/crypto/manifestEncrypt.ts';

/**
 * Demo-only: full mock peer row including private key material for local DEK
 * decrypt (not part of encrypt types).
 *
 * Signature change vs v9: the ECDH `CryptoKey` pair is replaced by the v10
 * ML-DSA-65 (identity/signing) + ML-KEM-768 (agreement) raw key bytes.
 * Proposal: `MockExternalPeerMaterial` — "recipient" undersells it now that
 * the mock also carries the signing key.
 */
export type MockExternalRecipientMaterial = ManifestRecipientKeys & {
  /** ML-DSA-65 public key (raw bytes) — the mock peer's identity key. */
  mlDsaPublicKey: MlDsaPublicKey;
  /**
   * ML-DSA-65 secret key (raw bytes) — lets the demo download a full private
   * key envelope for the mock peer (signing as that peer in tests).
   */
  mlDsaPrivateKey: MlDsaPrivateKey;
  /** ML-KEM-768 secret key (raw bytes) — decrypts shards addressed to the mock. */
  mlKemPrivateKey: MlKemPrivateKey;
  /**
   * Binding credential signed by the mock peer's ML-DSA key (ADR 0024
   * Decision) — the ML-DSA-65 signature over the mock's `{ keyId,
   * mlKemPublicKey }`. Lets the mock be saved as a recipient record, which
   * requires the owner-signed KEM-key binding.
   */
  bindingCredential: string;
};

/**
 * Dev/test helper: another user's v10 key pair (ML-DSA-65 + ML-KEM-768),
 * compatible with manifest v10 KEK/DEK flow. Public fields build keyManifest
 * entries; the private keys decrypt payloads addressed to this mock user and
 * build a downloadable ADR 0025 envelope. The binding credential signs the
 * mock's own KEM key, so saving it as a recipient passes the same offline
 * verification as a real exchange.
 */
export async function createMockExternalRecipient(): Promise<MockExternalRecipientMaterial> {
  const mlDsaKeyPair = generateMlDsa65KeyPair();
  const mlKemKeyPair = generateMlKem768KeyPair();
  const keyId = mlDsaPublicKeyKeyId(mlDsaKeyPair.mlDsaPublicKey);

  const bindingCredential = createSignedBindingCredential(
    {
      keyId,
      mlKemPublicKey: bytesToBase64(mlKemKeyPair.mlKemPublicKey),
    },
    mlDsaKeyPair.mlDsaPrivateKey,
  );

  return {
    keyId,
    mlDsaPublicKey: mlDsaKeyPair.mlDsaPublicKey,
    mlKemPublicKey: mlKemKeyPair.mlKemPublicKey,
    mlDsaPrivateKey: mlDsaKeyPair.mlDsaPrivateKey,
    mlKemPrivateKey: mlKemKeyPair.mlKemPrivateKey,
    bindingCredential,
  };
}
