import { saveTextFileWithConfirmation } from '../utils/downloadJson.ts';
import { privateKeyDownloadFilename } from '../utils/privateKeyFilename.ts';
import { generateMlDsa65KeyPair } from './pq/pqMlDsa.ts';
import { generateMlKem768KeyPair } from './pq/pqMlKem.ts';
import {
  createPrivateKeyEnvelope,
  privateKeyEnvelopeToText,
} from './pq/pqKeyEnvelope.ts';
import { mlDsaPublicKeyKeyId } from './pq/pqIdentity.ts';

export type PrivateKeyDownloadResult = {
  keyId: string;
  outcome: 'saved' | 'started';
  message: string;
};

/**
 * Generate the user's v10 key pair (ML-DSA-65 + ML-KEM-768) and save it as an
 * ADR 0025 private key envelope (`{username}-private-key.json`).
 *
 * Signature change vs v9: a P-256 ECDH JWK file is replaced by the
 * multi-key envelope; `keyId` is the ML-DSA-65 public key thumbprint.
 */
export async function generatePrivateKeyDownloadFile(
  username: string,
): Promise<PrivateKeyDownloadResult> {
  const trimmedName = username.trim();
  if (!trimmedName) {
    throw new Error('Enter a username for the key file.');
  }

  const filename = privateKeyDownloadFilename(trimmedName);
  let keyId = '';

  const saveResult = await saveTextFileWithConfirmation(filename, async () => {
    const mlDsaKeyPair = generateMlDsa65KeyPair();
    const mlKemKeyPair = generateMlKem768KeyPair();
    keyId = mlDsaPublicKeyKeyId(mlDsaKeyPair.mlDsaPublicKey);
    const envelope = createPrivateKeyEnvelope({
      mlDsaPrivateKey: mlDsaKeyPair.mlDsaPrivateKey,
      mlKemPrivateKey: mlKemKeyPair.mlKemPrivateKey,
    });
    return privateKeyEnvelopeToText(envelope);
  });

  return { keyId, ...saveResult };
}
