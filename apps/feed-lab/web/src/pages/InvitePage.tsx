import React, { useCallback, useEffect, useRef, useState } from 'react';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import {
  isInvitationTokenUuid,
  parseInvitationRoute,
} from '@encrypt/core/invite/invitationLink';
import { InvitationQrCodeDialog } from '@encrypt/ui/InvitationQrCodeDialog';
import { GdprConsentCheckbox } from '@encrypt/ui/GdprConsentCheckbox';
import { mlDsaPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlKemPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlKem';
import { useNavigate, useParams } from 'react-router-dom';
import { useFeedApi } from '@lab/providers/FeedApiProvider.tsx';
import { resolveDefaultInviteUsername } from '@lab/lib/defaultInviteUsername.ts';
import {
  registerFeedLabRecipient,
  isUserAlreadyExistsError,
} from '@lab/lib/registerFeedLabRecipient.ts';
import { useFeedLabSession } from '@lab/providers/FeedLabSessionProvider.tsx';
import { useBackendFriendInvitations } from '@lab/hooks/useBackendFriendInvitations.ts';
import { useBackendGenerateUser } from '@lab/hooks/useBackendGenerateUser.ts';
import {
  loadFeedLabUserByKeyId,
  loadFeedLabUserByUsername,
  saveFeedLabUser,
} from '@lab/services/db/storedUsers.ts';
import { clearFriendshipsCache } from '@lab/services/friendshipsCache.ts';
import { InviteSuccessView } from '@lab/components/InviteSuccessView.tsx';
import { useBackendShareMessageHistory } from '@lab/hooks/useBackendShareMessageHistory.ts';
import { loadFeedLabBridgePairing } from '@lab/crypto/systemAppPairingStorage.ts';
import { isFeedLabProtocolBridgeEnabled } from '@encrypt/core/feed/feedLabBridgeConfig';
import type { FriendInvitationPublic } from '@encrypt/core/api/feedApi';

const protocolBridgeEnabled = isFeedLabProtocolBridgeEnabled();

type InviteStep =
  | 'loading'
  | 'invalid'
  | 'used'
  | 'join'
  | 'accepting'
  | 'success';

type InviteSuccessVariant = 'accepted' | 'alreadyFriends';

function isAlreadyFriendsError(message: string): boolean {
  return message.toLowerCase().includes('already friends');
}

function isInvitationAlreadyUsedError(message: string): boolean {
  return message.toLowerCase().includes('already used');
}

async function validateInviterUsername(
  ownerKeyId: string | null,
  username: string,
  inviterKeyId: string,
): Promise<string | null> {
  const trimmed = username.trim();
  if (!trimmed || !ownerKeyId) {
    return null;
  }

  const existing = await loadFeedLabUserByUsername(ownerKeyId, trimmed);
  if (existing && existing.keyId !== inviterKeyId) {
    return `"${trimmed}" is already used. Choose another name.`;
  }

  return null;
}

function InvitePageShell({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        maxWidth: 600,
        width: '100%',
        mx: 'auto',
        px: 2,
        py: 3,
      }}
    >
      {children}
    </Box>
  );
}

export function InvitePage() {
  const { token: routeToken } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const api = useFeedApi();
  const { keys, feedLabUsers } = useFeedLabSession();
  const { addLocalUser, refresh: refreshFeedLabUsers } = feedLabUsers;

  const [step, setStep] = useState<InviteStep>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<FriendInvitationPublic | null>(
    null,
  );
  const [inviterName, setInviterName] = useState('');
  const [inviterNameError, setInviterNameError] = useState<string | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [successVariant, setSuccessVariant] =
    useState<InviteSuccessVariant>('accepted');
  const [inviteHistoryShared, setInviteHistoryShared] = useState(false);
  const inviteFlowFinishedRef = useRef(false);

  const friendshipsRefresh = useCallback(async () => {
    /* invite page only needs local user list updates */
  }, []);

  const friendInvitations = useBackendFriendInvitations(friendshipsRefresh);
  const shareMessageHistory = useBackendShareMessageHistory(keys, keys.keyId);
  const generateUser = useBackendGenerateUser((user) => {
    addLocalUser({ keyId: user.keyId, username: user.username });
  });
  const [keyPairGenerated, setKeyPairGenerated] = useState(false);
  const [pairBusy, setPairBusy] = useState(false);
  const [qrDialogOpen, setQrDialogOpen] = useState(false);
  const [gdprConsent, setGdprConsent] = useState(false);

  const inviterDisplayLabel =
    inviterName.trim() ||
    (invitation ? `${invitation.inviterKeyId.slice(0, 12)}…` : 'inviter');

  const handleShareHistoryWithInviter = useCallback(async () => {
    if (!invitation) {
      return;
    }

    shareMessageHistory.clearError();
    const shared = await shareMessageHistory.shareHistoryWithFriend({
      keyId: invitation.inviterKeyId,
      mlKemPublicKey: invitation.inviterMlKemPublicKey,
    });
    if (shared) {
      setInviteHistoryShared(true);
    }
  }, [invitation, shareMessageHistory]);

  useEffect(() => {
    if (inviteFlowFinishedRef.current) {
      return;
    }

    let cancelled = false;

    async function loadInvitation() {
      const route = parseInvitationRoute(`/invite/${routeToken ?? ''}`);
      if (!route || !routeToken || !isInvitationTokenUuid(route.token)) {
        setLoadError('This invitation ID is invalid.');
        setStep('invalid');
        return;
      }

      try {
        const row = await api.getFriendInvitation(route.token);
        if (cancelled || inviteFlowFinishedRef.current) {
          return;
        }
        setInvitation(row);
        setStep((current) => (current === 'loading' ? 'join' : current));
      } catch (e) {
        if (cancelled || inviteFlowFinishedRef.current) {
          return;
        }
        const message =
          e instanceof Error ? e.message : 'Could not load invitation.';
        if (message.toLowerCase().includes('already used')) {
          setStep('used');
          return;
        }
        setLoadError(message);
        setStep('invalid');
      }
    }

    void loadInvitation();

    return () => {
      cancelled = true;
    };
  }, [api, routeToken]);

  const publicKeyText = keys.mlDsaPublicKey ?? '';

  const inviterPublicKeyText = invitation?.inviterMlDsaPublicKey ?? '';

  const saveInviterLocally = useCallback(async () => {
    if (!invitation) {
      return;
    }

    const ownerKeyId =
      keys.keyId ?? (await keys.getPrivateKeyMaterial())?.keyId ?? null;
    if (!ownerKeyId) {
      return;
    }
    const inviterUsername =
      inviterName.trim() || `inviter-${invitation.inviterKeyId.slice(0, 8)}`;
    try {
      await saveFeedLabUser(
        ownerKeyId,
        inviterUsername,
        {
          keyId: invitation.inviterKeyId,
          mlDsaPublicKey: invitation.inviterMlDsaPublicKey,
          mlKemPublicKey: invitation.inviterMlKemPublicKey,
        },
        { acceptedInvitationToken: invitation.token },
      );
      addLocalUser({
        keyId: invitation.inviterKeyId,
        username: inviterUsername,
      });
      await refreshFeedLabUsers(ownerKeyId);
    } catch {
      /* local save is best-effort */
    }
  }, [addLocalUser, invitation, inviterName, keys, refreshFeedLabUsers]);

  const finishInviteSuccess = useCallback(
    async (variant: InviteSuccessVariant) => {
      await saveInviterLocally();
      inviteFlowFinishedRef.current = true;
      setSuccessVariant(variant);
      setStep('success');
    },
    [saveInviterLocally],
  );

  const acceptInvitationAsUser = useCallback(
    async (
      keyId: string,
      identity: { mlDsaPublicKey: string; mlKemPublicKey: string },
    ): Promise<void> => {
      if (!invitation) {
        return;
      }

      const inviterUsernameError = await validateInviterUsername(
        keyId,
        inviterName,
        invitation.inviterKeyId,
      );
      if (inviterUsernameError) {
        setInviterNameError(inviterUsernameError);
        return;
      }

      const existingLocal = await loadFeedLabUserByKeyId(keyId, keyId);
      setStep('accepting');

      try {
        const username =
          existingLocal?.username ??
          (await resolveDefaultInviteUsername(keyId));

        const registration = await registerFeedLabRecipient(
          keyId,
          username,
          {
            keyId,
            mlDsaPublicKey: identity.mlDsaPublicKey,
            mlKemPublicKey: identity.mlKemPublicKey,
          },
          {
            acceptedInvitationToken: invitation.token,
          },
        );
        if (registration.status === 'error') {
          throw new Error(registration.message);
        }

        if (registration.status === 'registered') {
          addLocalUser({
            keyId: registration.user.keyId,
            username: registration.user.username,
          });
        } else if (registration.status === 'already_saved') {
          addLocalUser({
            keyId: registration.keyId,
            username: registration.username,
          });
        }
        await refreshFeedLabUsers(keyId);

        const result = await api.acceptFriendInvitation(invitation.token);
        clearFriendshipsCache(keyId);
        await finishInviteSuccess(
          result.status === 'alreadyFriends' ? 'alreadyFriends' : 'accepted',
        );
      } catch (e) {
        const message =
          e instanceof Error ? e.message : 'Could not accept invitation.';

        if (
          isAlreadyFriendsError(message) ||
          isUserAlreadyExistsError(message) ||
          isInvitationAlreadyUsedError(message)
        ) {
          await finishInviteSuccess('alreadyFriends');
          return;
        }

        setAcceptError(message);
        setStep('join');
      }
    },
    [
      addLocalUser,
      api,
      finishInviteSuccess,
      invitation,
      inviterName,
      refreshFeedLabUsers,
    ],
  );

  const handleAcceptWithEncryptApp = useCallback(async () => {
    if (!invitation) {
      return;
    }

    keys.clearSessionError();
    setAcceptError(null);
    setInviterNameError(null);
    friendInvitations.clearError();
    setPairBusy(true);

    try {
      let keyId = keys.keyId;
      let mlDsaPublicKey = keys.mlDsaPublicKey;
      let mlKemPublicKey = keys.mlKemPublicKey;

      if (!keyId || !mlDsaPublicKey || !keys.isSystemAppSession) {
        const pairedKeyId = await keys.pairWithEncryptApp();
        if (!pairedKeyId) {
          return;
        }
        keyId = pairedKeyId;
        const pairing = loadFeedLabBridgePairing();
        mlDsaPublicKey = pairing?.mlDsaPublicKey ?? null;
        mlKemPublicKey = pairing?.mlKemPublicKey ?? null;
      }

      if (!mlDsaPublicKey || !mlKemPublicKey) {
        setAcceptError('Could not read your public keys from the Encrypt app.');
        return;
      }

      await acceptInvitationAsUser(keyId, { mlDsaPublicKey, mlKemPublicKey });
    } finally {
      setPairBusy(false);
    }
  }, [acceptInvitationAsUser, friendInvitations, invitation, keys]);

  const handleImportPrivateKey = useCallback(async () => {
    if (!invitation) {
      return;
    }

    keys.clearSessionError();
    setAcceptError(null);
    setInviterNameError(null);
    friendInvitations.clearError();

    const keyId = await keys.changeKeyId();
    if (!keyId) {
      return;
    }

    const material = await keys.getPrivateKeyMaterial();
    if (!material) {
      return;
    }

    await acceptInvitationAsUser(material.keyId, {
      mlDsaPublicKey: mlDsaPublicKeyToBase64(material.senderPublicKey),
      mlKemPublicKey: mlKemPublicKeyToBase64(material.senderMlKemPublicKey),
    });
  }, [acceptInvitationAsUser, friendInvitations, invitation, keys]);

  const handleGenerateKeyPair = useCallback(async () => {
    setInviterNameError(null);
    if (!invitation) {
      return;
    }

    const inviterUsernameError = await validateInviterUsername(
      keys.keyId,
      inviterName,
      invitation.inviterKeyId,
    );
    if (inviterUsernameError) {
      setInviterNameError(inviterUsernameError);
      return;
    }

    const username = await resolveDefaultInviteUsername(keys.keyId);
    const keyId = await generateUser.generateUser(username);
    if (keyId) {
      setKeyPairGenerated(true);
    }
  }, [generateUser, invitation, inviterName, keys.keyId]);

  if (step === 'loading') {
    return (
      <InvitePageShell>
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
          <CircularProgress aria-label="Loading invitation" />
        </Box>
      </InvitePageShell>
    );
  }

  if (step === 'accepting') {
    return (
      <InvitePageShell>
        <Paper sx={{ p: 3 }}>
          <Stack spacing={2} sx={{ alignItems: 'center' }}>
            <CircularProgress aria-label="Accepting invitation" />
            <Typography variant="body2" color="text.secondary" align="center">
              Signing and accepting your invitation…
            </Typography>
          </Stack>
        </Paper>
      </InvitePageShell>
    );
  }

  if (step === 'success') {
    return (
      <InvitePageShell>
        <InviteSuccessView
          inviterName={inviterDisplayLabel}
          keyId={keys.keyId ?? ''}
          publicKeyText={publicKeyText}
          variant={successVariant}
          onOpenFeed={() => navigate('/feed')}
          onShareHistory={handleShareHistoryWithInviter}
          shareHistoryBusy={shareMessageHistory.busy}
          shareHistoryError={shareMessageHistory.error}
          historyShared={inviteHistoryShared}
        />
      </InvitePageShell>
    );
  }

  if (step === 'invalid') {
    return (
      <InvitePageShell>
        <Paper sx={{ p: 3 }}>
          <Alert severity="error" sx={{ mb: 2 }}>
            {loadError ?? 'Invitation not found.'}
          </Alert>
          <Button variant="contained" onClick={() => navigate('/users')}>
            Go to Users
          </Button>
        </Paper>
      </InvitePageShell>
    );
  }

  if (step === 'used') {
    return (
      <InvitePageShell>
        <Paper sx={{ p: 3 }}>
          <Alert severity="warning" sx={{ mb: 2 }}>
            This invitation has already been used and cannot be opened again.
          </Alert>
          <Button variant="contained" onClick={() => navigate('/users')}>
            Go to Users
          </Button>
        </Paper>
      </InvitePageShell>
    );
  }

  const busy = generateUser.busy || pairBusy;

  return (
    <InvitePageShell>
      <Paper sx={{ p: 3 }}>
        <Stack spacing={2}>
          <Typography variant="h6" align="center">
            Accept invite
          </Typography>
          <Typography variant="body2" color="text.secondary" align="center">
            Verify the key ID and public key below, then accept with the Feedn't
            app, generate a new key pair, or use an existing private key file.
          </Typography>

          {routeToken?.trim() ? (
            <Button
              data-testid="invite-show-qr-code"
              variant="outlined"
              fullWidth
              onClick={() => setQrDialogOpen(true)}
            >
              Show QR code
            </Button>
          ) : null}

          <TextField
            label="Inviter key ID"
            value={invitation?.inviterKeyId ?? ''}
            fullWidth
            slotProps={{
              input: {
                readOnly: true,
                sx: { fontFamily: 'monospace', fontSize: '0.75rem' },
              },
            }}
          />

          <TextField
            label="Inviter public key"
            value={inviterPublicKeyText}
            fullWidth
            multiline
            maxRows={2}
            slotProps={{
              input: {
                readOnly: true,
                sx: { fontFamily: 'monospace', fontSize: '0.75rem' },
              },
            }}
          />

          <TextField
            label="Name for the person who invited you"
            value={inviterName}
            onChange={(e) => {
              setInviterName(e.target.value);
              setInviterNameError(null);
              setAcceptError(null);
            }}
            fullWidth
            placeholder={
              invitation
                ? `inviter-${invitation.inviterKeyId.slice(0, 8)}`
                : undefined
            }
            helperText={
              inviterNameError ??
              'Optional. Stored only in your browser to identify them in Feed Lab.'
            }
            error={inviterNameError != null}
            disabled={busy}
          />

          {keyPairGenerated ? (
            <Alert severity="info">
              Private key downloaded. Use your private key file below to accept
              the invitation.
            </Alert>
          ) : null}
          {friendInvitations.error ? (
            <Alert severity="error">{friendInvitations.error}</Alert>
          ) : null}
          {acceptError ? <Alert severity="error">{acceptError}</Alert> : null}
          {generateUser.error ? (
            <Alert severity="error">{generateUser.error}</Alert>
          ) : null}
          {keys.sessionError ? (
            <Alert severity="error">{keys.sessionError}</Alert>
          ) : null}

          <GdprConsentCheckbox
            checked={gdprConsent}
            onChange={setGdprConsent}
            disabled={busy}
          />

          {protocolBridgeEnabled ? (
            <>
              <Button
                variant="contained"
                fullWidth
                disabled={busy || !gdprConsent}
                onClick={() => void handleAcceptWithEncryptApp()}
                startIcon={
                  pairBusy ? (
                    <CircularProgress size={18} color="inherit" />
                  ) : null
                }
              >
                {pairBusy
                  ? 'Waiting for Encrypt app…'
                  : keys.isSystemAppSession
                    ? 'Accept with Encrypt app'
                    : 'Connect Encrypt app and accept'}
              </Button>

              <Divider>or</Divider>
            </>
          ) : null}

          <Button
            variant="outlined"
            disabled={busy || !gdprConsent}
            onClick={() => {
              generateUser.clearError();
              friendInvitations.clearError();
              setAcceptError(null);
              void handleGenerateKeyPair();
            }}
          >
            {generateUser.busy ? 'Generating…' : 'Generate new key pair'}
          </Button>

          <Tooltip
            title="Your private key file is read only in this browser to sign the accept request. The key is not uploaded — the server only verifies a signature."
            arrow
          >
            <Box component="span" sx={{ display: 'block', width: '100%' }}>
              <Button
                data-testid="invite-use-private-key-to-accept"
                variant="contained"
                fullWidth
                startIcon={<UploadFileOutlinedIcon />}
                disabled={busy || !gdprConsent}
                onClick={() => {
                  setAcceptError(null);
                  void handleImportPrivateKey();
                }}
              >
                Use private key to accept
              </Button>
            </Box>
          </Tooltip>

          <Button
            data-testid="invite-cancel"
            variant="outlined"
            fullWidth
            onClick={() => navigate('/feed')}
          >
            Cancel
          </Button>
        </Stack>
      </Paper>
      {routeToken?.trim() ? (
        <InvitationQrCodeDialog
          open={qrDialogOpen}
          token={routeToken.trim()}
          onClose={() => setQrDialogOpen(false)}
        />
      ) : null}
    </InvitePageShell>
  );
}
