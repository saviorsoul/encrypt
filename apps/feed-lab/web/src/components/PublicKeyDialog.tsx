import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from '@mui/material';
import { AppDialog } from '@encrypt/ui/AppDialog';
import { CopiedToClipboardSnackbar } from '@encrypt/ui/CopiedToClipboardSnackbar';
import { useCopiedToClipboardSnackbar } from '@encrypt/ui/useCopiedToClipboardSnackbar';

type PublicKeyDialogProps = {
  open: boolean;
  /** ML-DSA-65 public key (standard Base64), when available. */
  publicKey: string | null;
  title?: string;
  onClose: () => void;
};

export function PublicKeyDialog({
  open,
  publicKey,
  title = 'Public key',
  onClose,
}: PublicKeyDialogProps) {
  const { copyAndNotify, snackbarProps } = useCopiedToClipboardSnackbar();

  const publicKeyText = publicKey ?? '';

  return (
    <>
      <AppDialog open={open} onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Public key"
              value={publicKeyText}
              fullWidth
              multiline
              minRows={6}
              onClick={() => {
                if (publicKeyText) {
                  void copyAndNotify(publicKeyText);
                }
              }}
              slotProps={{
                input: {
                  readOnly: true,
                  sx: {
                    fontFamily: 'monospace',
                    fontSize: '0.75rem',
                    cursor: publicKeyText ? 'pointer' : 'default',
                  },
                },
              }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
          <Button
            variant="contained"
            disabled={!publicKeyText}
            onClick={() => void copyAndNotify(publicKeyText)}
          >
            Copy
          </Button>
        </DialogActions>
      </AppDialog>
      <CopiedToClipboardSnackbar {...snackbarProps} />
    </>
  );
}
