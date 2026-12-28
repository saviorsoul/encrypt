import React, { useCallback, useMemo, useState } from 'react';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import { StepOutputTextField } from '@/components/manifest-steps/StepOutputTextField.tsx';
import {
  parsePublicKeyMaterialText,
  type PublicKeyMaterial,
} from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import type { CopyState } from '@/types/copyState.ts';
import { copyTextToClipboard } from '@/utils/copyToClipboard.ts';
import { downloadJsonFile } from '@/utils/downloadJson.ts';
import { publicKeyDownloadFilename } from '@/utils/privateKeyFilename.ts';

type PublicKeyDialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  /**
   * v10: public key material JSON (ML-DSA-65 + ML-KEM-768, Base64).
   *
   * Proposal: rename prop to `publicKeyMaterialText` — the v9 name described
   * the EC P-256 JWK text this dialog used to show.
   */
  publicKeyJwkText: string;
  jwkError?: string | null;
};

export function PublicKeyDialog({
  open,
  onClose,
  title,
  publicKeyJwkText,
  jwkError = null,
}: PublicKeyDialogProps) {
  const [copyState, setCopyState] = useState<CopyState>('idle');

  const copyButtonLabel =
    copyState === 'ok'
      ? 'Copied'
      : copyState === 'err'
        ? 'Copy failed'
        : 'Copy';

  const exportablePublicKeyMaterial = useMemo(() => {
    const parsed = parsePublicKeyMaterialText(publicKeyJwkText);
    if (parsed.ok === false) {
      return null;
    }
    return parsed.material as PublicKeyMaterial;
  }, [publicKeyJwkText]);

  const exportFilename = useMemo(() => {
    const username = title.replace(/\s*-\s*public key\s*$/i, '').trim();
    return publicKeyDownloadFilename(username);
  }, [title]);

  const canExport = Boolean(exportablePublicKeyMaterial && !jwkError);

  const handleClose = useCallback(() => {
    onClose();
    setCopyState('idle');
  }, [onClose]);

  const handleCopyPublicKey = useCallback(async () => {
    try {
      await copyTextToClipboard(publicKeyJwkText);
      setCopyState('ok');
    } catch {
      setCopyState('err');
    }
    window.setTimeout(() => setCopyState('idle'), 2000);
  }, [publicKeyJwkText]);

  const handleExportPublicKey = useCallback(() => {
    if (!exportablePublicKeyMaterial) {
      return;
    }
    void downloadJsonFile(exportablePublicKeyMaterial, exportFilename);
  }, [exportablePublicKeyMaterial, exportFilename]);

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <StepOutputTextField
          label="Public key material (JSON)"
          value={publicKeyJwkText}
          slotProps={{
            input: { readOnly: true },
          }}
          multiline
          rows={8}
          fullWidth
          error={Boolean(jwkError)}
          sx={{ mt: 1 }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button onClick={handleClose} sx={{ mr: 'auto' }}>
          Close
        </Button>
        <Button
          variant="outlined"
          color={copyState === 'ok' ? 'success' : 'primary'}
          onClick={() => void handleCopyPublicKey()}
          disabled={!canExport}
        >
          {copyButtonLabel}
        </Button>
        <Button
          variant="contained"
          onClick={handleExportPublicKey}
          disabled={!canExport}
          startIcon={<FileDownloadOutlinedIcon />}
        >
          Export file
        </Button>
      </DialogActions>
    </Dialog>
  );
}
