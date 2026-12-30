import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  createFeedApiAuthProvider,
  type FeedApiAuthProvider,
} from '@encrypt/core/api/feedApiAuth';
import { createFeedApi } from '@encrypt/core/api/feedApi';
import { registerAccountKeys } from '@encrypt/core/api/registerAccountKeys';
import { mlDsaPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlKemPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlKem';
import type { UploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import {
  getCachedPrivateKeyMaterial,
  clearSessionPrivateKeyMemory,
} from '@encrypt/platform/sessionPrivateKeyStorage';
import {
  generatePrivateKeyToSafeStorage,
  importPrivateKeyToSafeStorage,
  isPrivateKeyImportSelectionCancelled,
  unlockPrivateKeyMaterialFromSafeStorage,
} from '@encrypt/platform/safeStoragePrivateKeyUnlock';
import { setActivePrivateKeyId } from '@encrypt/platform/activePrivateKeyId';
import { setPrivateKeySafeStorageAuthState } from '@encrypt/platform/privateKeySafeStorageSession';
import { getChallengeUrl, getApiBaseUrl } from '@feednt/lib/apiBaseUrl.ts';
import { useFeedntPrivateKey } from '@feednt/hooks/useFeedntPrivateKey.ts';
import { useFeedntUsers } from '@feednt/hooks/useFeedntUsers.ts';
import { usePlatformPrivateKey } from '@feednt/providers/PlatformProvider.tsx';

export type FeedntSession = {
  keyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  authProvider: FeedApiAuthProvider;
};

type FeedntSessionContextValue = {
  session: FeedntSession | null;
  sessionError: string | null;
  keys: ReturnType<typeof useFeedntPrivateKey>;
  feedntUsers: ReturnType<typeof useFeedntUsers>;
  unlock: () => Promise<boolean>;
  importKey: () => Promise<boolean>;
  generateKey: () => Promise<boolean>;
  signOut: () => void;
  clearSessionError: () => void;
};

const FeedntSessionContext = createContext<FeedntSessionContextValue | null>(
  null,
);

function createSessionFromMaterial(
  material: NonNullable<ReturnType<typeof getCachedPrivateKeyMaterial>>,
): FeedntSession {
  const authProvider = createFeedApiAuthProvider(
    async () => getCachedPrivateKeyMaterial(),
    { challengeUrl: getChallengeUrl() },
  );
  return {
    keyId: material.keyId,
    mlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
    mlKemPublicKey: mlKemPublicKeyToBase64(material.senderMlKemPublicKey),
    authProvider,
  };
}

/**
 * Key upload (ADR 0028): registration is part of key setup — generate and
 * import fail closed so the identity always exists in the server directory.
 * On failure the session memory cache is dropped so a retry starts clean.
 */
async function registerSessionKeysWithServer(
  session: FeedntSession,
  material: UploadedPrivateKeyMaterial,
): Promise<void> {
  try {
    await registerAccountKeys(
      createFeedApi({ baseUrl: getApiBaseUrl(), auth: session.authProvider }),
      material,
    );
  } catch (error) {
    clearSessionPrivateKeyMemory();
    throw error instanceof Error
      ? new Error(`Failed to register keys: ${error.message}`)
      : new Error('Failed to register keys with the server.');
  }
}

/**
 * Best-effort re-registration after unlock. `POST /account/keys` upserts, so
 * this self-heals keys orphaned by a server DB reset (open mode) without
 * blocking unlock when registration is rejected (invitational-only).
 */
async function reRegisterSessionKeysBestEffort(
  session: FeedntSession,
  material: UploadedPrivateKeyMaterial,
): Promise<void> {
  try {
    await registerAccountKeys(
      createFeedApi({ baseUrl: getApiBaseUrl(), auth: session.authProvider }),
      material,
    );
  } catch {
    // Non-fatal: subsequent API calls surface any real problem.
  }
}

export function FeedntSessionProvider({ children }: { children: ReactNode }) {
  const platformPrivateKey = usePlatformPrivateKey();
  const [session, setSession] = useState<FeedntSession | null>(() => {
    const cached = getCachedPrivateKeyMaterial();
    if (!cached) {
      return null;
    }
    setActivePrivateKeyId(cached.keyId);
    setPrivateKeySafeStorageAuthState({
      isLoggedIn: true,
      keyId: cached.keyId,
    });
    return createSessionFromMaterial(cached);
  });
  const [sessionError, setSessionError] = useState<string | null>(null);
  const keys = useFeedntPrivateKey(session?.keyId ?? null);
  const feedntUsers = useFeedntUsers(session?.keyId ?? null);

  const clearSessionError = useCallback(() => {
    setSessionError(null);
  }, []);

  const signOut = useCallback(() => {
    platformPrivateKey.clearStorage();
    setActivePrivateKeyId(null);
    setPrivateKeySafeStorageAuthState({ isLoggedIn: false, keyId: null });
    setSession(null);
  }, [platformPrivateKey]);

  const unlock = useCallback(async (): Promise<boolean> => {
    setSessionError(null);
    try {
      const material = await unlockPrivateKeyMaterialFromSafeStorage();
      setActivePrivateKeyId(material.keyId);
      setPrivateKeySafeStorageAuthState({
        isLoggedIn: true,
        keyId: material.keyId,
      });
      const session = createSessionFromMaterial(material);
      setSession(session);
      await reRegisterSessionKeysBestEffort(session, material);
      return true;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to unlock private key from secure storage.';
      setSessionError(message);
      return false;
    }
  }, []);

  const importKey = useCallback(async (): Promise<boolean> => {
    setSessionError(null);
    try {
      const material = await importPrivateKeyToSafeStorage();
      const session = createSessionFromMaterial(material);
      await registerSessionKeysWithServer(session, material);
      setActivePrivateKeyId(material.keyId);
      setPrivateKeySafeStorageAuthState({
        isLoggedIn: true,
        keyId: material.keyId,
      });
      setSession(session);
      return true;
    } catch (error) {
      if (isPrivateKeyImportSelectionCancelled(error)) {
        return false;
      }
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to import private key into secure storage.';
      setSessionError(message);
      return false;
    }
  }, []);

  const generateKey = useCallback(async (): Promise<boolean> => {
    setSessionError(null);
    try {
      const material = await generatePrivateKeyToSafeStorage();
      const session = createSessionFromMaterial(material);
      await registerSessionKeysWithServer(session, material);
      setActivePrivateKeyId(material.keyId);
      setPrivateKeySafeStorageAuthState({
        isLoggedIn: true,
        keyId: material.keyId,
      });
      setSession(session);
      return true;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to generate a private key in secure storage.';
      setSessionError(message);
      return false;
    }
  }, []);

  const value = useMemo(
    () => ({
      session,
      sessionError,
      keys,
      feedntUsers,
      unlock,
      importKey,
      generateKey,
      signOut,
      clearSessionError,
    }),
    [
      session,
      sessionError,
      keys,
      feedntUsers,
      unlock,
      importKey,
      generateKey,
      signOut,
      clearSessionError,
    ],
  );

  return (
    <FeedntSessionContext.Provider value={value}>
      {children}
    </FeedntSessionContext.Provider>
  );
}

export function useFeedntSession(): FeedntSessionContextValue {
  const context = useContext(FeedntSessionContext);
  if (!context) {
    throw new Error(
      'useFeedntSession must be used within FeedntSessionProvider',
    );
  }
  return context;
}
