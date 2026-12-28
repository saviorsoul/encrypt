import React, {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import CircularProgress from '@mui/material/CircularProgress';
import {
  manifestFlowSectionId,
  manifestStepScrollMarginSx,
} from '@/components/manifest-steps/stepLayout.ts';
import { ManifestStepSection } from '@/components/manifest-steps/ManifestStepSection.tsx';
import { StepActionRow } from '@/components/manifest-steps/StepActionRow.tsx';
import { StepInfoAlert } from '@/components/manifest-steps/StepInfoAlert.tsx';
import { StepExampleGrid } from '@/components/manifest-steps/StepExampleGrid.tsx';
import { StepOutputTextField } from '@/components/manifest-steps/StepOutputTextField.tsx';
import { MOCK_EXTERNAL_RECIPIENT_COUNT } from '@/components/providers/MockExternalRecipientProvider.tsx';
import { MockRecipientsChip } from '@/components/encrypt/MockRecipientsChip.tsx';
import {
  useEncryptManifestSteps,
  type DeriveKekExample,
  type KemEncapsulationExample,
  type EncryptContentExample,
  type ImportHkdfMaterialExample,
  type EncryptDekExample,
} from '@/hooks/useEncryptManifestSteps.ts';
import type { CopyState } from '@/types/copyState.ts';
import { copyTextToClipboard } from '@/utils/copyToClipboard.ts';

type EncryptMessageStepByStepProps = {
  onOutputChange?: (payload: string) => void;
};

function encryptPerRecipientLinesLabel(description: string): string {
  const last = String(MOCK_EXTERNAL_RECIPIENT_COUNT).padStart(3, '0');
  return `${description}, lines 001–${last} + sender`;
}

const DEFAULT_LOREM_IPSUM_MESSAGE =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolor';

/** Local message state so keystrokes do not re-render large step output fields. */
const PlaintextMessageInput = memo(function PlaintextMessageInput({
  getPlaintextRef,
}: {
  getPlaintextRef: RefObject<() => string>;
}) {
  const [message, setMessage] = useState(DEFAULT_LOREM_IPSUM_MESSAGE);

  useEffect(() => {
    getPlaintextRef.current = () => message;
  });

  return (
    <StepOutputTextField
      label="Plaintext message"
      value={message}
      onChange={(e) => setMessage(e.target.value)}
      multiline
      rows={4}
      fullWidth
      onClick={() => {
        /* do nothing */
      }}
    />
  );
});

type StepsPanelProps = ReturnType<typeof useEncryptManifestSteps>;

function EncryptContentExampleCaption({
  example,
  getPlaintextRef,
}: {
  example: EncryptContentExample | null;
  getPlaintextRef: RefObject<() => string>;
}) {
  const dekBase64 = example?.dekBase64 ?? '';
  const contentIvBase64 = example?.contentIvBase64 ?? '';
  const ciphertextBase64 = example?.ciphertextBase64 ?? '';

  return (
    <StepExampleGrid>
      <PlaintextMessageInput getPlaintextRef={getPlaintextRef} />

      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        +
      </Typography>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <StepOutputTextField
          color="secondary"
          tooltipMessage="DEK needs to be encrypted with the per-recipient KEKs in step 5"
          label="Random AES-256 DEK"
          value={dekBase64}
          multiline
          minRows={2}
          maxRows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />

        <StepOutputTextField
          color="success"
          tooltipMessage="Included in payload"
          label="Random content IV (nonce)"
          value={contentIvBase64}
          multiline
          rows={1}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </Box>

      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        → AES-GCM →
      </Typography>
      <StepOutputTextField
        color="success"
        tooltipMessage="Included in payload"
        label="Content ciphertext"
        value={ciphertextBase64}
        multiline
        rows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
    </StepExampleGrid>
  );
}

function KemEncapsulationExampleCaption({
  example,
}: {
  example: KemEncapsulationExample | null;
}) {
  const recipientLabel = example?.recipientLabel ?? '001';
  const recipientMlKemPublicKeyBase64 =
    example?.recipientMlKemPublicKeyBase64 ?? '';
  const kemCiphertextBase64 = example?.kemCiphertextBase64 ?? '';
  const kemSharedSecretBase64 = example?.kemSharedSecretBase64 ?? '';

  return (
    <StepExampleGrid>
      <StepOutputTextField
        color="success"
        tooltipMessage="Included in payload"
        label={`Recipient ${recipientLabel} ML-KEM-768 public key (Base64)`}
        value={recipientMlKemPublicKeyBase64}
        multiline
        rows={8}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        → ML-KEM encapsulation →
      </Typography>
      <StepOutputTextField
        color="success"
        tooltipMessage="Included in the key manifest (step 6) — the recipient decapsulates it with their ML-KEM private key"
        label={`KEM ciphertext (recipient ${recipientLabel})`}
        value={kemCiphertextBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        +
      </Typography>
      <StepOutputTextField
        color="error"
        tooltipMessage="Never stored — only the KEK derived from it (step 4) goes into the payload"
        label={`KEM shared secret (recipient ${recipientLabel})`}
        value={kemSharedSecretBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
    </StepExampleGrid>
  );
}

function ImportHkdfMaterialExampleCaption({
  example,
}: {
  example: ImportHkdfMaterialExample | null;
}) {
  const recipientLabel = example?.recipientLabel ?? '001';
  const sharedSecretBase64 = example?.sharedSecretBase64 ?? '';
  const hkdfMaterialFingerprintBase64 =
    example?.hkdfMaterialFingerprintBase64 ?? '';

  return (
    <StepExampleGrid columns={3}>
      <StepOutputTextField
        color="error"
        label={`Shared secret (recipient ${recipientLabel})`}
        value={sharedSecretBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        → prepare for HKDF →
      </Typography>
      <StepOutputTextField
        label={`HKDF key material (recipient ${recipientLabel}, SHA-256 fingerprint of shared secret)`}
        value={hkdfMaterialFingerprintBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{
          input: { readOnly: true },
        }}
      />
    </StepExampleGrid>
  );
}

function DeriveKekExampleCaption({
  example,
}: {
  example: DeriveKekExample | null;
}) {
  const recipientLabel = example?.recipientLabel ?? '001';
  const hkdfMaterialFingerprintBase64 =
    example?.hkdfMaterialFingerprintBase64 ?? '';
  const hkdfSaltBase64 = example?.hkdfSaltBase64 ?? '';
  const kekBase64 = example?.kekBase64 ?? '';

  return (
    <StepExampleGrid>
      <StepOutputTextField
        label={`HKDF material (step 3, recipient ${recipientLabel}, SHA-256 of KEM shared secret)`}
        value={hkdfMaterialFingerprintBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{
          input: { readOnly: true },
        }}
      />
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        +
      </Typography>
      <StepOutputTextField
        color="success"
        tooltipMessage="A fresh random value for each recipient, mixed into HKDF. The ML-KEM secret is already random, so the salt is not here to strengthen it — it is kept as a standard HKDF input and acts as a fresh nonce for each recipient.<br /><br />Included in payload"
        label={`Random HKDF salt (nonce) (recipient ${recipientLabel})`}
        value={hkdfSaltBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        → HKDF expand →
      </Typography>
      <StepOutputTextField
        label={`AES-256 KEK (recipient ${recipientLabel})`}
        value={kekBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
    </StepExampleGrid>
  );
}

function EncryptDekExampleCaption({
  example,
}: {
  example: EncryptDekExample | null;
}) {
  const recipientLabel = example?.recipientLabel ?? '001';
  const kekBase64 = example?.kekBase64 ?? '';
  const dekBase64 = example?.dekBase64 ?? '';
  const encryptedDekIvBase64 = example?.encryptedDekIvBase64 ?? '';
  const encryptedDekBase64 = example?.encryptedDekBase64 ?? '';

  return (
    <StepExampleGrid>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <StepOutputTextField
          label={`AES-256 KEK (recipient ${recipientLabel})`}
          value={kekBase64}
          multiline
          minRows={2}
          maxRows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
        <StepOutputTextField
          color="success"
          tooltipMessage="Included in payload"
          label={`Random KEK IV (nonce) (recipient ${recipientLabel})`}
          value={encryptedDekIvBase64}
          multiline
          minRows={2}
          maxRows={3}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </Box>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        +
      </Typography>
      <StepOutputTextField
        color="secondary"
        label="DEK (step 1, same for all)"
        value={dekBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center', px: { md: 0.5 } }}
      >
        → AES-GCM →
      </Typography>
      <StepOutputTextField
        color="success"
        tooltipMessage="Included in payload"
        label={`Encrypted DEK (recipient ${recipientLabel})`}
        value={encryptedDekBase64}
        multiline
        minRows={2}
        maxRows={4}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
      />
    </StepExampleGrid>
  );
}

const ENCRYPT_CONTENT_STEP_DESCRIPTION =
  'The app creates a fresh random key for this message only - the DEK (data encryption key) - and uses it to encrypt what you wrote with AES-GCM. Think of the DEK as a one-time lock on the message itself. You are not sending that key in plain text - in step 5, the same DEK is encrypted separately for each recipient with their KEK (key encryption key). This helps to send symmetric key generated in this step in a secure way.';

const KEM_STEP_DESCRIPTION =
  'For each recipient, the app runs ML-KEM-768 encapsulation using their public key. Encapsulation produces two values: a ciphertext included in the manifest and a shared secret used to derive the KEK in step 4. Encapsulation is one-way and randomized, so there is no sender-side private key to manage and every message gets fresh key material automatically.';

const IMPORT_HKDF_MATERIAL_STEP_DESCRIPTION =
  'For each recipient, the app uses HKDF to turn the shared secret from step 2 into a real encryption key. HKDF is a key-derivation function: it takes some input bytes, a random salt, and a context label, and produces a fresh key tied to that label. The ML-KEM secret is already random, so HKDF is not here to improve it — it is here to tie the key to a specific purpose (this algorithm, this sender, this recipient), so a key made for one message or scheme can never be mistaken for another. This step gets the secret ready for HKDF; step 4 adds the random salt and label to produce the actual key. The label is never sent in the message — both sides rebuild it from the signed message and the recipient id.';

const HKDF_STEP_DESCRIPTION =
  'For each recipient, the app finishes the unfinished secret from step 3 and turns it into a real encryption key - the KEK (Key Encryption Key). Recipients already started with different shared secrets in step 2, so each one gets their own KEK. A random salt is also mixed in and saved in the payload so the recipient can rebuild that exact key later. In step 5, that KEK locks the DEK into a package only recipients can open.';

const ENCRYPT_DEK_STEP_DESCRIPTION =
  'For each recipient, the KEK from step 4 locks the DEK from step 1 into a package only recipient can open. Everyone shares the same message key, but each person gets their own locked copy saved in the payload. When they decrypt that package later, they recover the DEK and can read the message from step 1.';

const MANIFEST_STEP_DESCRIPTION =
  'Combine everything a recipient needs to decrypt into one JSON object: your ML-DSA-65 signing public key (identity + signature verification), the encrypted message body from step 1 (ciphertext + message IV), and the per-recipient key manifest from step 5 (ML-KEM ciphertexts, encrypted DEKs, KEK encryption IVs, and HKDF salts).';

const SIGN_MANIFEST_STEP_DESCRIPTION =
  'Sign the manifest body from step 6 with your long-term private key using ML-DSA-65 (FIPS 204). The top-level senderSignature covers version, wrap, senderMlDsaPublicKey, and encryptedContent (iv + ciphertext). keyManifest is not included in the signature. Recipients verify senderSignature against senderMlDsaPublicKey before decrypting.';

const EncryptStepsPanel = memo(function EncryptStepsPanel({
  steps,
  getPlaintextRef,
  onCopyPayload,
  copyState,
}: {
  steps: StepsPanelProps;
  getPlaintextRef: RefObject<() => string>;
  onCopyPayload: () => void;
  copyState: CopyState;
}) {
  return (
    <Box
      id={manifestFlowSectionId('encrypt')}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
        ...manifestStepScrollMarginSx,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          width: '100%',
        }}
      >
        <Typography
          variant="h4"
          color="text.success"
          sx={{
            textTransform: 'uppercase',
            flexShrink: 0,
            pr: 4,
            minWidth: 0,
            borderLeft: '4px solid',
            borderColor: 'success.main',
            pl: 2,
          }}
        >
          Encrypt
        </Typography>

        <Box
          sx={{
            display: 'inline-flex',
            flexDirection: 'column',
            gap: 2,
            minWidth: 0,
            flexShrink: 1,
          }}
        >
          <MockRecipientsChip />
          <Button
            variant="outlined"
            color="success"
            loading={steps.runAllBusy}
            onClick={steps.startRunAllSteps}
            disabled={!steps.canRunAllSteps}
            sx={{ width: 'fit-content', minWidth: 200 }}
          >
            Run all encryption steps (without signing)
          </Button>
        </Box>
      </Box>

      <ManifestStepSection flow="encrypt" step={1}>
        <StepActionRow
          content={
            <StepInfoAlert number={1} flow="encrypt">
              {ENCRYPT_CONTENT_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'aesContent'}
            onClick={steps.runGenerateDekAndEncrypt}
            disabled={steps.keysLoading || steps.busyStep !== null}
          >
            Encrypt message
          </Button>
        </StepActionRow>
        <EncryptContentExampleCaption
          example={steps.encryptContentExample}
          getPlaintextRef={getPlaintextRef}
        />
      </ManifestStepSection>

      <ManifestStepSection flow="encrypt" step={2}>
        <StepActionRow
          content={
            <StepInfoAlert number={2} flow="encrypt">
              {KEM_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'kem'}
            onClick={steps.runKemEncapsulation}
            disabled={
              steps.keysLoading || !steps.keysReady || steps.busyStep !== null
            }
          >
            Run ML-KEM encapsulation
          </Button>
        </StepActionRow>
        <KemEncapsulationExampleCaption
          example={steps.kemEncapsulationExample}
        />
        <StepOutputTextField
          color="success"
          tooltipMessage="Included in payload (key manifest)"
          label={encryptPerRecipientLinesLabel('ML-KEM ciphertexts')}
          value={steps.kemCiphertextOutput}
          multiline
          rows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
        <StepOutputTextField
          label={encryptPerRecipientLinesLabel('KEM shared secrets')}
          value={steps.kemSharedSecretOutput}
          multiline
          rows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </ManifestStepSection>

      <ManifestStepSection flow="encrypt" step={3}>
        <StepActionRow
          content={
            <StepInfoAlert number={3} flow="encrypt">
              {IMPORT_HKDF_MATERIAL_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'hkdfImport'}
            onClick={steps.runImportHkdfMaterial}
            disabled={
              steps.keysLoading ||
              !steps.canRunImportHkdfMaterial ||
              steps.busyStep !== null
            }
          >
            Import HKDF material
          </Button>
        </StepActionRow>
        <ImportHkdfMaterialExampleCaption
          example={steps.importHkdfMaterialExample}
        />
        <StepOutputTextField
          label={encryptPerRecipientLinesLabel(
            'HKDF material fingerprints (SHA-256 of KEM shared secret)',
          )}
          value={steps.hkdfMaterialOutput}
          multiline
          rows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </ManifestStepSection>

      <ManifestStepSection flow="encrypt" step={4}>
        <StepActionRow
          content={
            <StepInfoAlert number={4} flow="encrypt">
              {HKDF_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'aesKek'}
            onClick={steps.runDeriveAesKeks}
            disabled={
              steps.keysLoading ||
              !steps.canRunDeriveKeks ||
              steps.busyStep !== null
            }
          >
            Derive KEKs
          </Button>
        </StepActionRow>
        <DeriveKekExampleCaption example={steps.deriveKekExample} />
        <StepOutputTextField
          label={encryptPerRecipientLinesLabel('HKDF salts')}
          value={steps.hkdfSaltOutput}
          multiline
          rows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
        <StepOutputTextField
          label={encryptPerRecipientLinesLabel('AES-256 KEKs')}
          value={steps.aesKekOutput}
          multiline
          minRows={4}
          maxRows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </ManifestStepSection>

      <ManifestStepSection flow="encrypt" step={5}>
        <StepActionRow
          content={
            <StepInfoAlert number={5} flow="encrypt">
              {ENCRYPT_DEK_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'encryptDek'}
            onClick={steps.runEncryptDekPerRecipient}
            disabled={
              steps.keysLoading ||
              !steps.hasKeksDone ||
              !steps.hasEncryptedContentDone ||
              steps.busyStep !== null
            }
          >
            Encrypt DEK per recipient
          </Button>
        </StepActionRow>
        <EncryptDekExampleCaption example={steps.encryptDekExample} />
        <StepOutputTextField
          label={encryptPerRecipientLinesLabel('KEK encryption IVs (nonce)')}
          value={steps.encryptedDekIvOutput}
          multiline
          rows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
        <StepOutputTextField
          label={encryptPerRecipientLinesLabel('Encrypted DEK')}
          value={steps.encryptedDekOutput}
          multiline
          rows={4}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </ManifestStepSection>

      <ManifestStepSection flow="encrypt" step={6}>
        <StepActionRow
          content={
            <StepInfoAlert number={6} flow="encrypt">
              {MANIFEST_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'manifest'}
            onClick={steps.runBuildManifest}
            disabled={
              steps.keysLoading ||
              !steps.hasEncryptedDekDone ||
              steps.busyStep !== null
            }
          >
            Assemble JSON payload
          </Button>
        </StepActionRow>

        {steps.error && steps.errorStep !== 'signManifest' && (
          <Typography color="error" variant="body2">
            {steps.error}
          </Typography>
        )}

        <StepOutputTextField
          color="success"
          tooltipMessage="Manifest assembly — sign in step 7. keyManifest shows the first recipient only. Copy uses the full payload."
          label="Manifest assembly JSON"
          value={steps.assemblyOutput}
          multiline
          minRows={8}
          maxRows={12}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
      </ManifestStepSection>

      <ManifestStepSection flow="encrypt" step={7}>
        <StepActionRow
          content={
            <StepInfoAlert number={7} flow="encrypt">
              {SIGN_MANIFEST_STEP_DESCRIPTION}
            </StepInfoAlert>
          }
        >
          <Button
            variant="outlined"
            color="success"
            loading={steps.busyStep === 'signManifest'}
            onClick={steps.runSignManifest}
            disabled={
              steps.keysLoading ||
              !steps.hasAssemblyDone ||
              steps.busyStep !== null
            }
          >
            Sign manifest
          </Button>
        </StepActionRow>

        {steps.error && steps.errorStep === 'signManifest' && (
          <Typography color="error" variant="body2">
            {steps.error}
          </Typography>
        )}

        <StepOutputTextField
          color="success"
          tooltipMessage="Included in final payload"
          label="senderSignature (ML-DSA-65)"
          value={steps.senderSignatureOutput}
          multiline
          rows={3}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />

        <StepOutputTextField
          label="Signed payload JSON (manifest body + senderSignature)"
          value={steps.aesOutput}
          multiline
          minRows={8}
          maxRows={12}
          fullWidth
          slotProps={{ input: { readOnly: true } }}
        />
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 1,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Button
            variant="outlined"
            onClick={onCopyPayload}
            disabled={!steps.signedPayloadJson}
          >
            {copyState === 'ok'
              ? 'Copied'
              : copyState === 'err'
                ? 'Copy failed'
                : 'Copy JSON payload'}
          </Button>
        </Box>
      </ManifestStepSection>
    </Box>
  );
});

export function EncryptMessageStepByStep({
  onOutputChange,
}: EncryptMessageStepByStepProps) {
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const getPlaintextRef = useRef<() => string>(() => '');
  const steps = useEncryptManifestSteps(getPlaintextRef);
  const { signedPayloadJson } = steps;

  useEffect(() => {
    onOutputChange?.(signedPayloadJson);
  }, [signedPayloadJson, onOutputChange]);

  const handleCopyPayload = useCallback(async () => {
    if (!signedPayloadJson) return;
    try {
      await copyTextToClipboard(signedPayloadJson);
      setCopyState('ok');
    } catch {
      setCopyState('err');
    }
    window.setTimeout(() => setCopyState('idle'), 2000);
  }, [signedPayloadJson]);

  if (steps.keysLoading) {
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
    <EncryptStepsPanel
      steps={steps}
      getPlaintextRef={getPlaintextRef}
      onCopyPayload={handleCopyPayload}
      copyState={copyState}
    />
  );
}
