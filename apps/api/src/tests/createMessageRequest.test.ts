import { describe, expect, it } from 'vitest';
import {
  ML_DSA_PUBLIC_KEY_BASE64_LENGTH,
  ML_KEM_CIPHERTEXT_BASE64_LENGTH,
  ML_DSA_SIGNATURE_BASE64_MAX_LENGTH,
} from '@encrypt/schemas';
import {
  generateMlDsa65KeyPair,
  mlDsa65Sign,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import { bytesToBase64 } from '@encrypt/core/utils/bytes';
import {
  MANIFEST_VERSION,
  MANIFEST_WRAP,
  MAX_CONTENT_CIPHERTEXT_BASE64_LENGTH,
} from '../constants.js';
import { getValidator } from '../lib/ajv.js';

const SAMPLE_KEY_ID = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

/** Fixed-width ML-DSA-65 public key: 2604 chars standard base64 (one '=' pad). */
const ML_DSA_PUBLIC_KEY = 'A'.repeat(ML_DSA_PUBLIC_KEY_BASE64_LENGTH - 1) + '=';

/** Fixed-width ML-KEM-768 ciphertext: 1452 chars standard base64 (one '=' pad). */
const KEM_CIPHERTEXT = 'B'.repeat(ML_KEM_CIPHERTEXT_BASE64_LENGTH - 1) + '=';

function minimalCreateMessageRequest(
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    version: MANIFEST_VERSION,
    wrap: MANIFEST_WRAP,
    senderMlDsaPublicKey: ML_DSA_PUBLIC_KEY,
    encryptedContent: { iv: 'iv', ciphertext: 'ciphertext' },
    senderSignature: 'A'.repeat(ML_DSA_SIGNATURE_BASE64_MAX_LENGTH),
    keyManifest: {
      [SAMPLE_KEY_ID]: {
        keyId: SAMPLE_KEY_ID,
        kemCiphertext: KEM_CIPHERTEXT,
        iv: 'iv',
        salt: 'salt',
        encryptedDek: 'dek',
      },
    },
    ...extra,
  };
}

describe('createMessageRequest schema', () => {
  it('accepts feed copy messageId and strips it after validation', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      messageId: '550e8400-e29b-41d4-a716-446655440000',
    });

    expect(validate(body)).toBe(true);
    expect(body).not.toHaveProperty('messageId');
    expect(body).toHaveProperty('keyManifest');
  });

  it('rejects unknown additional properties', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({ copiedFrom: 'feed' });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.keyword === 'additionalProperties'),
    ).toBe(true);
  });

  it('rejects invalid messageId format', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({ messageId: 'not-a-uuid' });

    expect(validate(body)).toBe(false);
  });

  it('accepts a real ML-DSA-65 signature produced by the core signer', () => {
    const validate = getValidator('createMessageRequest');
    const { mlDsaPrivateKey } = generateMlDsa65KeyPair();
    const signature = bytesToBase64(
      mlDsa65Sign(mlDsaPrivateKey, new TextEncoder().encode('schema-test')),
    );
    const body = minimalCreateMessageRequest({ senderSignature: signature });

    expect(signature.length).toBeLessThanOrEqual(
      ML_DSA_SIGNATURE_BASE64_MAX_LENGTH,
    );
    expect(validate(body)).toBe(true);
  });

  it('accepts a padded base64 signature below the max wire length', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      senderSignature:
        'A'.repeat(ML_DSA_SIGNATURE_BASE64_MAX_LENGTH - 2) + '==',
    });

    expect(validate(body)).toBe(true);
  });

  it('rejects senderSignature longer than the ML-DSA max wire length', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      senderSignature: 'A'.repeat(ML_DSA_SIGNATURE_BASE64_MAX_LENGTH + 1),
    });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.instancePath === '/senderSignature'),
    ).toBe(true);
  });

  it('rejects senderSignature with invalid base64 alphabet', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      senderSignature: '_'.repeat(64),
    });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.instancePath === '/senderSignature'),
    ).toBe(true);
  });

  it('rejects senderMlDsaPublicKey of the wrong width', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      senderMlDsaPublicKey: 'A'.repeat(100),
    });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.instancePath === '/senderMlDsaPublicKey'),
    ).toBe(true);
  });

  it('rejects a keyManifest shard missing kemCiphertext', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      keyManifest: {
        [SAMPLE_KEY_ID]: {
          keyId: SAMPLE_KEY_ID,
          iv: 'iv',
          salt: 'salt',
          encryptedDek: 'dek',
        },
      },
    });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.instancePath.includes('keyManifest')),
    ).toBe(true);
  });

  it('rejects the legacy v9 senderPublicJwk field', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      senderPublicJwk: { kty: 'EC', crv: 'P-256' },
    });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.keyword === 'additionalProperties'),
    ).toBe(true);
  });

  it('accepts ciphertext at the content limit', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      encryptedContent: {
        iv: 'AAAAAAAAAAAA',
        ciphertext: 'A'.repeat(MAX_CONTENT_CIPHERTEXT_BASE64_LENGTH),
      },
    });

    expect(validate(body)).toBe(true);
  });

  it('rejects ciphertext longer than the content limit', () => {
    const validate = getValidator('createMessageRequest');
    const body = minimalCreateMessageRequest({
      encryptedContent: {
        iv: 'AAAAAAAAAAAA',
        ciphertext: 'A'.repeat(MAX_CONTENT_CIPHERTEXT_BASE64_LENGTH + 1),
      },
    });

    expect(validate(body)).toBe(false);
    expect(
      validate.errors?.some((e) => e.instancePath.includes('ciphertext')),
    ).toBe(true);
  });
});
