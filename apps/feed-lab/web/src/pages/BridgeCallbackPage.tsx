import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import { viewportMinHeightSx } from '@encrypt/ui/feedTheme';
import {
  handlePairCallback,
  parseBridgeCallbackRecord,
  writeBridgeResultToStorage,
} from '@lab/crypto/systemAppSigner.ts';

function closeBridgeCallbackTab(): void {
  if (import.meta.env.VITE_FEED_LAB_KEEP_CALLBACK_TAB) {
    return;
  }

  try {
    window.opener?.focus();
  } catch {
    // Ignore cross-origin opener access errors.
  }

  window.close();
}

export function BridgeCallbackPage() {
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const requestId = searchParams.get('requestId');
    const error = searchParams.get('error') ?? undefined;
    const recordParam = searchParams.get('record') ?? undefined;

    if (requestId) {
      try {
        const record = recordParam
          ? parseBridgeCallbackRecord(recordParam)
          : {
              sessionKeyId: '',
              error: error ?? 'Invalid Encrypt app response.',
            };
        if (error && !record.error) {
          record.error = error;
        }
        writeBridgeResultToStorage(requestId, record);
      } catch {
        writeBridgeResultToStorage(requestId, {
          sessionKeyId: '',
          error: error ?? 'Invalid Encrypt app response.',
        });
      }
      closeBridgeCallbackTab();
      return;
    }

    const session = searchParams.get('session');
    if (session) {
      handlePairCallback({
        session,
        keyId: searchParams.get('keyId') ?? '',
        mlDsaPublicKey: searchParams.get('mlDsaPublicKey') ?? '',
        mlKemPublicKey: searchParams.get('mlKemPublicKey') ?? '',
        bridgeSessionKeyId: searchParams.get('bridgeSessionKeyId') ?? undefined,
        bridgeSessionMlKemPublicKey:
          searchParams.get('bridgeSessionMlKemPublicKey') ?? undefined,
        error,
      });
      closeBridgeCallbackTab();
    }
  }, [searchParams]);

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...viewportMinHeightSx,
      }}
    >
      <Typography variant="body2" color="text.secondary">
        {import.meta.env.VITE_FEED_LAB_KEEP_CALLBACK_TAB
          ? 'Callback recorded. This tab was kept open for testing.'
          : 'Returning to Feed Lab…'}
      </Typography>
    </Box>
  );
}

/** Pairing completion uses the same page with /bridge-callback/pair route. */
export function BridgePairCallbackPage() {
  return <BridgeCallbackPage />;
}
