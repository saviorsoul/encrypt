import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlKemPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlKem';
import type { ManifestSenderIdentity } from '@encrypt/core/types/manifest';
import type { FeedLabBridgePairing } from '@encrypt/core/feed/feedLabBridge';
import {
  bridgeDecryptComment,
  bridgeDecryptComments,
  bridgeDecryptMessage,
  bridgeEncryptComment,
  bridgeEncryptShare,
  bridgeEncryptMessage,
  createBridgeOracleFromRequest,
  type FeedLabBridgeDecryptCommentPayload,
  type FeedLabBridgeDecryptCommentsPayload,
  type FeedLabBridgeDecryptMessagePayload,
  type FeedLabBridgeEncryptCommentPayload,
  type FeedLabBridgeEncryptMessagePayload,
  type FeedLabBridgeEncryptSharePayload,
} from '@encrypt/core/feed/feedLabBridgeClientCrypto';
import { loadFeedLabBridgePairing } from '@lab/crypto/systemAppPairingStorage.ts';
import { requestBridgeOracle } from '@lab/crypto/systemAppSigner.ts';

export type FeedLabBridgeEncryptMessageResult = {
  body: Record<string, unknown>;
};
export type FeedLabBridgeEncryptShareResult = {
  shareCoreJson: string;
  keyManifest: Record<string, unknown>;
};
export type FeedLabBridgeEncryptCommentResult = {
  payload: Record<string, unknown>;
};

function pairingSenderIdentity(
  pairing: FeedLabBridgePairing,
): ManifestSenderIdentity {
  return {
    keyId: pairing.keyId,
    mlDsaPublicKey: mlDsaPublicKeyFromBase64(pairing.mlDsaPublicKey),
    mlKemPublicKey: mlKemPublicKeyFromBase64(pairing.mlKemPublicKey),
  };
}

function requirePairing(): FeedLabBridgePairing {
  const pairing = loadFeedLabBridgePairing();
  if (!pairing) {
    throw new Error(
      'Encrypt app is not paired. Connect the Encrypt app first.',
    );
  }
  return pairing;
}

function createOracle() {
  return createBridgeOracleFromRequest(requestBridgeOracle);
}

export async function systemEncryptMessage(
  payload: FeedLabBridgeEncryptMessagePayload,
): Promise<FeedLabBridgeEncryptMessageResult> {
  const pairing = requirePairing();
  return bridgeEncryptMessage(
    createOracle(),
    pairingSenderIdentity(pairing),
    payload,
  );
}

export async function systemEncryptShare(
  payload: FeedLabBridgeEncryptSharePayload,
): Promise<FeedLabBridgeEncryptShareResult> {
  const pairing = requirePairing();
  return bridgeEncryptShare(
    createOracle(),
    pairingSenderIdentity(pairing),
    payload,
  );
}

export async function systemEncryptComment(
  payload: FeedLabBridgeEncryptCommentPayload,
): Promise<FeedLabBridgeEncryptCommentResult> {
  const pairing = requirePairing();
  return bridgeEncryptComment(
    createOracle(),
    pairing.keyId,
    pairingSenderIdentity(pairing),
    payload,
  );
}

export async function systemDecryptMessage(
  payload: FeedLabBridgeDecryptMessagePayload,
): Promise<{ plaintext: string }> {
  const pairing = requirePairing();
  return bridgeDecryptMessage(createOracle(), pairing.keyId, payload);
}

export async function systemDecryptComment(
  payload: FeedLabBridgeDecryptCommentPayload,
): Promise<{ plaintext: string }> {
  const pairing = requirePairing();
  return bridgeDecryptComment(createOracle(), pairing.keyId, payload);
}

export async function systemDecryptComments(
  payload: FeedLabBridgeDecryptCommentsPayload,
): Promise<{ decrypted: Record<string, string> }> {
  const pairing = requirePairing();
  return bridgeDecryptComments(createOracle(), pairing.keyId, payload);
}

export type {
  FeedLabBridgeDecryptCommentPayload,
  FeedLabBridgeDecryptCommentsPayload,
  FeedLabBridgeDecryptMessagePayload,
  FeedLabBridgeEncryptCommentPayload,
  FeedLabBridgeEncryptMessagePayload,
  FeedLabBridgeEncryptSharePayload,
};
