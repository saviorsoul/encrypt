import { useState, useCallback, useMemo } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import {
  encryptWithManifest,
  type ManifestRecipientKeys,
} from '@/crypto/manifestEncrypt.ts';
import { assertUploadedPrivateKeyMatchesKeyId } from '@/crypto/privateKeyMaterial.ts';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import {
  saveStoredMessage,
  type StoredMessage,
} from '@/services/db/storedMessages.ts';

type UseEncryptManifestOptions = {
  recipients: ManifestRecipientKeys[];
  recipientsLoading?: boolean;
  onMessageSent?: (message: StoredMessage) => void;
  onEncryptSuccess?: (payload: string) => void;
};

export function useEncryptManifest({
  recipients,
  recipientsLoading = false,
  onMessageSent,
  onEncryptSuccess,
}: UseEncryptManifestOptions) {
  const keys = useKeysContext();
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const keysReady = useMemo(
    () =>
      Boolean(
        keys?.senderIdentity &&
        !recipientsLoading &&
        recipients.length > 0 &&
        recipients.every((r) => r.mlKemPublicKey && r.keyId),
      ),
    [keys?.senderIdentity, recipients, recipientsLoading],
  );

  const handleSend = useCallback(async () => {
    setError(null);

    const senderIdentity = keys?.senderIdentity;
    if (!senderIdentity) {
      setError('Keys are not ready yet.');
      return;
    }

    if (recipients.length === 0) {
      setError('Select at least one recipient.');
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

        // v10: sender = v10 identity (ML-DSA-65 + ML-KEM-768 public keys);
        // signing key = ML-DSA-65 secret key bytes.
        const payload = await encryptWithManifest(
          message,
          recipients,
          senderIdentity,
          material.mlDsaSignPrivateKey,
        );
        const savedMessage = await saveStoredMessage(payload);
        setMessage('');
        onMessageSent?.(savedMessage);
        onEncryptSuccess?.(payload);
      });
    } catch (e) {
      if (isPrivateKeyFileSelectionCancelled(e)) {
        return;
      }
      setError(e instanceof Error ? e.message : 'Failed to send message.');
    } finally {
      setBusy(false);
    }
  }, [keys, message, recipients, onMessageSent, onEncryptSuccess]);

  const keysLoading = Boolean(keys?.loading ?? true);

  return {
    keysLoading,
    keysReady,
    message,
    setMessage,
    error,
    busy,
    handleSend,
  };
}
