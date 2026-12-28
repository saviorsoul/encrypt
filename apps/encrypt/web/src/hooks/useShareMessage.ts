import { useCallback, useMemo, useState } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import { assertUploadedPrivateKeyMatchesKeyId } from '@/crypto/privateKeyMaterial.ts';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import {
  buildManifestShare,
  getCommentThreadMessageId,
  recipientHasAccessToParentMessage,
} from '@/crypto/manifestShare.ts';
import type { ManifestRecipientKeys } from '@/crypto/manifestEncrypt.ts';
import {
  assembleShareCopyPayloadJson,
  shareExportFilename,
} from '@/crypto/exportFeedMessage.ts';
import {
  getStoredMessageById,
  type StoredMessage,
} from '@/services/db/storedMessages.ts';
import type { StoredShare } from '@/services/db/storedShares.ts';
import { saveStoredShare } from '@/services/db/storedShares.ts';
import { downloadTextFile } from '@/utils/downloadJson.ts';

type UseShareMessageOptions = {
  sourceMessage: StoredMessage | null;
  recipients: ManifestRecipientKeys[];
  recipientsLoading?: boolean;
  onShareCreated?: (shareDelivery: StoredShare) => void;
  onExported?: () => void;
};

type ShareDeliveryPayload = {
  shareCoreJson: string;
  keyManifest: Awaited<ReturnType<typeof buildManifestShare>>['keyManifest'];
  parentMessageId: string;
  parentCoreJson: string;
};

export function useShareMessage({
  sourceMessage,
  recipients,
  recipientsLoading = false,
  onShareCreated,
  onExported,
}: UseShareMessageOptions) {
  const keys = useKeysContext();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'share' | 'export' | null>(null);

  const parentMessageId = sourceMessage
    ? getCommentThreadMessageId(sourceMessage)
    : null;

  const keysReady = useMemo(
    () =>
      Boolean(
        keys?.senderIdentity &&
        !recipientsLoading &&
        recipients.length > 0 &&
        recipients.every(
          (recipient) => recipient.mlKemPublicKey && recipient.keyId,
        ),
      ),
    [keys?.senderIdentity, recipients, recipientsLoading],
  );

  const buildShareDelivery = useCallback(
    async (
      selectedRecipients: ManifestRecipientKeys[],
      { forExport }: { forExport: boolean },
    ): Promise<ShareDeliveryPayload | null> => {
      setError(null);

      if (!sourceMessage || !parentMessageId) {
        setError('Message is not ready to share.');
        return null;
      }

      const senderIdentity = keys?.senderIdentity;
      if (!senderIdentity) {
        setError('Keys are not ready yet.');
        return null;
      }

      if (selectedRecipients.length === 0) {
        setError('Select at least one recipient.');
        return null;
      }

      return withUploadedPrivateKey(async (material) => {
        assertUploadedPrivateKeyMatchesKeyId(
          material,
          senderIdentity.keyId,
          'Uploaded private key does not match your stored public key.',
        );

        const parentMessage = await getStoredMessageById(parentMessageId);
        if (!parentMessage) {
          throw new Error('Parent message not found.');
        }

        const filteredRecipients: ManifestRecipientKeys[] = [];
        for (const recipient of selectedRecipients) {
          if (
            !forExport &&
            (await recipientHasAccessToParentMessage(
              parentMessageId,
              recipient.keyId,
            ))
          ) {
            continue;
          }
          filteredRecipients.push(recipient);
        }

        if (filteredRecipients.length === 0) {
          throw new Error(
            forExport
              ? 'Select at least one recipient.'
              : 'Selected recipients already have access to this message.',
          );
        }

        // v10 share v2: the sharer's v10 identity + ML-KEM/ML-DSA secret keys
        // replace the v9 ECDH key + ES256 signing key (ADR 0024).
        const { shareCoreJson, keyManifest } = await buildManifestShare(
          parentMessageId,
          senderIdentity,
          material.mlKemPrivateKey,
          material.mlDsaSignPrivateKey,
          filteredRecipients,
        );

        return {
          shareCoreJson,
          keyManifest,
          parentMessageId,
          parentCoreJson: parentMessage.payload,
        };
      });
    },
    [sourceMessage, parentMessageId, keys],
  );

  const handleShare = useCallback(
    async (selectedRecipients: ManifestRecipientKeys[]) => {
      setBusy(true);
      setBusyAction('share');
      try {
        const delivery = await buildShareDelivery(selectedRecipients, {
          forExport: false,
        });
        if (!delivery) {
          return;
        }

        const savedShare = await saveStoredShare(
          delivery.shareCoreJson,
          delivery.keyManifest,
          delivery.parentMessageId,
        );
        onShareCreated?.(savedShare);
      } catch (e) {
        if (isPrivateKeyFileSelectionCancelled(e)) {
          return;
        }
        setError(e instanceof Error ? e.message : 'Failed to share message.');
      } finally {
        setBusy(false);
        setBusyAction(null);
      }
    },
    [buildShareDelivery, onShareCreated],
  );

  const handleExportFile = useCallback(
    async (selectedRecipients: ManifestRecipientKeys[]) => {
      setBusy(true);
      setBusyAction('export');
      try {
        const delivery = await buildShareDelivery(selectedRecipients, {
          forExport: true,
        });
        if (!delivery) {
          return;
        }

        const payloadJson = assembleShareCopyPayloadJson({
          messageId: crypto.randomUUID(),
          shareCoreJson: delivery.shareCoreJson,
          keyManifest: delivery.keyManifest,
          parentCoreJson: delivery.parentCoreJson,
        });
        const filename = shareExportFilename();

        void downloadTextFile(payloadJson, filename);
        window.setTimeout(() => onExported?.(), 0);
      } catch (e) {
        if (isPrivateKeyFileSelectionCancelled(e)) {
          return;
        }
        setError(e instanceof Error ? e.message : 'Failed to export message.');
      } finally {
        setBusy(false);
        setBusyAction(null);
      }
    },
    [buildShareDelivery, onExported],
  );

  return {
    keysReady,
    keysLoading: Boolean(keys?.loading ?? true),
    parentMessageId,
    error,
    busy,
    busyAction,
    handleShare,
    handleExportFile,
  };
}
