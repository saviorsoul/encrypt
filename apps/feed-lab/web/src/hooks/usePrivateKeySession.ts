import { useCallback, useMemo, useRef, useState } from 'react';
import type { UploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import { importUploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import type { PrivateKeyEnvelope } from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import {
  createFeedApiAuthProvider,
  clearFeedApiAuthState,
  releaseFeedApiAuthKeySwitch,
  type FeedApiAuthProvider,
} from '@encrypt/core/api/feedApiAuth';
import { createExternalFeedApiAuthProvider } from '@encrypt/core/api/externalFeedApiAuth';
import { createFeedApi } from '@encrypt/core/api/feedApi';
import { registerAccountKeys } from '@encrypt/core/api/registerAccountKeys';
import { mlDsaPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlKemPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlKem';
import type { ManifestRecipientKeys } from '@encrypt/core/types/manifest';
import { getApiBaseUrl, getChallengeUrl } from '@lab/lib/feedApiClient.ts';
import {
  cachePrivateKeyMaterial,
  clearSessionPrivateKeyStorage,
  getCachedPrivateKeyMaterial,
} from '@encrypt/platform/sessionPrivateKeyStorage';
import {
  isPrivateKeyFileSelectionCancelled,
  pickPrivateKeyJwkFile,
  pickPrivateKeyJwkFileWithName,
} from '@encrypt/platform/privateKeyFile';
import {
  disconnectSystemAppBridge,
  getFeedLabSessionMode,
  loadFeedLabBridgePairing,
  type FeedLabSessionMode,
} from '@lab/crypto/systemAppPairingStorage.ts';
import {
  getSystemAppAuthKeyId,
  getSystemAppAuthPublicKey,
  syncSystemAppAuthSession,
} from '@lab/crypto/systemAppAuthSession.ts';
import {
  pairWithSystemApp,
  requestBridgeOracle,
  isBridgeCancellationError,
} from '@lab/crypto/systemAppSigner.ts';
import {
  systemDecryptComment,
  systemDecryptComments,
  systemDecryptMessage,
  systemEncryptComment,
  systemEncryptMessage,
  systemEncryptShare,
  type FeedLabBridgeEncryptMessageResult,
  type FeedLabBridgeEncryptCommentResult,
  type FeedLabBridgeEncryptShareResult,
} from '@lab/crypto/systemAppBridgeClient.ts';
import type {
  FeedLabBridgeDecryptCommentPayload,
  FeedLabBridgeDecryptCommentsPayload,
  FeedLabBridgeDecryptMessagePayload,
  FeedLabBridgeEncryptCommentPayload,
  FeedLabBridgeEncryptSharePayload,
  FeedLabBridgeRecipientWire,
} from '@encrypt/core/feed/feedLabBridgeClientCrypto';
import { clearBridgeSessionKey } from '@lab/crypto/bridgeSessionKey.ts';
import { clearFriendshipsCache } from '@lab/services/friendshipsCache.ts';

let sessionMaterial: UploadedPrivateKeyMaterial | null = null;

function readSessionMaterial(): UploadedPrivateKeyMaterial | null {
  if (sessionMaterial) {
    return sessionMaterial;
  }
  return getCachedPrivateKeyMaterial();
}

function rememberSessionMaterial(material: UploadedPrivateKeyMaterial): void {
  const previousKeyId = sessionMaterial?.keyId;
  sessionMaterial = material;
  cachePrivateKeyMaterial(material);
  if (previousKeyId && previousKeyId !== material.keyId) {
    releaseFeedApiAuthKeySwitch(previousKeyId);
  }
}

function clearSessionMaterial(): void {
  sessionMaterial = null;
  clearSessionPrivateKeyStorage();
  clearFeedApiAuthState();
}

async function resolvePrivateKeyMaterial(): Promise<UploadedPrivateKeyMaterial | null> {
  return readSessionMaterial();
}

const fileKeyAuthProvider = createFeedApiAuthProvider(
  resolvePrivateKeyMaterial,
  { challengeUrl: getChallengeUrl() },
);

const authConfig = { challengeUrl: getChallengeUrl() };

const systemAppAuthProvider = createExternalFeedApiAuthProvider(
  {
    getKeyId: getSystemAppAuthKeyId,
    getPublicKey: getSystemAppAuthPublicKey,
    requestBridgeOracle,
  },
  authConfig,
);

/**
 * Key upload (ADR 0028): file-key registration is part of key setup and
 * fails closed — the material cache is dropped so a retry starts clean.
 */
async function registerFileKeyMaterialWithServer(
  material: UploadedPrivateKeyMaterial,
): Promise<void> {
  try {
    await registerAccountKeys(
      createFeedApi({ baseUrl: getApiBaseUrl(), auth: fileKeyAuthProvider }),
      material,
    );
  } catch (error) {
    clearSessionMaterial();
    throw error instanceof Error
      ? new Error(`Failed to register keys: ${error.message}`)
      : new Error('Failed to register keys with the server.');
  }
}

function materialPublicKeys(material: UploadedPrivateKeyMaterial): {
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
} {
  return {
    mlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
    mlKemPublicKey: mlKemPublicKeyToBase64(material.senderMlKemPublicKey),
  };
}

function resolveInitialSession(): {
  mode: FeedLabSessionMode;
  keyId: string | null;
  mlDsaPublicKey: string | null;
  mlKemPublicKey: string | null;
} {
  const mode = getFeedLabSessionMode();
  if (mode === 'system-app') {
    const pairing = loadFeedLabBridgePairing();
    if (pairing) {
      return {
        mode,
        keyId: pairing.keyId,
        mlDsaPublicKey: pairing.mlDsaPublicKey,
        mlKemPublicKey: pairing.mlKemPublicKey,
      };
    }
  }
  const material = readSessionMaterial();
  return {
    mode: 'file-key',
    keyId: material?.keyId ?? null,
    mlDsaPublicKey: material
      ? mlDsaPublicKeyToBase64(material.senderPublicKey)
      : null,
    mlKemPublicKey: material
      ? mlKemPublicKeyToBase64(material.senderMlKemPublicKey)
      : null,
  };
}

function recipientsToWire(
  recipients: ManifestRecipientKeys[],
): FeedLabBridgeRecipientWire[] {
  return recipients.map((recipient) => ({
    keyId: recipient.keyId,
    mlKemPublicKey: mlKemPublicKeyToBase64(recipient.mlKemPublicKey),
  }));
}

function bootstrapSystemAppAuthSession(): void {
  if (getFeedLabSessionMode() !== 'system-app') {
    return;
  }
  const pairing = loadFeedLabBridgePairing();
  if (!pairing) {
    return;
  }
  syncSystemAppAuthSession(pairing.keyId, pairing.mlDsaPublicKey);
}

bootstrapSystemAppAuthSession();

export function usePrivateKeySession() {
  const initialSession = useMemo(() => resolveInitialSession(), []);
  const [sessionMode, setSessionMode] = useState<FeedLabSessionMode>(
    initialSession.mode,
  );
  const sessionModeRef = useRef<FeedLabSessionMode>(initialSession.mode);

  const setSessionModeSync = useCallback((mode: FeedLabSessionMode) => {
    sessionModeRef.current = mode;
    setSessionMode(mode);
  }, []);
  const [keyId, setKeyId] = useState<string | null>(initialSession.keyId);
  const [mlDsaPublicKey, setMlDsaPublicKey] = useState<string | null>(
    initialSession.mlDsaPublicKey,
  );
  const [mlKemPublicKey, setMlKemPublicKey] = useState<string | null>(
    initialSession.mlKemPublicKey,
  );
  const [privateKeyFileName, setPrivateKeyFileName] = useState<string | null>(
    null,
  );
  const [sessionError, setSessionError] = useState<string | null>(null);

  if (sessionMode === 'system-app') {
    syncSystemAppAuthSession(keyId, mlDsaPublicKey);
  } else {
    syncSystemAppAuthSession(null, null);
  }

  const clearSessionError = useCallback(() => {
    setSessionError(null);
  }, []);

  const authProvider = useMemo<FeedApiAuthProvider>(
    () => ({
      getAuthHeaders: (request, options) =>
        (sessionModeRef.current === 'system-app'
          ? systemAppAuthProvider
          : fileKeyAuthProvider
        ).getAuthHeaders(request, options),
      captureNextNonceFromResponse: (keyId, response) =>
        (sessionModeRef.current === 'system-app'
          ? systemAppAuthProvider
          : fileKeyAuthProvider
        ).captureNextNonceFromResponse(keyId, response),
    }),
    [],
  );

  const isSystemAppSession = sessionMode === 'system-app';

  const withPrivateKey = useCallback(
    async <T>(
      fn: (material: UploadedPrivateKeyMaterial) => Promise<T>,
    ): Promise<T | null> => {
      if (isSystemAppSession) {
        throw new Error(
          'Direct private key access is not available in Encrypt app mode. Use system crypto operations.',
        );
      }

      try {
        const cached = readSessionMaterial();
        if (cached) {
          setKeyId(cached.keyId);
          const publicKeys = materialPublicKeys(cached);
          setMlDsaPublicKey(publicKeys.mlDsaPublicKey);
          setMlKemPublicKey(publicKeys.mlKemPublicKey);
          return await fn(cached);
        }

        const picked = await pickPrivateKeyJwkFile();
        const material = importUploadedPrivateKeyMaterial(picked);
        rememberSessionMaterial(material);
        await registerFileKeyMaterialWithServer(material);
        setKeyId(material.keyId);
        const publicKeys = materialPublicKeys(material);
        setMlDsaPublicKey(publicKeys.mlDsaPublicKey);
        setMlKemPublicKey(publicKeys.mlKemPublicKey);
        return await fn(material);
      } catch (error) {
        if (isPrivateKeyFileSelectionCancelled(error)) {
          return null;
        }
        throw error;
      }
    },
    [isSystemAppSession],
  );

  const systemEncryptMessageFn = useCallback(
    async (
      plaintext: string,
      recipients: ManifestRecipientKeys[],
    ): Promise<FeedLabBridgeEncryptMessageResult | null> => {
      if (!isSystemAppSession) {
        return null;
      }
      return systemEncryptMessage({
        plaintext,
        recipients: recipientsToWire(recipients),
      });
    },
    [isSystemAppSession],
  );

  const systemEncryptShareFn = useCallback(
    async (
      payload: FeedLabBridgeEncryptSharePayload,
    ): Promise<FeedLabBridgeEncryptShareResult> => {
      return systemEncryptShare(payload);
    },
    [],
  );

  const systemEncryptCommentFn = useCallback(
    async (
      payload: FeedLabBridgeEncryptCommentPayload,
    ): Promise<FeedLabBridgeEncryptCommentResult> => {
      return systemEncryptComment(payload);
    },
    [],
  );

  const systemDecryptMessageFn = useCallback(
    async (
      payload: FeedLabBridgeDecryptMessagePayload,
    ): Promise<{ plaintext: string }> => {
      return systemDecryptMessage(payload);
    },
    [],
  );

  const systemDecryptCommentFn = useCallback(
    async (
      payload: FeedLabBridgeDecryptCommentPayload,
    ): Promise<{ plaintext: string }> => {
      return systemDecryptComment(payload);
    },
    [],
  );

  const systemDecryptCommentsFn = useCallback(
    async (
      payload: FeedLabBridgeDecryptCommentsPayload,
    ): Promise<{ decrypted: Record<string, string> }> => {
      return systemDecryptComments(payload);
    },
    [],
  );

  const pairWithEncryptApp = useCallback(async (): Promise<string | null> => {
    setSessionError(null);
    try {
      const pairing = await pairWithSystemApp();
      setSessionModeSync('system-app');
      setKeyId(pairing.keyId);
      setMlDsaPublicKey(pairing.mlDsaPublicKey);
      setMlKemPublicKey(pairing.mlKemPublicKey);
      setPrivateKeyFileName(null);
      return pairing.keyId;
    } catch (error) {
      if (isBridgeCancellationError(error)) {
        return null;
      }
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to connect to the Encrypt app.';
      setSessionError(message);
      return null;
    }
  }, [setSessionModeSync]);

  const changeKeyId = useCallback(async (): Promise<string | null> => {
    setSessionError(null);
    try {
      const previousKeyId = keyId;
      const picked = await pickPrivateKeyJwkFileWithName();
      const material = importUploadedPrivateKeyMaterial(picked.envelope);
      rememberSessionMaterial(material);
      await registerFileKeyMaterialWithServer(material);
      disconnectSystemAppBridge();
      clearBridgeSessionKey();
      clearFriendshipsCache(previousKeyId ?? undefined);
      setSessionModeSync('file-key');
      setKeyId(material.keyId);
      const publicKeys = materialPublicKeys(material);
      setMlDsaPublicKey(publicKeys.mlDsaPublicKey);
      setMlKemPublicKey(publicKeys.mlKemPublicKey);
      setPrivateKeyFileName(picked.fileName);
      return material.keyId;
    } catch (error) {
      if (isPrivateKeyFileSelectionCancelled(error)) {
        return null;
      }
      const message =
        error instanceof Error ? error.message : 'Invalid private key file.';
      setSessionError(message);
      return null;
    }
  }, [keyId, setSessionModeSync]);

  const clearSession = useCallback(() => {
    const previousKeyId = keyId;
    clearSessionMaterial();
    disconnectSystemAppBridge();
    clearBridgeSessionKey();
    clearFriendshipsCache(previousKeyId ?? undefined);
    setSessionModeSync('file-key');
    setKeyId(null);
    setMlDsaPublicKey(null);
    setMlKemPublicKey(null);
    setPrivateKeyFileName(null);
    setSessionError(null);
  }, [keyId, setSessionModeSync]);

  const adoptPrivateKeyEnvelope = useCallback(
    async (envelope: PrivateKeyEnvelope) => {
      setSessionError(null);
      try {
        const previousKeyId = keyId;
        const material = importUploadedPrivateKeyMaterial(envelope);
        rememberSessionMaterial(material);
        await registerFileKeyMaterialWithServer(material);
        disconnectSystemAppBridge();
        clearBridgeSessionKey();
        clearFriendshipsCache(previousKeyId ?? undefined);
        setSessionModeSync('file-key');
        setKeyId(material.keyId);
        const publicKeys = materialPublicKeys(material);
        setMlDsaPublicKey(publicKeys.mlDsaPublicKey);
        setMlKemPublicKey(publicKeys.mlKemPublicKey);
        return material;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Invalid private key file.';
        setSessionError(message);
        throw error;
      }
    },
    [keyId, setSessionModeSync],
  );

  return {
    keyId,
    mlDsaPublicKey,
    mlKemPublicKey,
    privateKeyFileName,
    sessionError,
    sessionMode,
    isSystemAppSession,
    authProvider,
    getPrivateKeyMaterial: resolvePrivateKeyMaterial,
    withPrivateKey,
    systemEncryptMessage: systemEncryptMessageFn,
    systemEncryptShare: systemEncryptShareFn,
    systemEncryptComment: systemEncryptCommentFn,
    systemDecryptMessage: systemDecryptMessageFn,
    systemDecryptComment: systemDecryptCommentFn,
    systemDecryptComments: systemDecryptCommentsFn,
    pairWithEncryptApp,
    changeKeyId,
    adoptPrivateKeyEnvelope,
    clearSession,
    clearSessionError,
  };
}
