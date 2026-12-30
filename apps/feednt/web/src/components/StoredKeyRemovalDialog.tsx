import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import Typography from '@mui/material/Typography';
import { AppDialog } from '@encrypt/ui/AppDialog';

export type StoredKeyRemovalDialogProps = {
  open: boolean;
  title: string;
  description: string;
  keyId: string;
  keyText: string | null;
  busy: boolean;
  error: string | null;
  progressLabel?: string;
  onDownload: () => void;
  onRemove: () => void;
};

/**
 * Download-or-Skip removal for a stored key that must not stay on the device
 * (obsolete key, or account cleared). Both options delete; the dialog is
 * deliberately not dismissable.
 */
export function StoredKeyRemovalDialog({
  open,
  title,
  description,
  keyId,
  keyText,
  busy,
  error,
  progressLabel,
  onDownload,
  onRemove,
}: StoredKeyRemovalDialogProps) {
  return (
    <AppDialog
      open={open}
      onClose={() => {}}
      closeDisabled
      fullWidth
      maxWidth="xs"
      title={title}
    >
      <DialogContent>
        <DialogContentText sx={{ pt: 1 }}>{description}</DialogContentText>
        <Typography
          variant="body2"
          component="p"
          sx={{
            mt: 2,
            fontFamily: 'monospace',
            fontSize: '0.75rem',
            wordBreak: 'break-all',
          }}
        >
          {keyId}
        </Typography>
        {progressLabel ? (
          <Typography variant="caption" color="text.secondary">
            {progressLabel}
          </Typography>
        ) : null}
        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between', px: 3, pb: 2 }}>
        <Button
          data-testid="stored-key-removal-remove"
          variant="outlined"
          color="error"
          disabled={busy}
          onClick={onRemove}
        >
          Remove without downloading
        </Button>
        <Button
          data-testid="stored-key-removal-download"
          variant="contained"
          disabled={busy || keyText === null}
          onClick={onDownload}
        >
          Download and remove
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
