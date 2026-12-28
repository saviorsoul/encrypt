import { useState, useCallback } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import { encryptCommentWithMessageKey } from '@/crypto/commentCrypto.ts';
import { assertUploadedPrivateKeyMatchesKeyId } from '@/crypto/privateKeyMaterial.ts';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import {
  saveStoredComment,
  type StoredComment,
} from '@/services/db/storedComments.ts';
import { getStoredMessageById } from '@/services/db/storedMessages.ts';
import { canCommentOnParentMessage } from '@/crypto/manifestShare.ts';

type UseEncryptCommentOptions = {
  messageId: string;
  onCommentPosted?: (comment: StoredComment) => void;
};

export function useEncryptComment({
  messageId,
  onCommentPosted,
}: UseEncryptCommentOptions) {
  const keys = useKeysContext();
  const [commentText, setCommentText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // v10: the comment author is addressed by their v10 identity
  // (`senderIdentity` — ML-DSA-65 + ML-KEM-768 public keys).
  const senderIdentity = keys?.senderIdentity ?? null;
  const keysReady = Boolean(senderIdentity);

  const handlePost = useCallback(async () => {
    setError(null);

    if (!senderIdentity) {
      setError('Keys are not ready yet.');
      return;
    }

    const trimmed = commentText.trim();
    if (!trimmed) {
      setError('Enter a comment.');
      return;
    }

    setBusy(true);
    try {
      await withUploadedPrivateKey(async (material) => {
        assertUploadedPrivateKeyMatchesKeyId(
          material,
          senderIdentity.keyId,
          'Uploaded private key does not match your stored public key.',
        );
        const recipientKeyId = material.keyId;

        const parentMessage = await getStoredMessageById(messageId);
        if (!parentMessage) {
          throw new Error(`Message not found: ${messageId}`);
        }

        const canComment = await canCommentOnParentMessage(
          messageId,
          recipientKeyId,
        );
        if (!canComment) {
          throw new Error(
            'You cannot comment on this message — you are not the sender or a recipient.',
          );
        }

        // v10 comment v2: ML-KEM decapsulation of the author's own shard +
        // ML-DSA-65 signing (ADR 0024).
        const payload = await encryptCommentWithMessageKey(
          trimmed,
          messageId,
          parentMessage.payload,
          recipientKeyId,
          material.mlKemPrivateKey,
          senderIdentity.mlDsaPublicKey,
          material.mlDsaSignPrivateKey,
        );
        const savedComment = await saveStoredComment(messageId, payload);
        setCommentText('');
        onCommentPosted?.(savedComment);
      });
    } catch (e) {
      if (isPrivateKeyFileSelectionCancelled(e)) {
        return;
      }
      setError(e instanceof Error ? e.message : 'Failed to post comment.');
    } finally {
      setBusy(false);
    }
  }, [commentText, senderIdentity, messageId, onCommentPosted]);

  const keysLoading = Boolean(keys?.loading ?? true);

  return {
    keysLoading,
    keysReady,
    commentText,
    setCommentText,
    error,
    busy,
    handlePost,
  };
}
