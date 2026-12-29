import { describe, expect, it, vi } from 'vitest';
import { generateMlDsa65KeyPair } from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  generateMlKem768KeyPair,
  mlKemPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { verifySignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import { registerAccountKeys } from '@encrypt/core/api/registerAccountKeys';
import type { UploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import type { FeedApi } from '@encrypt/core/api/feedApi';

describe('registerAccountKeys', () => {
  it('signs the material binding credential and uploads it via postAccountKeys', async () => {
    const dsaKeyPair = generateMlDsa65KeyPair();
    const kemKeyPair = generateMlKem768KeyPair();
    const material: UploadedPrivateKeyMaterial = {
      keyId: mlDsaPublicKeyKeyId(dsaKeyPair.mlDsaPublicKey),
      senderPublicKey: dsaKeyPair.mlDsaPublicKey,
      senderMlKemPublicKey: kemKeyPair.mlKemPublicKey,
      mlDsaSignPrivateKey: dsaKeyPair.mlDsaPrivateKey,
      mlKemPrivateKey: kemKeyPair.mlKemPrivateKey,
    };

    const postAccountKeys = vi.fn(
      async (_body: {
        mlKemPublicKey: string;
        bindingCredential: string;
      }): Promise<void> => {},
    );
    const api = { postAccountKeys } as unknown as FeedApi;

    await registerAccountKeys(api, material);

    const [body] = postAccountKeys.mock.calls[0];
    expect(body.mlKemPublicKey).toBe(
      mlKemPublicKeyToBase64(kemKeyPair.mlKemPublicKey),
    );
    expect(() =>
      verifySignedBindingCredential(
        body.bindingCredential,
        { keyId: material.keyId, mlKemPublicKey: body.mlKemPublicKey },
        dsaKeyPair.mlDsaPublicKey,
      ),
    ).not.toThrow();
  });
});
