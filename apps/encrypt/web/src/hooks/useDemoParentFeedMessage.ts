import { useEffect, useState } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import {
  loadDemoParentFeedMessage,
  type DemoParentFeedMessage,
} from '@/crypto/demoFeedCommentPoC.ts';

export function useDemoParentFeedMessage() {
  const keys = useKeysContext();
  const [demo, setDemo] = useState<DemoParentFeedMessage | null>(null);
  const [error, setError] = useState<string | null>(null);

  // v10: the demo post is addressed to the user's ML-KEM public key, keyed by
  // their ML-DSA-65 thumbprint (`senderIdentity`).
  const senderIdentity = keys?.senderIdentity ?? null;
  const keysReady = Boolean(senderIdentity);
  const loading =
    Boolean(keys?.loading ?? true) ||
    (keysReady && demo === null && error === null);

  useEffect(() => {
    if (!senderIdentity) {
      return;
    }

    let cancelled = false;

    loadDemoParentFeedMessage({
      keyId: senderIdentity.keyId,
      mlKemPublicKey: senderIdentity.mlKemPublicKey,
    })
      .then((next) => {
        if (!cancelled) {
          setDemo(next);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setDemo(null);
          setError(
            e instanceof Error
              ? e.message
              : 'Failed to prepare demo feed post.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [senderIdentity, keysReady]);

  return { demo, loading, error, keysReady };
}
