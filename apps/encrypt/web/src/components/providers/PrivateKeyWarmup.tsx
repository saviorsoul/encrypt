import { useEffect, useRef } from 'react';
import { setActivePrivateKeyId } from '@/crypto/activePrivateKeyId.ts';
import {
  hasElectronStoredPrivateKey,
  isElectronKeychainLockedError,
  isElectronPrivateKeyEncryptionAvailable,
  warmSessionPrivateKeyFromSafeStorage,
} from '@/crypto/electronSafeStoragePrivateKey.ts';
import {
  importPlatformPrivateKeyFromFile,
  isPrivateKeyFileSelectionCancelled,
} from '@/crypto/privateKeyFile.ts';
import { getCachedPrivateKeyMaterial } from '@/crypto/sessionPrivateKeyStorage.ts';
import { useAuth } from '@/hooks/useAuth.ts';
import { useKeysContext } from '@/hooks/useKeysContext.ts';

export function PrivateKeyWarmup() {
  const { user } = useAuth();
  const keys = useKeysContext();
  const importAttemptedForKeyIdRef = useRef<string | null>(null);

  // v10: the active private key is addressed by the ML-DSA-65 thumbprint
  // carried synchronously on `senderIdentity` (no JWK thumbprint derivation).
  const activeKeyId = keys?.senderIdentity?.keyId ?? null;

  useEffect(() => {
    setActivePrivateKeyId(activeKeyId);

    return () => {
      setActivePrivateKeyId(null);
    };
  }, [activeKeyId]);

  useEffect(() => {
    if (!user?.username || !activeKeyId || keys?.needsPrivateKeyDownload) {
      return;
    }

    let cancelled = false;

    async function warmupPrivateKey() {
      const keyId = activeKeyId;
      if (!keyId || cancelled) {
        return;
      }

      if (getCachedPrivateKeyMaterial()?.keyId === keyId) {
        return;
      }

      const warmed = await warmSessionPrivateKeyFromSafeStorage(keyId);
      if (cancelled || warmed) {
        return;
      }

      const encryptionAvailable =
        await isElectronPrivateKeyEncryptionAvailable();
      if (cancelled || !encryptionAvailable) {
        return;
      }

      try {
        if (await hasElectronStoredPrivateKey(keyId)) {
          return;
        }
      } catch (error) {
        if (
          isElectronKeychainLockedError(error) ||
          getCachedPrivateKeyMaterial()?.keyId === keyId
        ) {
          return;
        }
        throw error;
      }

      if (cancelled) {
        return;
      }

      if (importAttemptedForKeyIdRef.current === keyId) {
        return;
      }
      importAttemptedForKeyIdRef.current = keyId;

      try {
        await importPlatformPrivateKeyFromFile(keyId);
      } catch (error) {
        if (!isPrivateKeyFileSelectionCancelled(error)) {
          console.error(error);
        }
      }
    }

    warmupPrivateKey().catch((error) => {
      if (!isPrivateKeyFileSelectionCancelled(error)) {
        console.error(error);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [keys?.needsPrivateKeyDownload, activeKeyId, user?.username]);

  return null;
}
