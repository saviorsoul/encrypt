import {
  buildCommentSignableBody,
  deriveCommentKeyFromDek,
  encryptCommentBody,
  generateCommentHkdfSalt,
  verifyCommentSignature,
} from '../crypto/commentCrypto.ts';
import {
  isShareDelivery,
  manifestShareSignableBodyForSigning,
  parseManifestShareCorePayload,
  verifyManifestShareSignature,
} from '../crypto/manifestShare.ts';
import {
  getManifestEntryOrThrow,
  resolveParentMessageAccessFromFeed,
} from './access.ts';
import type { KeyManifestLookup, ParentMessageAccess } from './access.ts';
import type {
  KeyManifestRecipientPayload,
  ManifestPayload,
  ManifestRecipientKeys,
  ManifestSenderIdentity,
} from '../types/manifest.ts';
import type { ManifestShareSignableBody } from '../types/manifestShare.ts';
import type { CommentPayload } from '../types/comment.ts';
import {
  assembleStoredMessagePayloadFromEntry,
  aesGcmDecryptManifestBody,
  importManifestDek,
  parseEncryptedContentFromPayload,
  parseEncryptedContentWire,
  unwrapRawDekFromManifestEntryWithSharedSecret,
} from '../crypto/manifestDecrypt.ts';
import {
  aesGcmEncryptManifestBody,
  buildManifestAssembly,
  derivePerRecipientKek,
  encryptManifestWithPerRecipientKek,
  generateManifestDek,
  recipientsIncludingSender,
} from '../crypto/manifestEncrypt.ts';
import {
  manifestSignableBodyForSigning,
  verifyManifestSignature,
} from '../crypto/manifestSign.ts';
import { parseManifestCorePayload } from '../crypto/manifestStorage.ts';
import {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '../constants/manifestShare.ts';
import {
  mlDsaPublicKeyFromBase64,
  mlDsaPublicKeyToBase64,
} from '../crypto/pq/pqMlDsa.ts';
import { mlDsaPublicKeyKeyId } from '../crypto/pq/pqIdentity.ts';
import { mlKemPublicKeyFromBase64 } from '../crypto/pq/pqMlKem.ts';
import type { StoredComment, StoredFeedDelivery } from './types.ts';
import { base64ToBytes } from '../utils/bytes.ts';
import { parseBaseJsonObjectOrThrow } from '../utils/validateBaseJsonText.ts';

export type FeedLabBridgeManifestLookupWire = Record<
  string,
  Record<string, KeyManifestRecipientPayload>
>;

export type FeedLabBridgeRecipientWire = {
  keyId: string;
  /** ML-KEM-768 public key (standard Base64). */
  mlKemPublicKey: string;
};

/**
 * Oracle callbacks backed by the Encrypt app: ML-KEM decapsulation (the
 * recipient's private key never crosses the bridge) and ML-DSA canonical-body
 * signing. Symmetric crypto stays in feed-lab.
 */
export type BridgeOracleCallbacks = {
  decapsulateSharedSecret: (kemCiphertext: string) => Promise<Uint8Array>;
  signCanonical: (signable: Record<string, unknown>) => Promise<string>;
};

function buildManifestLookupFromWire(
  wire: FeedLabBridgeManifestLookupWire,
): KeyManifestLookup {
  return (messageId, recipientKeyId) => {
    const entry = wire[messageId]?.[recipientKeyId];
    if (!entry || typeof entry !== 'object') {
      return null;
    }
    return entry as KeyManifestRecipientPayload;
  };
}

async function resolveManifestEntry(
  lookup: KeyManifestLookup,
  messageId: string,
  recipientKeyId: string,
): Promise<KeyManifestRecipientPayload | null> {
  const entry = await Promise.resolve(lookup(messageId, recipientKeyId));
  return entry ?? null;
}

function wireRecipientsToKeys(
  recipients: FeedLabBridgeRecipientWire[],
): ManifestRecipientKeys[] {
  return recipients.map((recipient) => ({
    keyId: recipient.keyId,
    mlKemPublicKey: mlKemPublicKeyFromBase64(recipient.mlKemPublicKey),
  }));
}

function parseCommentHkdfSalt(saltBase64: string): Uint8Array<ArrayBuffer> {
  const salt = new Uint8Array(base64ToBytes(saltBase64));
  return salt;
}

/**
 * ADR 0027 binding: the wrapping party's keyId, recomputed from the signed
 * core — never from shard material.
 */
function keyIdFromMlDsaPublicKeyBase64(publicKeyBase64: string): string {
  return mlDsaPublicKeyKeyId(mlDsaPublicKeyFromBase64(publicKeyBase64));
}

async function decryptDekWithDecapsulate(
  entry: KeyManifestRecipientPayload,
  wrappingKeyId: string,
  decapsulate: BridgeOracleCallbacks['decapsulateSharedSecret'],
): Promise<ArrayBuffer> {
  const sharedSecret = await decapsulate(entry.kemCiphertext);
  return unwrapRawDekFromManifestEntryWithSharedSecret(
    entry,
    sharedSecret,
    wrappingKeyId,
  );
}

async function decryptParentMessageDekFromDeliveryWithDecapsulate(
  parentMessageId: string,
  parentCorePayloadJson: string,
  deliveryMessageId: string,
  deliveryCorePayloadJson: string,
  recipientKeyId: string,
  decapsulate: BridgeOracleCallbacks['decapsulateSharedSecret'],
  getManifestEntry: KeyManifestLookup,
): Promise<ArrayBuffer> {
  if (deliveryMessageId === parentMessageId) {
    const entry = await getManifestEntryOrThrow(
      getManifestEntry,
      parentMessageId,
      recipientKeyId,
    );
    const core = parseManifestCorePayload(parentCorePayloadJson);
    // Parent shards bind to the message sender's keyId (signed core).
    return decryptDekWithDecapsulate(
      entry,
      keyIdFromMlDsaPublicKeyBase64(core.senderMlDsaPublicKey),
      decapsulate,
    );
  }

  const shareCore = parseManifestShareCorePayload(deliveryCorePayloadJson);
  if (shareCore.parentMessageId !== parentMessageId) {
    throw new Error('Share delivery does not match the parent message.');
  }

  const entry = await getManifestEntryOrThrow(
    getManifestEntry,
    deliveryMessageId,
    recipientKeyId,
  );
  // Share shards bind to the sharer's keyId (signed share core).
  return decryptDekWithDecapsulate(
    entry,
    keyIdFromMlDsaPublicKeyBase64(shareCore.sharerMlDsaPublicKey),
    decapsulate,
  );
}

async function decryptParentMessageDekFromAccessWithDecapsulate(
  access: ParentMessageAccess,
  recipientKeyId: string,
  decapsulate: BridgeOracleCallbacks['decapsulateSharedSecret'],
  getManifestEntry: KeyManifestLookup,
): Promise<ArrayBuffer> {
  return decryptParentMessageDekFromDeliveryWithDecapsulate(
    access.parentMessageId,
    access.parentCorePayloadJson,
    access.deliveryMessageId,
    access.deliveryCorePayloadJson,
    recipientKeyId,
    decapsulate,
    getManifestEntry,
  );
}

async function decryptWithManifestWithDecapsulate(
  payloadJson: string,
  recipientKeyId: string,
  decapsulate: BridgeOracleCallbacks['decapsulateSharedSecret'],
): Promise<string> {
  const payload = JSON.parse(payloadJson) as ManifestPayload;
  await verifyManifestSignature(payload);
  const entry = payload.keyManifest[recipientKeyId];
  if (!entry) {
    throw new Error('No matching manifest entry or wrong private key.');
  }
  const encryptedContent = parseEncryptedContentFromPayload(payload);
  const rawDek = await decryptDekWithDecapsulate(
    entry,
    keyIdFromMlDsaPublicKeyBase64(payload.senderMlDsaPublicKey),
    decapsulate,
  );
  const dek = await importManifestDek(rawDek);
  return aesGcmDecryptManifestBody(dek, encryptedContent);
}

async function decryptSharedStoredMessageWithDecapsulate(
  shareId: string,
  parentMessageId: string,
  shareCorePayloadJson: string,
  parentCorePayloadJson: string,
  recipientKeyId: string,
  decapsulate: BridgeOracleCallbacks['decapsulateSharedSecret'],
  getManifestEntry: KeyManifestLookup,
): Promise<string> {
  const shareCore = parseManifestShareCorePayload(shareCorePayloadJson);
  await verifyManifestShareSignature(shareCore);

  const parentCore = parseManifestCorePayload(parentCorePayloadJson);
  await verifyManifestSignature(parentCore);
  if (shareCore.parentMessageId !== parentMessageId) {
    throw new Error('Share delivery does not match the parent message.');
  }

  const rawDek = await decryptParentMessageDekFromDeliveryWithDecapsulate(
    parentMessageId,
    parentCorePayloadJson,
    shareId,
    shareCorePayloadJson,
    recipientKeyId,
    decapsulate,
    getManifestEntry,
  );
  const dek = await importManifestDek(rawDek);
  const encryptedContent = parseEncryptedContentFromPayload(
    parentCore as ManifestPayload,
  );
  return aesGcmDecryptManifestBody(dek, encryptedContent);
}

async function encryptWithManifestWithSign(
  plaintext: string,
  recipients: ManifestRecipientKeys[],
  sender: ManifestSenderIdentity,
  signCanonical: BridgeOracleCallbacks['signCanonical'],
): Promise<string> {
  const allRecipients = await recipientsIncludingSender(recipients, sender);
  const recipientsWithKek = await derivePerRecipientKek(
    allRecipients,
    sender.keyId,
  );
  const dekMaterial = await generateManifestDek();
  const encryptedContent = await aesGcmEncryptManifestBody(
    dekMaterial.dek,
    plaintext,
  );
  const keyManifest = await encryptManifestWithPerRecipientKek(
    recipientsWithKek,
    dekMaterial,
  );
  const assembly = await buildManifestAssembly(
    sender.mlDsaPublicKey,
    encryptedContent,
    keyManifest,
  );
  const senderSignature = await signCanonical(
    manifestSignableBodyForSigning(assembly),
  );
  return JSON.stringify({ senderSignature, ...assembly });
}

async function buildManifestShareWithAccessAndBridge(
  access: ParentMessageAccess,
  sharer: ManifestSenderIdentity,
  newRecipients: ManifestRecipientKeys[],
  getManifestEntry: KeyManifestLookup,
  oracle: BridgeOracleCallbacks,
): Promise<{ shareCoreJson: string; keyManifest: Record<string, unknown> }> {
  const parentCore = parseManifestCorePayload(access.parentCorePayloadJson);
  await verifyManifestSignature(parentCore);

  const rawDek = await decryptParentMessageDekFromAccessWithDecapsulate(
    access,
    sharer.keyId,
    oracle.decapsulateSharedSecret,
    getManifestEntry,
  );

  const allRecipients = await recipientsIncludingSender(newRecipients, sharer);
  const recipientsWithKek = await derivePerRecipientKek(
    allRecipients,
    sharer.keyId,
  );
  const keyManifest = await encryptManifestWithPerRecipientKek(
    recipientsWithKek,
    { rawDek },
  );

  const signableBody: ManifestShareSignableBody = {
    version: MANIFEST_SHARE_VERSION,
    wrap: MANIFEST_SHARE_WRAP,
    parentMessageId: access.parentMessageId,
    sharerMlDsaPublicKey: mlDsaPublicKeyToBase64(sharer.mlDsaPublicKey),
  };

  const sharerSignature = await oracle.signCanonical(
    manifestShareSignableBodyForSigning(signableBody),
  );

  const shareCoreJson = JSON.stringify({
    sharerSignature,
    ...signableBody,
  });

  return { shareCoreJson, keyManifest };
}

async function encryptCommentWithMessageKeyAndBridge(
  commentText: string,
  messageId: string,
  access: ParentMessageAccess,
  recipientKeyId: string,
  sender: ManifestSenderIdentity,
  getManifestEntry: KeyManifestLookup,
  oracle: BridgeOracleCallbacks,
): Promise<string> {
  const rawDek = await decryptParentMessageDekFromAccessWithDecapsulate(
    access,
    recipientKeyId,
    oracle.decapsulateSharedSecret,
    getManifestEntry,
  );

  const hkdfSalt = generateCommentHkdfSalt();
  const commentKey = await deriveCommentKeyFromDek(rawDek, hkdfSalt);
  const encryptedContent = await encryptCommentBody(commentKey, commentText);
  const signableBody = buildCommentSignableBody({
    messageId,
    senderPublicKey: sender.mlDsaPublicKey,
    hkdfSalt,
    encryptedContent,
  });
  const senderSignature = await oracle.signCanonical(
    signableBody as unknown as Record<string, unknown>,
  );
  return JSON.stringify({ senderSignature, ...signableBody });
}

export type FeedLabBridgeEncryptMessagePayload = {
  plaintext: string;
  recipients: FeedLabBridgeRecipientWire[];
};

export type FeedLabBridgeEncryptSharePayload = {
  access: ParentMessageAccess;
  recipients: FeedLabBridgeRecipientWire[];
  manifestEntries: FeedLabBridgeManifestLookupWire;
};

export type FeedLabBridgeEncryptCommentPayload = {
  text: string;
  messageId: string;
  access: ParentMessageAccess;
  manifestEntries: FeedLabBridgeManifestLookupWire;
};

export type FeedLabBridgeDecryptMessagePayload = {
  delivery: StoredFeedDelivery;
  allDeliveries: StoredFeedDelivery[];
  manifestEntries: FeedLabBridgeManifestLookupWire;
};

export type FeedLabBridgeDecryptCommentPayload = {
  comment: StoredComment;
  allDeliveries: StoredFeedDelivery[];
  manifestEntries: FeedLabBridgeManifestLookupWire;
};

export type FeedLabBridgeDecryptCommentsPayload = {
  comments: StoredComment[];
  allDeliveries: StoredFeedDelivery[];
  manifestEntries: FeedLabBridgeManifestLookupWire;
};

export async function bridgeEncryptMessage(
  oracle: BridgeOracleCallbacks,
  sender: ManifestSenderIdentity,
  payload: FeedLabBridgeEncryptMessagePayload,
): Promise<{ body: Record<string, unknown> }> {
  const recipients = wireRecipientsToKeys(payload.recipients);
  const wireJson = await encryptWithManifestWithSign(
    payload.plaintext,
    recipients,
    sender,
    oracle.signCanonical,
  );
  return { body: JSON.parse(wireJson) as Record<string, unknown> };
}

export async function bridgeEncryptShare(
  oracle: BridgeOracleCallbacks,
  sharer: ManifestSenderIdentity,
  payload: FeedLabBridgeEncryptSharePayload,
): Promise<{ shareCoreJson: string; keyManifest: Record<string, unknown> }> {
  const manifestLookup = buildManifestLookupFromWire(payload.manifestEntries);
  const recipients = wireRecipientsToKeys(payload.recipients);
  return buildManifestShareWithAccessAndBridge(
    payload.access,
    sharer,
    recipients,
    manifestLookup,
    oracle,
  );
}

export async function bridgeEncryptComment(
  oracle: BridgeOracleCallbacks,
  recipientKeyId: string,
  sender: ManifestSenderIdentity,
  payload: FeedLabBridgeEncryptCommentPayload,
): Promise<{ payload: Record<string, unknown> }> {
  const manifestLookup = buildManifestLookupFromWire(payload.manifestEntries);
  const payloadJson = await encryptCommentWithMessageKeyAndBridge(
    payload.text,
    payload.messageId,
    payload.access,
    recipientKeyId,
    sender,
    manifestLookup,
    oracle,
  );
  return { payload: JSON.parse(payloadJson) as Record<string, unknown> };
}

export async function bridgeDecryptMessage(
  oracle: BridgeOracleCallbacks,
  recipientKeyId: string,
  payload: FeedLabBridgeDecryptMessagePayload,
): Promise<{ plaintext: string }> {
  const manifestLookup = buildManifestLookupFromWire(payload.manifestEntries);
  const delivery = payload.delivery;
  const allDeliveries = payload.allDeliveries;

  if (!isShareDelivery(delivery)) {
    const access = await resolveParentMessageAccessFromFeed(
      delivery.id,
      recipientKeyId,
      allDeliveries,
      manifestLookup,
    );
    if (!access) {
      throw new Error('No key manifest entry for your key.');
    }

    if (access.deliveryMessageId === delivery.id) {
      const entry = await resolveManifestEntry(
        manifestLookup,
        delivery.id,
        recipientKeyId,
      );
      if (!entry) {
        throw new Error('Missing key manifest shard.');
      }
      const assembled = assembleStoredMessagePayloadFromEntry(
        delivery.payload,
        recipientKeyId,
        entry,
      );
      const plaintext = await decryptWithManifestWithDecapsulate(
        assembled,
        recipientKeyId,
        oracle.decapsulateSharedSecret,
      );
      return { plaintext };
    }

    const plaintext = await decryptSharedStoredMessageWithDecapsulate(
      access.deliveryMessageId,
      access.parentMessageId,
      access.deliveryCorePayloadJson,
      access.parentCorePayloadJson,
      recipientKeyId,
      oracle.decapsulateSharedSecret,
      manifestLookup,
    );
    return { plaintext };
  }

  const parent = allDeliveries.find(
    (row) => row.id === delivery.messageId && !isShareDelivery(row),
  );
  if (!parent || isShareDelivery(parent)) {
    throw new Error('Parent message not found in inbox cache.');
  }

  const plaintext = await decryptSharedStoredMessageWithDecapsulate(
    delivery.id,
    delivery.messageId,
    delivery.payload,
    parent.payload,
    recipientKeyId,
    oracle.decapsulateSharedSecret,
    manifestLookup,
  );
  return { plaintext };
}

export async function bridgeDecryptComment(
  oracle: BridgeOracleCallbacks,
  recipientKeyId: string,
  payload: FeedLabBridgeDecryptCommentPayload,
): Promise<{ plaintext: string }> {
  const manifestLookup = buildManifestLookupFromWire(payload.manifestEntries);
  const comment = payload.comment;
  const parsed = parseBaseJsonObjectOrThrow(
    comment.payload,
  ) as unknown as CommentPayload;

  if (parsed.messageId !== comment.messageId) {
    throw new Error('Comment messageId does not match the parent message.');
  }

  await verifyCommentSignature(parsed);

  const access = await resolveParentMessageAccessFromFeed(
    comment.messageId,
    recipientKeyId,
    payload.allDeliveries,
    manifestLookup,
  );
  if (!access) {
    throw new Error('Cannot decrypt comment — no message access.');
  }

  const rawDek = await decryptParentMessageDekFromAccessWithDecapsulate(
    access,
    recipientKeyId,
    oracle.decapsulateSharedSecret,
    manifestLookup,
  );
  const commentKey = await deriveCommentKeyFromDek(
    rawDek,
    parseCommentHkdfSalt(parsed.salt),
  );

  const plaintext = await aesGcmDecryptManifestBody(
    commentKey,
    parseEncryptedContentWire(parsed.encryptedContent),
  );
  return { plaintext };
}

export async function bridgeDecryptComments(
  oracle: BridgeOracleCallbacks,
  recipientKeyId: string,
  payload: FeedLabBridgeDecryptCommentsPayload,
): Promise<{ decrypted: Record<string, string> }> {
  const decrypted: Record<string, string> = {};

  for (const comment of payload.comments) {
    try {
      const result = await bridgeDecryptComment(oracle, recipientKeyId, {
        comment,
        allDeliveries: payload.allDeliveries,
        manifestEntries: payload.manifestEntries,
      });
      decrypted[comment.id] = result.plaintext;
    } catch {
      // Skip comments that cannot be decrypted.
    }
  }

  return { decrypted };
}

export function createBridgeOracleFromRequest(
  requestOracle: <T>(
    op: 'mlkem-decapsulate' | 'mldsa-sign',
    payload: unknown,
  ) => Promise<T>,
): BridgeOracleCallbacks {
  return {
    async decapsulateSharedSecret(kemCiphertext) {
      const result = await requestOracle<{ sharedSecret: string }>(
        'mlkem-decapsulate',
        { kemCiphertext },
      );
      return base64ToBytes(result.sharedSecret);
    },
    async signCanonical(signable) {
      const result = await requestOracle<{ signature: string }>('mldsa-sign', {
        signable,
      });
      return result.signature;
    },
  };
}
