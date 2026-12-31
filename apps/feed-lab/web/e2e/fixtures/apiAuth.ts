import {
  AUTH_HEADER_KEY_ID,
  AUTH_HEADER_NONCE,
  AUTH_HEADER_PUBLIC_KEY,
  AUTH_HEADER_SIGNATURE,
  AUTH_HEADER_TIME_SLOT,
} from '@encrypt/core/constants/auth';
import {
  authHeadersToRecord,
  computeAuthTimeSlot,
  formatAuthPublicKeyWire,
  signAuthProof,
} from '@encrypt/core/crypto/authProof';
import {
  deriveCommentKeyFromDek,
  encryptCommentBody,
  generateCommentHkdfSalt,
  buildCommentSignableBody,
  signCommentPayload,
} from '@encrypt/core/crypto/commentCrypto';
import {
  encryptWithManifest,
  generateManifestDek,
} from '@encrypt/core/crypto/manifestEncrypt';
import { signManifestShareBody } from '@encrypt/core/crypto/manifestShare';
import { mlDsaPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { kemEncapsulate } from '@encrypt/core/crypto/pq/pqMlKem';
import {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '@encrypt/core/constants/manifestShare';
import { bytesToBase64 } from '@encrypt/core/utils/bytes';
import type { UploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import { API_BASE_URL } from './apiStack.ts';

export type TestKeyMaterial = UploadedPrivateKeyMaterial;

/** Placeholder thread id for schema-valid feed payloads in negative API tests. */
export const E2E_PLACEHOLDER_MESSAGE_ID =
  '00000000-0000-4000-8000-000000000001';

function randomBase64(byteLength: number): string {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function mintAuthNonce(keyId: string): Promise<string> {
  const response = await fetch(`${API_BASE_URL}/api/auth/challenge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keyId }),
  });
  if (!response.ok) {
    throw new Error(`Auth challenge failed (${response.status}).`);
  }
  const body = (await response.json()) as { nonce?: string };
  if (!body.nonce) {
    throw new Error('Auth challenge response missing nonce.');
  }
  return body.nonce;
}

export async function authorizedApiRequest(options: {
  material: TestKeyMaterial;
  method: string;
  path: string;
  body?: Record<string, unknown>;
}): Promise<{ status: number; body: string }> {
  const { material, method, path, body } = options;

  const sendSignedRequest = async (): Promise<{
    status: number;
    body: string;
  }> => {
    const nonce = await mintAuthNonce(material.keyId);
    const timeSlot = computeAuthTimeSlot();
    const requestDescriptor =
      body === undefined
        ? { method, path, query: null }
        : { method, path, query: null, body };
    const signature = await signAuthProof(
      material.mlDsaSignPrivateKey,
      material.keyId,
      { timeSlot, nonce },
      requestDescriptor,
    );
    const proof = authHeadersToRecord({
      keyId: material.keyId,
      publicKey: formatAuthPublicKeyWire(material.senderPublicKey),
      timeSlot,
      nonce,
      signature,
    });

    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        [AUTH_HEADER_KEY_ID]: proof[AUTH_HEADER_KEY_ID]!,
        [AUTH_HEADER_PUBLIC_KEY]: proof[AUTH_HEADER_PUBLIC_KEY]!,
        [AUTH_HEADER_TIME_SLOT]: proof[AUTH_HEADER_TIME_SLOT]!,
        [AUTH_HEADER_NONCE]: proof[AUTH_HEADER_NONCE]!,
        [AUTH_HEADER_SIGNATURE]: proof[AUTH_HEADER_SIGNATURE]!,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    return {
      status: response.status,
      body: await response.text(),
    };
  };

  let result = await sendSignedRequest();
  // The fixture shares the per-keyId nonce slot with any live UI session for
  // the same key: a UI request between minting and sending rotates the entry
  // and the server rejects the proof. Re-mint and retry once. Nonce failures
  // are the only 401s retried — signature/keyId failures are real bugs.
  if (result.status === 401 && /nonce/i.test(result.body)) {
    result = await sendSignedRequest();
  }
  return result;
}

/**
 * Real self-addressed v10 message payload (core + key manifest + signature),
 * built with the production encryption path — would be accepted if the actor
 * were registered.
 */
export async function buildMinimalCreateMessageBody(
  material: TestKeyMaterial,
): Promise<Record<string, unknown>> {
  const payloadJson = await encryptWithManifest(
    'e2e test message',
    [],
    {
      keyId: material.keyId,
      mlDsaPublicKey: material.senderPublicKey,
      mlKemPublicKey: material.senderMlKemPublicKey,
    },
    material.mlDsaSignPrivateKey,
  );
  return JSON.parse(payloadJson) as Record<string, unknown>;
}

/**
 * Schema-valid, ML-DSA-signed v10 comment payload. The DEK is random (the
 * ciphertext is opaque to the API); the signature is real, so the request
 * passes signature verification for a registered actor.
 */
export async function buildMinimalCommentBody(
  material: TestKeyMaterial,
  messageId = E2E_PLACEHOLDER_MESSAGE_ID,
): Promise<Record<string, unknown>> {
  const { rawDek } = await generateManifestDek();
  const hkdfSalt = generateCommentHkdfSalt();
  const commentKey = await deriveCommentKeyFromDek(rawDek, hkdfSalt);
  const encryptedContent = await encryptCommentBody(
    commentKey,
    'e2e test comment',
  );
  const signableBody = buildCommentSignableBody({
    messageId,
    senderPublicKey: material.senderPublicKey,
    hkdfSalt,
    encryptedContent,
  });
  return JSON.parse(
    signCommentPayload(signableBody, material.mlDsaSignPrivateKey),
  ) as Record<string, unknown>;
}

/**
 * Schema-valid, ML-DSA-signed v10 share body with a real self-shard
 * encapsulation. The shard's `encryptedDek` is random filler — the API treats
 * key-manifest material as opaque ciphertext.
 */
export async function buildMinimalShareBody(
  material: TestKeyMaterial,
  options?: {
    parentMessageId?: string;
    recipient?: { keyId: string; mlKemPublicKey: Uint8Array };
  },
): Promise<Record<string, unknown>> {
  const parentMessageId =
    options?.parentMessageId ?? E2E_PLACEHOLDER_MESSAGE_ID;
  const recipient = options?.recipient ?? {
    keyId: material.keyId,
    mlKemPublicKey: material.senderMlKemPublicKey,
  };
  const shareBody = {
    version: MANIFEST_SHARE_VERSION,
    wrap: MANIFEST_SHARE_WRAP,
    parentMessageId,
    sharerMlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
  };
  const sharerSignature = signManifestShareBody(
    material.mlDsaSignPrivateKey,
    shareBody,
  );
  const { kemCiphertext } = kemEncapsulate(recipient.mlKemPublicKey);
  return {
    share: { ...shareBody, sharerSignature },
    keyManifest: {
      [recipient.keyId]: {
        keyId: recipient.keyId,
        kemCiphertext: bytesToBase64(kemCiphertext),
        iv: randomBase64(12),
        salt: randomBase64(16),
        encryptedDek: randomBase64(32),
      },
    },
  };
}
