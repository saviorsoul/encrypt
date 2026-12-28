import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  generateMlDsa65KeyPair,
  mlDsaPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import { generateMlKem768KeyPair } from '@encrypt/core/crypto/pq/pqMlKem';
import { publicKeyMaterialFromKeys } from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import {
  MANIFEST_VERSION,
  MANIFEST_WRAP,
} from '@encrypt/core/constants/manifest';
import {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '@encrypt/core/constants/manifestShare';
import { saveStoredPublicKeyForUsername } from '@/services/db/storedPublicKeys.ts';
import {
  resolveSenderLabelFromImportText,
  UNKNOWN_SENDER_LABEL,
} from './resolveSenderLabel.ts';

/**
 * v10 sender-label resolution (ADR 0024 / migration plan §6.1): the label
 * comes from the sender's ML-DSA-65 public key thumbprint (`keyId`), not the
 * v9 P-256 `senderPublicJwk` / `sharerPublicJwk` thumbprint. Regression
 * guard for the v9→v10 migration: reading the old fields silently resolved
 * every v10 sender to "Not known".
 */

const ALICE_USERNAME = 'alice';

function createIdentity() {
  const mlDsa = generateMlDsa65KeyPair();
  const mlKem = generateMlKem768KeyPair();
  const material = publicKeyMaterialFromKeys({
    mlDsaPublicKey: mlDsa.mlDsaPublicKey,
    mlKemPublicKey: mlKem.mlKemPublicKey,
    mlDsaPrivateKey: mlDsa.mlDsaPrivateKey,
  });
  return { mlDsa, mlKem, material };
}

function manifestCore(senderMlDsaPublicKey: string) {
  return {
    version: MANIFEST_VERSION,
    wrap: MANIFEST_WRAP,
    senderMlDsaPublicKey,
    senderSignature: 'c2lnbmF0dXJl',
    encryptedContent: { iv: 'aXY=', ciphertext: 'Y2lwaGVydGV4dA==' },
  };
}

function originalImportText(senderMlDsaPublicKey: string, keyId: string) {
  return JSON.stringify({
    ...manifestCore(senderMlDsaPublicKey),
    keyManifest: { [keyId]: { keyId } },
  });
}

function shareImportText(
  sharerMlDsaPublicKey: string,
  parentMlDsaPublicKey: string,
  keyId: string,
) {
  // Share exports nest the share fields under `share` (see
  // `normalizeShareImport` in core's parseImportPayloadText).
  return JSON.stringify({
    share: {
      version: MANIFEST_SHARE_VERSION,
      wrap: MANIFEST_SHARE_WRAP,
      parentMessageId: 'parent-message-id',
      sharerMlDsaPublicKey,
      sharerSignature: 'c2lnbmF0dXJl',
    },
    keyManifest: { [keyId]: { keyId } },
    parentMessage: manifestCore(parentMlDsaPublicKey),
  });
}

describe('resolveSenderLabelFromImportText', () => {
  beforeEach(() => {
    // Fresh IndexedDB per test (same pattern as the DB migration tests).
    globalThis.indexedDB = new IDBFactory();
  });

  it('resolves the stored username for a v10 original manifest', async () => {
    const { mlDsa, mlKem, material } = createIdentity();
    await saveStoredPublicKeyForUsername(
      ALICE_USERNAME,
      mlDsa.mlDsaPublicKey,
      mlKem.mlKemPublicKey,
      material.bindingCredential,
    );

    const label = await resolveSenderLabelFromImportText(
      originalImportText(
        mlDsaPublicKeyToBase64(mlDsa.mlDsaPublicKey),
        material.keyId,
      ),
    );
    expect(label).toBe(ALICE_USERNAME);
  });

  it('resolves the stored username for a v10 share', async () => {
    const { mlDsa, mlKem, material } = createIdentity();
    await saveStoredPublicKeyForUsername(
      ALICE_USERNAME,
      mlDsa.mlDsaPublicKey,
      mlKem.mlKemPublicKey,
      material.bindingCredential,
    );

    const label = await resolveSenderLabelFromImportText(
      shareImportText(
        mlDsaPublicKeyToBase64(mlDsa.mlDsaPublicKey),
        mlDsaPublicKeyToBase64(mlDsa.mlDsaPublicKey),
        material.keyId,
      ),
    );
    expect(label).toBe(ALICE_USERNAME);
  });

  it('returns the unknown label when the sender is not stored', async () => {
    const stored = createIdentity();
    const sender = createIdentity();
    await saveStoredPublicKeyForUsername(
      ALICE_USERNAME,
      stored.mlDsa.mlDsaPublicKey,
      stored.mlKem.mlKemPublicKey,
      stored.material.bindingCredential,
    );

    const label = await resolveSenderLabelFromImportText(
      originalImportText(
        mlDsaPublicKeyToBase64(sender.mlDsa.mlDsaPublicKey),
        sender.material.keyId,
      ),
    );
    expect(label).toBe(UNKNOWN_SENDER_LABEL);
  });

  it('returns the unknown label for malformed sender key material', async () => {
    const { mlDsa, mlKem, material } = createIdentity();
    await saveStoredPublicKeyForUsername(
      ALICE_USERNAME,
      mlDsa.mlDsaPublicKey,
      mlKem.mlKemPublicKey,
      material.bindingCredential,
    );

    // Structurally accepted by the manifest validator (non-empty string) but
    // not a decodable ML-DSA public key — the label path must not throw.
    const label = await resolveSenderLabelFromImportText(
      originalImportText('bm90LWEta2V5', material.keyId),
    );
    expect(label).toBe(UNKNOWN_SENDER_LABEL);
  });

  it('returns the unknown label for unparseable import text', async () => {
    const label = await resolveSenderLabelFromImportText('not json at all');
    expect(label).toBe(UNKNOWN_SENDER_LABEL);
  });

  it('returns the unknown label for legacy v9 payloads', async () => {
    // v9 manifests carried `senderPublicJwk` and version 9 — v10 rejects them
    // at parse time, so no label is resolved (no v9 fallback, plan §6.4).
    const legacyText = JSON.stringify({
      version: 9,
      wrap: 'ephemeral-sender-ecdhe-hkdf-aes',
      senderPublicJwk: { kty: 'EC', crv: 'P-256', x: 'aW54', y: 'aW55' },
      ephemeralPublicKey: { kty: 'EC', crv: 'P-256', x: 'aW54', y: 'aW55' },
      senderSignature: 'c2lnbmF0dXJl',
      encryptedContent: { iv: 'aXY=', ciphertext: 'Y2lwaGVydGV4dA==' },
      keyManifest: { 'v9-key-id': { keyId: 'v9-key-id' } },
    });

    const label = await resolveSenderLabelFromImportText(legacyText);
    expect(label).toBe(UNKNOWN_SENDER_LABEL);
  });
});
