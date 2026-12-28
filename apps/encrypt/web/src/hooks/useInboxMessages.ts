import { useCallback, useEffect, useState } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import {
  listStoredMessagesForRecipientKeyId,
  getStoredMessageById,
  type StoredFeedDelivery,
  type StoredMessage,
} from '@/services/db/storedMessages.ts';
import { hasMessageKeyManifestShard } from '@/services/db/storedMessageKeyManifest.ts';
import { filterFeedInboxMessages } from '@/utils/feedInboxVisibility.ts';
import { isShareDelivery } from '@/crypto/manifestShare.ts';

export type InboxMessage = StoredMessage;

export function useInboxMessages() {
  const keys = useKeysContext();
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recipientKeyId, setRecipientKeyId] = useState<string | null>(null);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [prevRecipientKeyId, setPrevRecipientKeyId] = useState<
    string | null | undefined
  >(undefined);

  // v10: the inbox address is the sender's ML-DSA-65 keyId directly (a stable
  // string) — replaces the v9 async ECDH JWK thumbprint derivation.
  const senderKeyId = keys?.senderIdentity?.keyId ?? null;

  if (senderKeyId !== prevRecipientKeyId) {
    setPrevRecipientKeyId(senderKeyId);
    setRecipientKeyId(senderKeyId);
    if (!senderKeyId) {
      setMessages([]);
      setLoading(false);
      setHasLoadedOnce(false);
    } else {
      setError(null);
      if (!hasLoadedOnce) {
        setLoading(true);
      }
    }
  }

  if (recipientKeyId !== prevRecipientKeyId) {
    setPrevRecipientKeyId(recipientKeyId);
    if (!recipientKeyId) {
      setMessages([]);
      setLoading(false);
      setHasLoadedOnce(false);
    } else {
      setError(null);
      if (!hasLoadedOnce) {
        setLoading(true);
      }
    }
  }

  useEffect(() => {
    if (!recipientKeyId) {
      return;
    }

    const keyId = recipientKeyId;
    let cancelled = false;

    async function loadInboxFromStore() {
      try {
        const storedMessages = filterFeedInboxMessages(
          await listStoredMessagesForRecipientKeyId(keyId),
        );
        if (cancelled) {
          return;
        }
        setMessages(storedMessages);
        setHasLoadedOnce(true);
      } catch (e) {
        if (cancelled) {
          return;
        }
        setError(e instanceof Error ? e.message : 'Failed to load messages.');
        setMessages([]);
        setHasLoadedOnce(false);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadInboxFromStore();

    return () => {
      cancelled = true;
    };
  }, [recipientKeyId]);

  const loadInbox = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      if (!recipientKeyId) {
        setMessages([]);
        setLoading(false);
        setHasLoadedOnce(false);
        return;
      }

      if (!silent) {
        setLoading(true);
      }
      setError(null);

      try {
        const storedMessages = filterFeedInboxMessages(
          await listStoredMessagesForRecipientKeyId(recipientKeyId),
        );
        setMessages(storedMessages);
        setHasLoadedOnce(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load messages.');
        setMessages([]);
        setHasLoadedOnce(false);
      } finally {
        setLoading(false);
      }
    },
    [recipientKeyId],
  );

  const prependMessage = useCallback(
    async (delivery: StoredFeedDelivery) => {
      if (!recipientKeyId) {
        return;
      }

      if (!(await hasMessageKeyManifestShard(delivery.id, recipientKeyId))) {
        return;
      }

      const toMerge: StoredFeedDelivery[] = [delivery];
      if (isShareDelivery(delivery)) {
        const parent = await getStoredMessageById(delivery.messageId);
        if (parent) {
          toMerge.push(parent);
        }
      }

      const mergeIds = new Set(toMerge.map((row) => row.id));
      setMessages((prev) => {
        const merged = [
          ...toMerge,
          ...prev.filter((existing) => !mergeIds.has(existing.id)),
        ];
        return filterFeedInboxMessages(merged);
      });
    },
    [recipientKeyId],
  );

  return {
    messages,
    loading: loading || Boolean(keys?.loading),
    error,
    reload: loadInbox,
    prependMessage,
    recipientKeyId,
  };
}
