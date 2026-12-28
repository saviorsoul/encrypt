import { describe, expect, it } from 'vitest';
import { generateMlDsa65KeyPair } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { generateMlKem768KeyPair } from '@encrypt/core/crypto/pq/pqMlKem';
import { createPrivateKeyEnvelope } from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { createSignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import {
  parsePublicKeyMaterialText,
  publicKeyMaterialBytes,
  publicKeyMaterialFromKeys,
  publicKeyMaterialToText,
  verifyPublicKeyMaterialBindingCredential,
} from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import { bytesToBase64 } from '@encrypt/core/utils/bytes';
import { importUploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import type { ManifestPayload } from '@encrypt/core/types/manifest';
import {
  encryptWithManifest,
  deriveAesGcmKeyFromHkdfMaterial,
  importSharedSecretAsHkdfKeyMaterial,
  type ManifestRecipientKeys,
  type ManifestSenderIdentity,
} from '@encrypt/core/crypto/manifestEncrypt';
import {
  decryptDekFromManifestEntry,
  decryptWithManifest,
  getSenderKeyIdFromCorePayload,
  parseManifestPayload,
} from '@encrypt/core/crypto/manifestDecrypt';
import { manifestKekHkdfInfo } from '@encrypt/core/crypto/kekBinding';
import {
  buildManifestShareWithAccess,
  decryptShareImportPayload,
  getSharerKeyIdFromSharePayload,
  parseManifestShareCorePayload,
} from '@encrypt/core/crypto/manifestShare';
import {
  decryptComment,
  encryptCommentWithMessageKey,
  getCommentAuthorKeyIdFromPayload,
} from '@encrypt/core/crypto/commentCrypto';
import type {
  KeyManifestLookup,
  ParentMessageAccess,
} from '@encrypt/core/feed/access';

/**
 * v10 protocol round-trips (ADR 0024 post-quantum-only + ADR 0025 key file):
 * fresh ML-DSA-65 / ML-KEM-768 keys through the envelope, manifest v10
 * encrypt → decrypt, share v2 re-wrap, and comment v2 signing/verification.
 */

type TestIdentity = ManifestSenderIdentity & {
  mlDsaPrivateKey: Uint8Array;
  mlKemPrivateKey: Uint8Array;
};

function createTestIdentity(): TestIdentity {
  const mlDsa = generateMlDsa65KeyPair();
  const mlKem = generateMlKem768KeyPair();
  return {
    keyId: mlDsaPublicKeyKeyId(mlDsa.mlDsaPublicKey),
    mlDsaPublicKey: mlDsa.mlDsaPublicKey,
    mlKemPublicKey: mlKem.mlKemPublicKey,
    mlDsaPrivateKey: mlDsa.mlDsaPrivateKey,
    mlKemPrivateKey: mlKem.mlKemPrivateKey,
  };
}

function recipientKeysOf(identity: TestIdentity): ManifestRecipientKeys {
  return {
    keyId: identity.keyId,
    mlKemPublicKey: identity.mlKemPublicKey,
  };
}

/** Stored core payload: the signed manifest fields without keyManifest shards. */
function toStoredCoreJson(payload: ManifestPayload): string {
  return JSON.stringify({
    version: payload.version,
    wrap: payload.wrap,
    senderMlDsaPublicKey: payload.senderMlDsaPublicKey,
    encryptedContent: payload.encryptedContent,
    senderSignature: payload.senderSignature,
  });
}

describe('v10 private key envelope', () => {
  it('derives the v10 material from an ADR 0025 envelope', () => {
    const identity = createTestIdentity();
    const envelope = createPrivateKeyEnvelope({
      mlDsaPrivateKey: identity.mlDsaPrivateKey,
      mlKemPrivateKey: identity.mlKemPrivateKey,
    });

    const material = importUploadedPrivateKeyMaterial(envelope);

    expect(material.keyId).toBe(identity.keyId);
    expect(material.senderPublicKey).toEqual(identity.mlDsaPublicKey);
    expect(material.senderMlKemPublicKey).toEqual(identity.mlKemPublicKey);
    expect(material.mlDsaSignPrivateKey).toEqual(identity.mlDsaPrivateKey);
    expect(material.mlKemPrivateKey).toEqual(identity.mlKemPrivateKey);
  });
});

describe('public key material binding credential', () => {
  function createMaterial() {
    const mlDsa = generateMlDsa65KeyPair();
    const mlKem = generateMlKem768KeyPair();
    return {
      mlDsa,
      mlKem,
      material: publicKeyMaterialFromKeys({
        mlDsaPublicKey: mlDsa.mlDsaPublicKey,
        mlKemPublicKey: mlKem.mlKemPublicKey,
        mlDsaPrivateKey: mlDsa.mlDsaPrivateKey,
      }),
    };
  }

  it('round-trips material with a signed binding credential', () => {
    const { material } = createMaterial();

    const text = publicKeyMaterialToText(material);
    const parsed = parsePublicKeyMaterialText(text);

    if (parsed.ok === false) {
      throw new Error(parsed.error);
    }
    expect(parsed.material).toEqual(material);
    expect(parsed.material.bindingCredential).toBe(material.bindingCredential);
    expect(() =>
      verifyPublicKeyMaterialBindingCredential(parsed.material),
    ).not.toThrow();
  });

  it('decodes raw key bytes from a valid material record', () => {
    const { mlDsa, mlKem, material } = createMaterial();

    const bytes = publicKeyMaterialBytes(material);

    expect(bytes.mlDsaPublicKey).toEqual(mlDsa.mlDsaPublicKey);
    expect(bytes.mlKemPublicKey).toEqual(mlKem.mlKemPublicKey);
  });

  it('rejects material whose KEM key was substituted after signing', () => {
    const { material } = createMaterial();
    const attackerKem = generateMlKem768KeyPair();

    // A poisoned store / untrusted channel swaps the KEM key while keeping
    // the original signed credential — the exact offline substitution attack.
    // The credential signs this record's own { keyId, mlKemPublicKey } fields,
    // so the swapped KEM key no longer matches the signature and is rejected.
    const substituted = {
      ...material,
      mlKemPublicKey: bytesToBase64(attackerKem.mlKemPublicKey),
    };

    const parsed = parsePublicKeyMaterialText(
      publicKeyMaterialToText(substituted),
    );

    expect(parsed.ok).toBe(false);
    if (parsed.ok === true) {
      return;
    }
    expect(parsed.error).toMatch(/signature verification failed/i);
  });

  it('rejects a credential signed by the wrong ML-DSA key', () => {
    const { material } = createMaterial();
    const attacker = generateMlDsa65KeyPair();

    // The attacker cannot produce a credential that verifies against the
    // victim's public key, even with a structurally valid credential.
    const forged = {
      ...material,
      bindingCredential: createSignedBindingCredential(
        {
          keyId: material.keyId,
          mlKemPublicKey: material.mlKemPublicKey,
        },
        attacker.mlDsaPrivateKey,
      ),
    };

    const parsed = parsePublicKeyMaterialText(publicKeyMaterialToText(forged));

    expect(parsed.ok).toBe(false);
    if (parsed.ok === true) {
      return;
    }
    expect(parsed.error).toMatch(/signature verification failed/i);
  });

  it('rejects material without a binding credential', () => {
    const { mlDsa, mlKem } = createMaterial();
    const text = JSON.stringify({
      keyId: mlDsaPublicKeyKeyId(mlDsa.mlDsaPublicKey),
      mlDsaPublicKey: bytesToBase64(mlDsa.mlDsaPublicKey),
      mlKemPublicKey: bytesToBase64(mlKem.mlKemPublicKey),
    });

    const parsed = parsePublicKeyMaterialText(text);

    expect(parsed.ok).toBe(false);
    if (parsed.ok === true) {
      return;
    }
    expect(parsed.error).toMatch(/bindingCredential/i);
  });

  it('rejects material whose keyId does not match the ML-DSA key', () => {
    const { material } = createMaterial();
    const other = generateMlDsa65KeyPair();

    // The credential signs the record's own keyId, so a keyId that is not the
    // ML-DSA thumbprint fails the structural cross-check before verification.
    const mismatched = {
      ...material,
      keyId: mlDsaPublicKeyKeyId(other.mlDsaPublicKey),
    };

    const parsed = parsePublicKeyMaterialText(
      publicKeyMaterialToText(mismatched),
    );

    expect(parsed.ok).toBe(false);
    if (parsed.ok === true) {
      return;
    }
    expect(parsed.error).toMatch(/keyId/i);
  });
});

describe('manifest v10', () => {
  it('encrypts and decrypts through ML-KEM decapsulation', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();
    const plaintext = 'post-quantum round trip';

    const payloadJson = await encryptWithManifest(
      plaintext,
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );

    const payload = parseManifestPayload(payloadJson);
    expect(payload.version).toBe(10);
    expect(payload.wrap).toBe('mlkem768-hkdf-aes');
    expect(Object.keys(payload.keyManifest).sort()).toEqual(
      [sender.keyId, recipient.keyId].sort(),
    );

    expect(
      await decryptWithManifest(
        payloadJson,
        recipient.mlKemPrivateKey,
        recipient.keyId,
      ),
    ).toBe(plaintext);

    // The sender is always self-sharded and can decrypt their own copy.
    expect(
      await decryptWithManifest(
        payloadJson,
        sender.mlKemPrivateKey,
        sender.keyId,
      ),
    ).toBe(plaintext);
  });

  it('fails to decrypt with an unrelated ML-KEM secret key', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();
    const stranger = createTestIdentity();

    const payloadJson = await encryptWithManifest(
      'secret',
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );

    await expect(
      decryptWithManifest(
        payloadJson,
        stranger.mlKemPrivateKey,
        recipient.keyId,
      ),
    ).rejects.toThrow();
  });

  it('reports the sender keyId from a stored manifest core', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();

    const payloadJson = await encryptWithManifest(
      'core check',
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );
    const coreJson = toStoredCoreJson(parseManifestPayload(payloadJson));

    expect(getSenderKeyIdFromCorePayload(coreJson)).toBe(sender.keyId);
  });
});

describe('share v2', () => {
  it('re-wraps the parent DEK and decrypts through a share shard', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();
    const third = createTestIdentity();
    const plaintext = 'shared post-quantum message';

    const payloadJson = await encryptWithManifest(
      plaintext,
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );
    const payload = parseManifestPayload(payloadJson);
    const parentMessageId = 'parent-message-id';
    const coreJson = toStoredCoreJson(payload);

    const access: ParentMessageAccess = {
      parentMessageId,
      parentCorePayloadJson: coreJson,
      deliveryMessageId: parentMessageId,
      deliveryCorePayloadJson: coreJson,
    };
    const getManifestEntry: KeyManifestLookup = (messageId, recipientKeyId) =>
      messageId === parentMessageId
        ? (payload.keyManifest[recipientKeyId] ?? null)
        : null;

    const share = await buildManifestShareWithAccess(
      access,
      sender,
      sender.mlKemPrivateKey,
      sender.mlDsaPrivateKey,
      [recipientKeysOf(third)],
      getManifestEntry,
    );

    const shareCore = parseManifestShareCorePayload(share.shareCoreJson);
    expect(shareCore.version).toBe(2);
    expect(shareCore.wrap).toBe('manifest-share-v2');
    expect(shareCore.parentMessageId).toBe(parentMessageId);
    expect(getSharerKeyIdFromSharePayload(share.shareCoreJson)).toBe(
      sender.keyId,
    );

    expect(
      await decryptShareImportPayload(
        share.shareCoreJson,
        coreJson,
        share.keyManifest,
        third.keyId,
        third.mlKemPrivateKey,
      ),
    ).toBe(plaintext);

    // The sharer keeps their own re-wrap shard.
    expect(
      await decryptShareImportPayload(
        share.shareCoreJson,
        coreJson,
        share.keyManifest,
        sender.keyId,
        sender.mlKemPrivateKey,
      ),
    ).toBe(plaintext);

    // The original recipient is not part of the share's key manifest.
    expect(share.keyManifest[recipient.keyId]).toBeUndefined();
  });

  it('rejects a share payload with a tampered signature', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();
    const third = createTestIdentity();

    const payloadJson = await encryptWithManifest(
      'tamper check',
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );
    const payload = parseManifestPayload(payloadJson);
    const parentMessageId = 'parent-message-id';
    const coreJson = toStoredCoreJson(payload);

    const access: ParentMessageAccess = {
      parentMessageId,
      parentCorePayloadJson: coreJson,
      deliveryMessageId: parentMessageId,
      deliveryCorePayloadJson: coreJson,
    };
    const getManifestEntry: KeyManifestLookup = (messageId, recipientKeyId) =>
      messageId === parentMessageId
        ? (payload.keyManifest[recipientKeyId] ?? null)
        : null;

    const share = await buildManifestShareWithAccess(
      access,
      sender,
      sender.mlKemPrivateKey,
      sender.mlDsaPrivateKey,
      [recipientKeysOf(third)],
      getManifestEntry,
    );

    const tamperedCore = {
      ...parseManifestShareCorePayload(share.shareCoreJson),
      sharerSignature: 'AAAA',
    };

    await expect(
      decryptShareImportPayload(
        JSON.stringify(tamperedCore),
        coreJson,
        share.keyManifest,
        third.keyId,
        third.mlKemPrivateKey,
      ),
    ).rejects.toThrow();
  });
});

describe('comment v2', () => {
  it('binds the comment to the parent message DEK', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();
    const plaintext = 'parent message';
    const commentText = 'post-quantum comment';

    const payloadJson = await encryptWithManifest(
      plaintext,
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );
    const payload = parseManifestPayload(payloadJson);
    const parentMessageId = 'parent-message-id';
    const coreJson = toStoredCoreJson(payload);

    const access: ParentMessageAccess = {
      parentMessageId,
      parentCorePayloadJson: coreJson,
      deliveryMessageId: parentMessageId,
      deliveryCorePayloadJson: coreJson,
    };
    const getManifestEntry: KeyManifestLookup = (messageId, recipientKeyId) =>
      messageId === parentMessageId
        ? (payload.keyManifest[recipientKeyId] ?? null)
        : null;

    const commentJson = await encryptCommentWithMessageKey(
      commentText,
      parentMessageId,
      access,
      sender.keyId,
      sender.mlKemPrivateKey,
      sender.mlDsaPublicKey,
      sender.mlDsaPrivateKey,
      getManifestEntry,
    );

    expect(getCommentAuthorKeyIdFromPayload(commentJson)).toBe(sender.keyId);

    expect(
      await decryptComment(
        commentJson,
        parentMessageId,
        access,
        sender.keyId,
        sender.mlKemPrivateKey,
        getManifestEntry,
      ),
    ).toBe(commentText);

    await expect(
      decryptComment(
        commentJson,
        'other-message-id',
        access,
        sender.keyId,
        sender.mlKemPrivateKey,
        getManifestEntry,
      ),
    ).rejects.toThrow('Comment messageId does not match the parent message.');
  });
});

describe('HKDF context binding (ADR 0027)', () => {
  it('locks the bound info format', () => {
    const info = manifestKekHkdfInfo('sender-key-id', 'recipient-key-id');
    expect(new TextDecoder().decode(info)).toBe(
      'mlkem768-hkdf-aes|manifest-v5|sender=sender-key-id|recipient=recipient-key-id',
    );
  });

  it('derives different KEKs from the same KEM secret under different contexts', async () => {
    const kemSecret = new Uint8Array(32).fill(0x42);
    const salt = new Uint8Array(32).fill(0x24);
    const material = await importSharedSecretAsHkdfKeyMaterial(kemSecret);

    const derive = (senderKeyId: string, recipientKeyId: string) =>
      deriveAesGcmKeyFromHkdfMaterial(material, salt, {
        info: manifestKekHkdfInfo(senderKeyId, recipientKeyId),
        extractable: true,
      });

    const [kekAliceBob, kekAliceCarol, kekAliceBobAgain] = await Promise.all([
      derive('alice', 'bob'),
      derive('alice', 'carol'),
      derive('alice', 'bob'),
    ]);

    const [raw1, raw2, raw3] = await Promise.all([
      crypto.subtle.exportKey('raw', kekAliceBob),
      crypto.subtle.exportKey('raw', kekAliceCarol),
      crypto.subtle.exportKey('raw', kekAliceBobAgain),
    ]);

    // Same context → identical KEK (derivation is deterministic).
    expect(new Uint8Array(raw1)).toEqual(new Uint8Array(raw3));
    // Different recipient identity → different KEK.
    expect(new Uint8Array(raw1)).not.toEqual(new Uint8Array(raw2));
  });

  it('rejects a manifest shard unwrapped under a swapped sender context', async () => {
    const sender = createTestIdentity();
    const recipient = createTestIdentity();
    const unrelated = createTestIdentity();

    const payloadJson = await encryptWithManifest(
      'context binding',
      [recipientKeysOf(recipient)],
      sender,
      sender.mlDsaPrivateKey,
    );
    const entry =
      parseManifestPayload(payloadJson).keyManifest[recipient.keyId];

    // Correct context: sender keyId → recipient keyId.
    await expect(
      decryptDekFromManifestEntry(
        entry,
        recipient.mlKemPrivateKey,
        sender.keyId,
      ),
    ).resolves.toBeTruthy();

    // Swapped sender context: same KEM secret + salt, different info → GCM failure.
    await expect(
      decryptDekFromManifestEntry(
        entry,
        recipient.mlKemPrivateKey,
        unrelated.keyId,
      ),
    ).rejects.toThrow();
  });

  it('binds share shards to the sharer, not the original author', async () => {
    const author = createTestIdentity();
    const sharer = createTestIdentity();
    const newRecipient = createTestIdentity();
    const plaintext = 'shared with binding';

    const payloadJson = await encryptWithManifest(
      plaintext,
      [recipientKeysOf(sharer), recipientKeysOf(newRecipient)],
      author,
      author.mlDsaPrivateKey,
    );
    const payload = parseManifestPayload(payloadJson);
    const parentMessageId = 'parent-message-id';
    const coreJson = toStoredCoreJson(payload);

    const access: ParentMessageAccess = {
      parentMessageId,
      parentCorePayloadJson: coreJson,
      deliveryMessageId: parentMessageId,
      deliveryCorePayloadJson: coreJson,
    };
    const getManifestEntry: KeyManifestLookup = (messageId, recipientKeyId) =>
      messageId === parentMessageId
        ? (payload.keyManifest[recipientKeyId] ?? null)
        : null;

    const share = await buildManifestShareWithAccess(
      access,
      sharer,
      sharer.mlKemPrivateKey,
      sharer.mlDsaPrivateKey,
      [recipientKeysOf(newRecipient)],
      getManifestEntry,
    );

    // Correct sharer context decrypts the re-wrapped shard.
    expect(
      await decryptShareImportPayload(
        share.shareCoreJson,
        coreJson,
        share.keyManifest,
        newRecipient.keyId,
        newRecipient.mlKemPrivateKey,
      ),
    ).toBe(plaintext);

    // The author's keyId is NOT the binding context for share shards.
    const entry = share.keyManifest[newRecipient.keyId];
    await expect(
      decryptDekFromManifestEntry(
        entry,
        newRecipient.mlKemPrivateKey,
        author.keyId,
      ),
    ).rejects.toThrow();
  });
});
