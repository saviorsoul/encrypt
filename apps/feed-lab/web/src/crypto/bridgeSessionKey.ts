import type {
  MlKemKeyPair,
  MlKemPrivateKey,
} from '@encrypt/core/crypto/pq/pqMlKem';
import { mlKemPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlKem';

type BridgeSessionState = MlKemKeyPair & { sessionKeyId: string };

const BRIDGE_SESSION_EXPIRED_ERROR =
  'Encrypt app bridge session expired. Connect the Encrypt app again.';

let bridgeSession: BridgeSessionState | null = null;

export function getBridgeSessionKeyId(): string | null {
  return bridgeSession?.sessionKeyId ?? null;
}

export function getBridgeSessionPrivateKey(): MlKemPrivateKey | null {
  return bridgeSession?.mlKemPrivateKey ?? null;
}

export function getBridgeSessionMlKemPublicKeyBase64(): string | null {
  return bridgeSession
    ? mlKemPublicKeyToBase64(bridgeSession.mlKemPublicKey)
    : null;
}

export async function createBridgeSessionKey(): Promise<BridgeSessionState> {
  if (bridgeSession) {
    return bridgeSession;
  }

  const { generateFeedBridgeSessionKeyPair } =
    await import('@encrypt/core/feed/feedLabBridgeSessionCrypto');
  const generated = generateFeedBridgeSessionKeyPair();
  bridgeSession = {
    sessionKeyId: generated.sessionKeyId,
    mlKemPublicKey: generated.mlKemPublicKey,
    mlKemPrivateKey: generated.mlKemPrivateKey,
  };
  return bridgeSession;
}

export function requireBridgeSessionKey(
  expectedSessionKeyId: string,
): BridgeSessionState {
  if (!bridgeSession || bridgeSession.sessionKeyId !== expectedSessionKeyId) {
    throw new Error(BRIDGE_SESSION_EXPIRED_ERROR);
  }
  return bridgeSession;
}

export function clearBridgeSessionKey(): void {
  bridgeSession = null;
}
