import { useShareMessageHistory } from '@encrypt/ui/useShareMessageHistory';
import { useFeedApi } from '@feednt/providers/FeedApiProvider.tsx';
import { useBackendShare } from '@feednt/hooks/useBackendShare.ts';
import type { useFeedntPrivateKey } from '@feednt/hooks/useFeedntPrivateKey.ts';

type KeysSession = ReturnType<typeof useFeedntPrivateKey>;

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
