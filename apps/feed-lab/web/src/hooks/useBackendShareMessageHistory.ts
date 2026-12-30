import { useShareMessageHistory } from '@encrypt/ui/useShareMessageHistory';
import { useFeedApi } from '@lab/providers/FeedApiProvider.tsx';
import { useBackendShare } from '@lab/hooks/useBackendShare.ts';
import type { usePrivateKeySession } from '@lab/hooks/usePrivateKeySession.ts';

type KeysSession = ReturnType<typeof usePrivateKeySession>;

export function useBackendShareMessageHistory(
  keys: KeysSession,
  expectedKeyId: string | null,
) {
  const api = useFeedApi();
  const { shareMessagesBatch } = useBackendShare(keys, expectedKeyId);

  return useShareMessageHistory({
    api,
    shareMessagesBatch,
    keys,
  });
}
