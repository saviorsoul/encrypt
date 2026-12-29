import { createSignedBindingCredential } from '../crypto/pq/pqBindingCredential.ts';
import { mlKemPublicKeyToBase64 } from '../crypto/pq/pqMlKem.ts';
import type { UploadedPrivateKeyMaterial } from '../crypto/privateKeyMaterial.ts';
import type { FeedApi } from './feedApi.ts';

/**
 * Key upload (ADR 0028): signs a fresh binding credential over the material's
 * own `{ keyId, mlKemPublicKey }` and POSTs it to `/api/account/keys`. The API
 * reads the keyId and ML-DSA public key from the self-asserted auth headers,
 * so this same call registers a new identity and rotates an existing one —
 * the endpoint upserts the user's key record.
 */
export async function registerAccountKeys(
  api: FeedApi,
  material: UploadedPrivateKeyMaterial,
): Promise<void> {
  const mlKemPublicKey = mlKemPublicKeyToBase64(material.senderMlKemPublicKey);
  const bindingCredential = createSignedBindingCredential(
    { keyId: material.keyId, mlKemPublicKey },
    material.mlDsaSignPrivateKey,
  );
  await api.postAccountKeys({ mlKemPublicKey, bindingCredential });
}
