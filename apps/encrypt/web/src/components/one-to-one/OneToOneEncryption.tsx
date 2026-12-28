import React, { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import SendAndArchiveOutlinedIcon from '@mui/icons-material/SendAndArchiveOutlined';
import { EncryptMessageDialog } from '@/components/one-to-one/EncryptMessageDialog.tsx';
import { RecipientPickerDialogs } from '@/components/one-to-one/RecipientPickerDialogs.tsx';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import { useAuth } from '@/hooks/useAuth.ts';
import { usePublicKeyJwkInput } from '@/hooks/usePublicKeyJwkInput.ts';
import {
  encryptWithManifest,
  type ManifestRecipientKeys,
} from '@/crypto/manifestEncrypt.ts';
import { assertUploadedPrivateKeyMatchesKeyId } from '@/crypto/privateKeyMaterial.ts';
import {
  publicKeyMaterialToText,
  type PublicKeyMaterial,
} from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import {
  loadStoredPublicKeyMaterial,
  loadStoredPublicKeyMaterialByKeyId,
  publicKeyMaterialFromStoredRecord,
  saveStoredPublicKey,
  type StoredPublicKeyRecord,
} from '@/services/db/storedPublicKeys.ts';

function publicKeyMaterialTextFromRecord(
  record: StoredPublicKeyRecord,
): string {
  return publicKeyMaterialToText(publicKeyMaterialFromStoredRecord(record));
}
import { errorMessage } from '@/utils/errorMessage.ts';
import { isElectronApp } from '@/utils/isElectronApp.ts';
import {
  loadLastOneToOneRecipientUsername,
  resolveInitialOneToOneRecipientUsername,
  saveLastOneToOneRecipientUsername,
} from '@/utils/lastOneToOneRecipient.ts';
import { useStoredUsernames } from '@/hooks/useStoredUsernames.ts';
import type { OneToOneRecipientSelectRequest } from '@/utils/oneToOneRecipientSelect.ts';
import { CopiedToClipboardSnackbar } from '@/components/CopiedToClipboardSnackbar.tsx';
import { useCopiedToClipboardSnackbar } from '@/hooks/useCopiedToClipboardSnackbar.tsx';
import type {
  OneToOneThreadItem,
  PartyKeyIds,
  ThreadSide,
} from '@/types/oneToOne.ts';
import { OneToOneComposeSidePanel } from '@/components/one-to-one/OneToOneComposeSidePanel.tsx';

export type { OneToOneThreadItem, PartyKeyIds, ThreadSide };

type OneToOneEncryptionProps = {
  thread: OneToOneThreadItem[];
  threadLoading?: boolean;
  peerKeyIdToSelect?: string | null;
  onPeerKeyIdSelected?: () => void;
  recipientSelectRequest?: OneToOneRecipientSelectRequest | null;
  onRecipientSelectHandled?: () => void;
  /**
   * v10: the peer needs a display name; carries their full public key
   * material (v9 passed a single ECDH `JsonWebKey`).
   * Proposal: rename the prop to `onPeerNeedsNameWithMaterial`.
   */
  onPeerNeedsName?: (peer: {
    keyId: string;
    material: PublicKeyMaterial;
  }) => void;
  onEncryptedMessage: (
    item: OneToOneThreadItem,
    side: ThreadSide,
    decryptedText: string,
  ) => Promise<void>;
  onImportMessage: () => void;
  importBusy?: boolean;
  onPartyKeyIdsChange: (keyIds: PartyKeyIds) => void;
  onPeerLabelChange?: (label: string) => void;
  threadActions?: React.ReactNode;
};

export function OneToOneEncryption({
  thread,
  threadLoading = false,
  peerKeyIdToSelect = null,
  onPeerKeyIdSelected,
  recipientSelectRequest = null,
  onRecipientSelectHandled,
  onPeerNeedsName,
  onEncryptedMessage,
  onImportMessage,
  importBusy = false,
  onPartyKeyIdsChange,
  onPeerLabelChange,
  threadActions,
}: OneToOneEncryptionProps) {
  const { user } = useAuth();
  const keys = useKeysContext();
  const { copyAndNotify, snackbarProps } = useCopiedToClipboardSnackbar();

  const senderTitle = user?.username ?? 'Sender';

  const [senderJwkText, setSenderJwkText] = useState('');
  const [recipientJwkText, setRecipientJwkText] = useState('');
  const [senderJwkPrefilled, setSenderJwkPrefilled] = useState(false);
  const [senderEncryptError, setSenderEncryptError] = useState<string | null>(
    null,
  );
  const [recipientPanelError, setRecipientPanelError] = useState<string | null>(
    null,
  );
  const [senderEncryptBusy, setSenderEncryptBusy] = useState(false);
  const [encryptDialogOpen, setEncryptDialogOpen] = useState(false);

  // v10: the sender's paste-ready material (public keys + signed binding
  // credential) comes from the keys context — no re-signing at render time.
  const senderPublicKeyMaterialText = keys?.senderMaterial
    ? publicKeyMaterialToText(keys.senderMaterial)
    : '';

  const senderJwkTextForInput = isElectronApp()
    ? senderPublicKeyMaterialText
    : senderJwkText;

  const senderKeys = usePublicKeyJwkInput(senderJwkTextForInput);
  const recipientKeys = usePublicKeyJwkInput(recipientJwkText);
  const {
    usernames: storedUsernames,
    loading: storedUsersLoading,
    error: storedUsersError,
  } = useStoredUsernames();

  const [selectedStoredUsername, setSelectedStoredUsername] = useState<
    string | null
  >(() => resolveInitialOneToOneRecipientUsername(user?.username));
  // The localStorage last-recipient map survives IndexedDB migrations, so the
  // initial selection can point at a recipient whose key was archived and no
  // longer exists on this device. That cannot be validated until the stored
  // usernames load, so the selection is trusted while loading; once loaded, a
  // selection with no stored key is treated as absent so the panel never shows
  // a ghost recipient that cannot be messaged.
  const effectiveSelectedUsername =
    selectedStoredUsername !== null &&
    !storedUsersLoading &&
    !storedUsernames.includes(selectedStoredUsername)
      ? null
      : selectedStoredUsername;
  const recipientTitle = effectiveSelectedUsername ?? 'Recipient';
  const [storedUserLoading, setStoredUserLoading] = useState(false);
  const [recipientDialogOpen, setRecipientDialogOpen] = useState(false);
  const [recipientPickerBusy, setRecipientPickerBusy] = useState(false);
  const lastRecipientRestoredForUserRef = useRef<string | null>(null);

  const bothKeysValid = senderKeys.isValid && recipientKeys.isValid;
  const publicKeySectionCollapsed = thread.length > 0 || threadLoading;
  const importActionEnabled = !importBusy;
  const encryptActionEnabled =
    senderKeys.isValid &&
    !senderKeys.importing &&
    !senderEncryptBusy &&
    bothKeysValid;

  if (!isElectronApp() && keys?.senderIdentity && !senderJwkPrefilled) {
    setSenderJwkText(senderPublicKeyMaterialText);
    setSenderJwkPrefilled(true);
  }

  useEffect(() => {
    onPartyKeyIdsChange({
      senderKeyId: senderKeys.keyId,
      recipientKeyId: recipientKeys.keyId,
    });
  }, [senderKeys.keyId, recipientKeys.keyId, onPartyKeyIdsChange]);

  useEffect(() => {
    const loggedInUsername = user?.username;
    if (!loggedInUsername || !selectedStoredUsername) {
      return;
    }
    saveLastOneToOneRecipientUsername(loggedInUsername, selectedStoredUsername);
  }, [user?.username, selectedStoredUsername]);

  useEffect(() => {
    if (!peerKeyIdToSelect) {
      return;
    }

    let cancelled = false;

    void (async () => {
      setRecipientPanelError(null);
      setStoredUserLoading(true);

      try {
        const material =
          await loadStoredPublicKeyMaterialByKeyId(peerKeyIdToSelect);
        if (cancelled) {
          return;
        }

        // v10: the peer's public key material only comes from the local user
        // directory — manifests no longer embed it (decision D2), so there is
        // no "recover from stored thread" fallback like the v9 JWK path.
        if (!material) {
          throw new Error(
            'Recipient public key is not in your directory. Add it via the recipient manager first.',
          );
        }

        if (!material.username) {
          onPeerNeedsName?.({
            keyId: peerKeyIdToSelect,
            material: publicKeyMaterialFromStoredRecord(material),
          });
          onPeerKeyIdSelected?.();
          return;
        }

        const username = material.username;
        setSelectedStoredUsername(username);
        onPeerLabelChange?.(username);
        setRecipientJwkText(publicKeyMaterialTextFromRecord(material));
        onPeerKeyIdSelected?.();
      } catch (e) {
        if (!cancelled) {
          setRecipientPanelError(
            errorMessage(e, 'Failed to load recipient public key.'),
          );
        }
      } finally {
        if (!cancelled) {
          setStoredUserLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    peerKeyIdToSelect,
    onPeerKeyIdSelected,
    onPeerNeedsName,
    onPeerLabelChange,
  ]);

  const handleSelectStoredUser = useCallback(
    async (username: string | null) => {
      setSelectedStoredUsername(username);
      setRecipientPanelError(null);
      onPeerLabelChange?.(username ?? 'Recipient');

      if (!username) {
        return;
      }

      setStoredUserLoading(true);
      try {
        const material = await loadStoredPublicKeyMaterial(username);
        if (!material) {
          throw new Error(`No public key found for ${username}.`);
        }

        setRecipientJwkText(publicKeyMaterialTextFromRecord(material));
      } catch (e) {
        setRecipientPanelError(
          errorMessage(e, 'Failed to load stored user public key.'),
        );
      } finally {
        setStoredUserLoading(false);
      }
    },
    [onPeerLabelChange],
  );

  useEffect(() => {
    if (!recipientSelectRequest) {
      return;
    }

    const { username } = recipientSelectRequest;
    let cancelled = false;

    void (async () => {
      await handleSelectStoredUser(username);
      if (!cancelled) {
        onRecipientSelectHandled?.();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    handleSelectStoredUser,
    onRecipientSelectHandled,
    recipientSelectRequest,
  ]);

  useEffect(() => {
    const loggedInUsername = user?.username;
    if (
      !loggedInUsername ||
      peerKeyIdToSelect ||
      storedUsersLoading ||
      lastRecipientRestoredForUserRef.current === loggedInUsername
    ) {
      return;
    }

    const savedRecipientUsername =
      loadLastOneToOneRecipientUsername(loggedInUsername);
    lastRecipientRestoredForUserRef.current = loggedInUsername;
    if (
      !savedRecipientUsername ||
      !storedUsernames.includes(savedRecipientUsername)
    ) {
      return;
    }

    let cancelled = false;

    void (async () => {
      setRecipientPanelError(null);
      setStoredUserLoading(true);

      try {
        const material = await loadStoredPublicKeyMaterial(
          savedRecipientUsername,
        );
        if (cancelled) {
          return;
        }
        if (!material) {
          throw new Error(`No public key found for ${savedRecipientUsername}.`);
        }

        setSelectedStoredUsername(savedRecipientUsername);
        setRecipientJwkText(publicKeyMaterialTextFromRecord(material));
      } catch (e) {
        if (!cancelled) {
          setRecipientPanelError(
            errorMessage(e, 'Failed to load stored user public key.'),
          );
        }
      } finally {
        if (!cancelled) {
          setStoredUserLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.username, peerKeyIdToSelect, storedUsersLoading, storedUsernames]);

  const handleOpenEncryptDialog = useCallback(() => {
    setSenderEncryptError(null);
    setEncryptDialogOpen(true);
  }, []);

  const handleCloseEncryptDialog = useCallback(() => {
    if (senderEncryptBusy) {
      return;
    }
    setEncryptDialogOpen(false);
  }, [senderEncryptBusy]);

  const handleEncryptAs = useCallback(
    async (messageText: string): Promise<boolean> => {
      const side: ThreadSide = 'sender';
      const setError = setSenderEncryptError;
      const setBusy = setSenderEncryptBusy;

      const encryptorKeys = senderKeys;
      const peerKeys = recipientKeys;
      const roleLabel = senderTitle;
      const peerLabel = recipientTitle;

      setError(null);

      if (isElectronApp() && (!user?.username || !keys?.senderIdentity)) {
        setError('Sign in and wait for your public key to load.');
        return false;
      }

      if (!bothKeysValid) {
        setError('Both sender and recipient need valid public keys.');
        return false;
      }
      if (!encryptorKeys.mlDsaPublicKey || !encryptorKeys.keyId) {
        setError(`${roleLabel} public key is not ready.`);
        return false;
      }
      if (!peerKeys.mlKemPublicKey || !peerKeys.keyId) {
        setError(`${peerLabel} public key is not ready.`);
        return false;
      }

      const encryptorKeyId = encryptorKeys.keyId;
      // v10 sender identity: ML-DSA-65 signing key + ML-KEM-768 agreement key
      // (replaces the v9 ECDH `publicKey` CryptoKey).
      const encryptorIdentity = {
        keyId: encryptorKeyId,
        mlDsaPublicKey: encryptorKeys.mlDsaPublicKey,
        mlKemPublicKey: encryptorKeys.mlKemPublicKey,
      };

      const plaintext = messageText.trim();
      if (!plaintext) {
        setError('Enter a message to encrypt.');
        return false;
      }

      const recipients: ManifestRecipientKeys[] = [
        {
          keyId: peerKeys.keyId,
          mlKemPublicKey: peerKeys.mlKemPublicKey,
        },
      ];

      setBusy(true);
      try {
        await withUploadedPrivateKey(async (material) => {
          assertUploadedPrivateKeyMatchesKeyId(
            material,
            encryptorKeyId,
            `Uploaded private key does not match the ${roleLabel} public key.`,
          );

          const payload = await encryptWithManifest(
            plaintext,
            recipients,
            encryptorIdentity,
            material.mlDsaSignPrivateKey,
          );
          const peerMaterial = recipientKeys.material;
          if (peerKeys.mlDsaPublicKey && peerKeys.keyId && peerMaterial) {
            // v10: re-save the peer record with its owner-signed binding
            // credential (carried by the exchanged material) so the stored
            // record keeps passing load-time verification.
            await saveStoredPublicKey(
              peerMaterial.keyId,
              peerKeys.mlDsaPublicKey,
              peerKeys.mlKemPublicKey,
              peerMaterial.bindingCredential,
            );
          }
          const encryptedAt = Date.now();
          await onEncryptedMessage(
            {
              id: crypto.randomUUID(),
              createdAt: encryptedAt,
              encryptedAt,
              side,
              encryptedPayload: payload,
            },
            side,
            plaintext,
          );
          await copyAndNotify(payload);
        });
        return true;
      } catch (e) {
        if (isPrivateKeyFileSelectionCancelled(e)) {
          return false;
        }
        setError(errorMessage(e, 'Encryption failed.'));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [
      bothKeysValid,
      senderKeys,
      recipientKeys,
      senderTitle,
      recipientTitle,
      user?.username,
      keys?.senderIdentity,
      onEncryptedMessage,
      copyAndNotify,
    ],
  );

  const handleEncryptFromDialog = useCallback(
    async (message: string) => {
      const success = await handleEncryptAs(message);
      if (success) {
        setEncryptDialogOpen(false);
      }
    },
    [handleEncryptAs],
  );

  if (keys?.loading) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 2 }}>
        <CircularProgress size={24} />
        <Typography variant="body2" color="text.secondary">
          Loading keys…
        </Typography>
      </Box>
    );
  }

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'stretch',
        }}
      >
        <OneToOneComposeSidePanel
          title={recipientTitle}
          titleOnRight
          titleAction={
            <Chip
              label="Change recipient"
              size="small"
              variant="outlined"
              clickable
              disabled={storedUsersLoading || recipientPickerBusy}
              onClick={() => setRecipientDialogOpen(true)}
            />
          }
          publicKeyJwkText={recipientJwkText}
          jwkError={recipientKeys.jwkError}
          jwkImporting={recipientKeys.importing}
          keysValid={recipientKeys.isValid}
          bothKeysValid={bothKeysValid}
          actionError={recipientPanelError ?? storedUsersError}
          actionBusy={importBusy}
          primaryActionMode="import"
          onPrimaryAction={onImportMessage}
          publicKeySectionCollapsed={publicKeySectionCollapsed}
        />

        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            alignSelf: 'stretch',
            position: 'relative',
            px: 1.5,
          }}
        >
          <Divider orientation="vertical" flexItem sx={{ height: '100%' }} />
        </Box>
        <Divider />

        <OneToOneComposeSidePanel
          title={senderTitle}
          titleAction={
            <Chip
              label="Logged in user"
              size="small"
              variant="outlined"
              disabled
            />
          }
          publicKeyJwkText={senderJwkTextForInput}
          jwkError={senderKeys.jwkError}
          jwkImporting={senderKeys.importing}
          keysValid={senderKeys.isValid}
          bothKeysValid={bothKeysValid}
          actionError={senderEncryptError}
          actionBusy={senderEncryptBusy}
          onPrimaryAction={handleOpenEncryptDialog}
          publicKeySectionCollapsed={publicKeySectionCollapsed}
        />
      </Box>

      <Divider>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          {publicKeySectionCollapsed && (
            <Tooltip title="Import message">
              <span>
                <IconButton
                  size="small"
                  aria-label="Import message"
                  disabled={!importActionEnabled}
                  onClick={onImportMessage}
                >
                  <CloudDownloadOutlinedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          )}
          {threadActions}
          {publicKeySectionCollapsed && (
            <Tooltip title="Encrypt message">
              <span>
                <IconButton
                  size="small"
                  aria-label="Encrypt message"
                  disabled={!encryptActionEnabled}
                  onClick={handleOpenEncryptDialog}
                >
                  <SendAndArchiveOutlinedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          )}
        </Box>
      </Divider>

      <RecipientPickerDialogs
        open={recipientDialogOpen}
        onClose={() => setRecipientDialogOpen(false)}
        selectedUsername={effectiveSelectedUsername}
        loadingSelection={storedUserLoading}
        onRecipientChosen={handleSelectStoredUser}
        onBusyChange={setRecipientPickerBusy}
      />

      <EncryptMessageDialog
        open={encryptDialogOpen}
        roleLabel={senderTitle}
        encrypting={senderEncryptBusy}
        error={senderEncryptError}
        onClose={handleCloseEncryptDialog}
        onMessageChange={() => setSenderEncryptError(null)}
        onEncrypt={(message) => void handleEncryptFromDialog(message)}
      />
      <CopiedToClipboardSnackbar {...snackbarProps} />
    </>
  );
}
