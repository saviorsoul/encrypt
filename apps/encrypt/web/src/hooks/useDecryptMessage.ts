import { useState, useCallback } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import { decryptMessageWithUploadedPrivateKey } from '@/crypto/messageDecrypt.ts';
import { isPrivateKeyFileSelectionCancelled } from '@/crypto/privateKeyFile.ts';
import { errorMessage } from '@/utils/errorMessage.ts';

export function useDecryptMessage(encryptedPayload: string) {
  const keys = useKeysContext();

  const decryptInput = encryptedPayload;
  const [decryptedText, setDecryptedText] = useState('');
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [decryptBusy, setDecryptBusy] = useState(false);

  // v10: the user's recipient address is their ML-DSA-65 thumbprint, carried
  // synchronously on `senderIdentity` (no async JWK thumbprint derivation).
  const userRecipientKeyId = keys?.senderIdentity?.keyId ?? null;

  const decryptUserKeysReady = Boolean(userRecipientKeyId);

  const handleDecrypt = useCallback(() => {
    if (!userRecipientKeyId) {
      setDecryptError('Your public key is not ready yet.');
      return;
    }

    setDecryptError(null);
    setDecryptedText('');

    const trimmed = decryptInput.trim();
    if (!trimmed) {
      setDecryptError(
        'No payload: generate encrypted text in the section above.',
      );
      return;
    }

    void (async () => {
      setDecryptBusy(true);
      try {
        const text = await decryptMessageWithUploadedPrivateKey(
          trimmed,
          userRecipientKeyId,
        );
        setDecryptedText(text);
      } catch (e) {
        if (isPrivateKeyFileSelectionCancelled(e)) {
          return;
        }
        setDecryptError(errorMessage(e, 'Decryption failed.'));
      } finally {
        setDecryptBusy(false);
      }
    })();
  }, [decryptInput, userRecipientKeyId]);

  const keysLoading = Boolean(keys?.loading ?? true);
  const decryptPayloadReady = Boolean(decryptInput.trim());

  return {
    keysLoading,
    decryptPayloadReady,
    decryptedText,
    decryptError,
    decryptBusy,
    decryptUserKeysReady,
    handleDecrypt,
  };
}
