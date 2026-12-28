import React, { useContext, useMemo } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import LockIcon from '@mui/icons-material/Lock';
import { bytesToBase64 } from '@encrypt/core/utils/bytes';
import {
  MOCK_EXTERNAL_RECIPIENT_COUNT,
  MockExternalRecipientContext,
} from '@/components/providers/MockExternalRecipientProvider.tsx';

const monospaceTooltipFieldSx = {
  fontFamily: 'monospace',
  fontSize: '0.65rem',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
  display: 'block',
  mt: 0.5,
  mb: 1,
} as const;

export function MockRecipientsChip() {
  const mockExternal = useContext(MockExternalRecipientContext);

  // v10: mock recipients carry raw PQ key bytes (no CryptoKey JWK export);
  // the tooltip shows the first recipient's public material as Base64.
  // Proposal: rename state to `firstRecipientPublicKeyInfo`.
  const firstRecipientKeys = useMemo(() => {
    const first = mockExternal?.recipients[0];
    if (!first) {
      return null;
    }
    return {
      keyId: first.keyId,
      mlDsaPublicKeyBase64: bytesToBase64(first.mlDsaPublicKey),
      mlKemPublicKeyBase64: bytesToBase64(first.mlKemPublicKey),
    };
  }, [mockExternal?.recipients]);

  const additionalCount = MOCK_EXTERNAL_RECIPIENT_COUNT - 1;

  const tooltipTitle = mockExternal?.loading ? (
    'Loading mock recipients…'
  ) : firstRecipientKeys ? (
    <Box sx={{ p: 0.5 }}>
      <Typography variant="caption" sx={{ display: 'block', fontWeight: 600 }}>
        Recipient 001 (keyId {firstRecipientKeys.keyId})
      </Typography>
      <Typography
        variant="caption"
        sx={{ display: 'block', mt: 1, fontWeight: 600 }}
      >
        ML-DSA-65 public key (Base64)
      </Typography>
      <Box component="span" sx={monospaceTooltipFieldSx}>
        {firstRecipientKeys.mlDsaPublicKeyBase64}
      </Box>
      <Typography variant="caption" sx={{ display: 'block', fontWeight: 600 }}>
        ML-KEM-768 public key (Base64)
      </Typography>
      <Box component="span" sx={monospaceTooltipFieldSx}>
        {firstRecipientKeys.mlKemPublicKeyBase64}
      </Box>
      <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
        {additionalCount > 0
          ? `${additionalCount} more mock recipients were generated the same way (${MOCK_EXTERNAL_RECIPIENT_COUNT} total). Encrypt uses each public key; mock decrypt buttons use the private key of first recipient.`
          : 'Encrypt uses the public key; mock decrypt uses the matching private key.'}
      </Typography>
    </Box>
  ) : (
    'Mock recipients unavailable.'
  );

  return (
    <Tooltip
      title={tooltipTitle}
      arrow
      placement="bottom"
      slotProps={{
        tooltip: {
          sx: { maxWidth: 500, maxHeight: 420, overflow: 'auto' },
        },
      }}
    >
      <span>
        <Chip
          icon={<LockIcon fontSize="small" />}
          label={`${MOCK_EXTERNAL_RECIPIENT_COUNT} × external mock recipients`}
          size="small"
          color="primary"
          variant="outlined"
          sx={{ cursor: 'help' }}
        />
      </span>
    </Tooltip>
  );
}
