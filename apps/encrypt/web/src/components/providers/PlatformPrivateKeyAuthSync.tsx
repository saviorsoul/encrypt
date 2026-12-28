import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth.ts';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import { isCapacitorApp } from '@/utils/isCapacitorApp.ts';

export function CapacitorPrivateKeyAuthSync() {
  const { user } = useAuth();
  const { senderIdentity } = useKeysContext();

  useEffect(() => {
    if (!isCapacitorApp()) {
      return;
    }

    // v10: the keyId is the ML-DSA-65 thumbprint carried on the identity —
    // synchronous, no JWK thumbprint derivation.
    const keyId = user && senderIdentity ? senderIdentity.keyId : null;

    window.capacitorBridge?.setAuthState({
      isLoggedIn: Boolean(user),
      keyId,
    });
  }, [senderIdentity, user]);

  return null;
}
