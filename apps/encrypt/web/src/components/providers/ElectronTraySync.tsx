import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth.ts';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import { useStoredUsernames } from '@/hooks/useStoredUsernames.ts';
import { publicKeyMaterialToText } from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';

export function ElectronTraySync() {
  const { user } = useAuth();
  const { senderIdentity, senderMaterial, loading } = useKeysContext();
  const { usernames, loading: loadingRecipients } = useStoredUsernames();

  const canExportPublicKey = Boolean(user && senderIdentity && !loading);
  const publicKeyMaterial = senderMaterial;

  const publicKeyText = useMemo(() => {
    if (!canExportPublicKey || !publicKeyMaterial) {
      return null;
    }

    return publicKeyMaterialToText(publicKeyMaterial);
  }, [canExportPublicKey, publicKeyMaterial]);

  const copyTrayPublicKeyRef = useRef<() => Promise<void>>(async () => {});

  const copyTrayPublicKey = useCallback(async () => {
    if (!canExportPublicKey || !publicKeyMaterial) {
      return;
    }

    const text = publicKeyMaterialToText(publicKeyMaterial);

    try {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        await window.electron?.writeTextToClipboard(text);
      }
      await window.electron?.flashTraySuccess();
    } catch (caught) {
      console.error('Failed to copy public key from tray.', caught);
    }
  }, [canExportPublicKey, publicKeyMaterial]);

  useEffect(() => {
    copyTrayPublicKeyRef.current = copyTrayPublicKey;
  }, [copyTrayPublicKey]);

  useEffect(() => {
    const unsubscribe = window.electron?.onTrayCopyPublicKey(() => {
      void copyTrayPublicKeyRef.current();
    });

    return () => {
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const keyId = user && senderIdentity ? senderIdentity.keyId : null;
      if (cancelled) {
        return;
      }

      window.electron?.setTrayAuthState({
        canExportPublicKey,
        publicKeyText,
        isLoggedIn: Boolean(user),
        keyId,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [canExportPublicKey, publicKeyText, senderIdentity, user]);

  useEffect(() => {
    window.electron?.setTrayRecipients({
      usernames: loadingRecipients ? [] : usernames,
    });
  }, [loadingRecipients, usernames]);

  return null;
}
