import { useCallback, useState } from 'react';
import { downloadJsonFile } from '@encrypt/core/utils/downloadJson';
import { privateKeyDownloadFilename } from '@encrypt/core/utils/privateKeyFilename';
import {
  generateMlDsa65KeyPair,
  mlDsaPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  generateMlKem768KeyPair,
  mlKemPublicKeyToBase64,
} from '@encrypt/core/crypto/pq/pqMlKem';
import {
  createPrivateKeyEnvelope,
  type PrivateKeyEnvelope,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { importUploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import { registerFeedLabRecipient } from '@lab/lib/registerFeedLabRecipient.ts';

export function useBackendGenerateUser(
  onRegistered?: (input: { keyId: string; username: string }) => void,
  options?: {
    adoptSession?: boolean;
    adoptPrivateKeyEnvelope?: (
      envelope: PrivateKeyEnvelope,
    ) => Promise<unknown>;
  },
) {
  const adoptSession = options?.adoptSession;
  const adoptPrivateKeyEnvelope = options?.adoptPrivateKeyEnvelope;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [lastKeyId, setLastKeyId] = useState<string | null>(null);
  const [lastUsername, setLastUsername] = useState<string | null>(null);

  const generateUser = useCallback(
    async (username: string): Promise<string | null> => {
      setError(null);
      setInfo(null);
      setLastKeyId(null);
      setLastUsername(null);

      const trimmedName = username.trim();
      if (!trimmedName) {
        setError('Enter a recipient name.');
        return null;
      }

      setBusy(true);
      try {
        const mlDsaKeyPair = generateMlDsa65KeyPair();
        const mlKemKeyPair = generateMlKem768KeyPair();
        const envelope = createPrivateKeyEnvelope({
          mlDsaPrivateKey: mlDsaKeyPair.mlDsaPrivateKey,
          mlKemPrivateKey: mlKemKeyPair.mlKemPrivateKey,
        });
        const material = importUploadedPrivateKeyMaterial(envelope);

        const result = await registerFeedLabRecipient(
          material.keyId,
          trimmedName,
          {
            keyId: material.keyId,
            mlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
            mlKemPublicKey: mlKemPublicKeyToBase64(
              material.senderMlKemPublicKey,
            ),
          },
        );

        if (result.status === 'error') {
          setError(result.message);
          return null;
        }

        if (result.status === 'already_saved') {
          setInfo(
            `User is already saved as a recipient as "${result.username}".`,
          );
          return result.keyId;
        }

        void downloadJsonFile(
          envelope,
          privateKeyDownloadFilename(trimmedName),
        );

        if (adoptSession && adoptPrivateKeyEnvelope) {
          await adoptPrivateKeyEnvelope(envelope);
        }

        setLastKeyId(result.keyId);
        setLastUsername(trimmedName);
        onRegistered?.(result.user);
        return result.keyId;
      } catch (e) {
        setError(
          e instanceof Error ? e.message : 'Failed to generate recipient keys.',
        );
        return null;
      } finally {
        setBusy(false);
      }
    },
    [onRegistered, adoptSession, adoptPrivateKeyEnvelope],
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const clearInfo = useCallback(() => {
    setInfo(null);
  }, []);

  const clearLastKeyId = useCallback(() => {
    setLastKeyId(null);
    setLastUsername(null);
  }, []);

  return {
    busy,
    error,
    info,
    lastKeyId,
    lastUsername,
    generateUser,
    clearError,
    clearInfo,
    clearLastKeyId,
  };
}
