import {
  FEED_BRIDGE_RESULT_STORAGE_PREFIX,
  MAX_FEED_BRIDGE_PAYLOAD_LENGTH,
} from '../constants/feedLabBridge.ts';
import type { AuthRequestDescriptor } from '../crypto/authProof.ts';
import { bytesToBase64Url } from '../utils/bytes.ts';
import type { FeedBridgeEncryptedStorageRecord } from './feedLabBridgeSessionCrypto.ts';

/** System-app oracles — ML-KEM decapsulation and ML-DSA signing; symmetric crypto stays in feed-lab. */
export type FeedLabBridgeOracleOp =
  | 'mlkem-decapsulate'
  | 'mldsa-sign'
  | 'op-quick';

export type FeedLabBridgePairing = {
  sessionId: string;
  keyId: string;
  /** Encrypt app ML-DSA-65 public key (standard Base64) — auth header and sender identity. */
  mlDsaPublicKey: string;
  /** Encrypt app ML-KEM-768 public key (standard Base64) — sender self-recipients. */
  mlKemPublicKey: string;
  origin: string;
  bridgeSessionKeyId: string;
  bridgeSessionMlKemPublicKey: string;
};

export type FeedLabBridgeDeepLinkAction =
  | {
      type: 'feed-pair';
      origin: string;
      session: string;
      callback: string;
      bridgeSessionKeyId: string;
      bridgeSessionMlKemPublicKey: string;
    }
  | {
      type: 'feed-op';
      session: string;
      requestId: string;
      op: FeedLabBridgeOracleOp;
      bridgeSessionKeyId: string;
      bridgeSessionMlKemPublicKey: string;
      payload: string;
      origin: string;
      callback: string;
    };

export function feedBridgeResultStorageKey(requestId: string): string {
  return `${FEED_BRIDGE_RESULT_STORAGE_PREFIX}${requestId}`;
}

export function encodeFeedBridgePayload(value: unknown): string {
  const json = JSON.stringify(value);
  if (json.length > MAX_FEED_BRIDGE_PAYLOAD_LENGTH) {
    throw new Error(
      `Feed bridge payload exceeds the maximum length (${MAX_FEED_BRIDGE_PAYLOAD_LENGTH} characters).`,
    );
  }
  return bytesToBase64Url(new TextEncoder().encode(json));
}

export function decodeFeedBridgePayload<T>(encoded: string): T {
  if (!encoded) {
    throw new Error('Feed bridge payload is missing.');
  }
  try {
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as T;
  } catch {
    throw new Error('Feed bridge payload is invalid.');
  }
}

function base64UrlToBytes(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLength);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildFeedPairDeepLink(options: {
  origin: string;
  session: string;
  callback: string;
  bridgeSessionKeyId: string;
  bridgeSessionMlKemPublicKey: string;
}): string {
  const params = new URLSearchParams();
  params.set('origin', options.origin);
  params.set('session', options.session);
  params.set('callback', options.callback);
  params.set('bridgeSessionKeyId', options.bridgeSessionKeyId);
  params.set(
    'bridgeSessionMlKemPublicKey',
    options.bridgeSessionMlKemPublicKey,
  );
  return `encrypt://feed-pair?${params.toString()}`;
}

export function buildFeedOpDeepLink(options: {
  session: string;
  requestId: string;
  op: FeedLabBridgeOracleOp;
  bridgeSessionKeyId: string;
  bridgeSessionMlKemPublicKey: string;
  payload: unknown;
  origin: string;
  callback: string;
}): string {
  const params = new URLSearchParams();
  params.set('session', options.session);
  params.set('requestId', options.requestId);
  params.set('op', options.op);
  params.set('origin', options.origin);
  params.set('callback', options.callback);
  params.set('bridgeSessionKeyId', options.bridgeSessionKeyId);
  params.set(
    'bridgeSessionMlKemPublicKey',
    options.bridgeSessionMlKemPublicKey,
  );
  params.set('payload', encodeFeedBridgePayload(options.payload));
  return `encrypt://feed-op?${params.toString()}`;
}

export function buildFeedBridgeCallbackUrl(
  baseCallbackUrl: string,
  options: {
    requestId: string;
    record: FeedBridgeEncryptedStorageRecord;
  },
): string {
  const params = new URLSearchParams();
  params.set('requestId', options.requestId);
  params.set('record', encodeFeedBridgePayload(options.record));
  const separator = baseCallbackUrl.includes('?') ? '&' : '?';
  return `${baseCallbackUrl}${separator}${params.toString()}`;
}

export type FeedLabBridgeKemDecapsulatePayload = {
  /** Shard ML-KEM-768 encapsulation ciphertext (standard Base64). */
  kemCiphertext: string;
};

export type FeedLabBridgeKemDecapsulateResult = {
  sharedSecret: string;
};

export type FeedLabBridgeMlDsaSignPayload = {
  signable: Record<string, unknown>;
};

export type FeedLabBridgeMlDsaSignResult = {
  signature: string;
};

export type FeedLabBridgeOracleRequestContext = {
  bridgeSessionKeyId: string;
  bridgeSessionMlKemPublicKey: string;
};

export function isFeedLabBridgeDeepLinkAction(action: {
  type: string;
}): action is FeedLabBridgeDeepLinkAction {
  return action.type === 'feed-pair' || action.type === 'feed-op';
}

export type { AuthRequestDescriptor };
