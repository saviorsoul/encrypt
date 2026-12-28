import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { MockExternalRecipientContext } from '@/components/providers/MockExternalRecipientProvider.tsx';
import { logError } from '@/utils/logError.ts';
import {
  deriveAesGcmKekFromHkdfMaterial,
  importSharedSecretAsHkdfKeyMaterial,
} from '@/crypto/manifestEncrypt.ts';
import {
  aesGcmDecryptManifestBody,
  aesGcmDecryptEncryptedDek,
  getKeyManifestEntryForRecipient,
  getManifestSignableBody,
  importManifestDek,
  parseEncryptedContentFromPayload,
  parseManifestPayload,
} from '@/crypto/manifestDecrypt.ts';
import {
  kemDecapsulate,
  type MlKemPrivateKey,
  type MlKemSharedSecret,
} from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import { manifestKekHkdfInfo } from '@encrypt/core/crypto/kekBinding';
import { verifyManifestSignature } from '@/crypto/manifestSign.ts';
import type { KeyManifestRecipientPayload } from '@/types/manifest.ts';
import { base64ToBytes, bytesToBase64 } from '@/utils/bytes.ts';
import { joinLinesWithPaddedIndices } from '@/utils/joinLinesWithPaddedIndices.ts';

/** Copy a KEM secret into a standalone ArrayBuffer for WebCrypto digest. */
function kemSecretBuffer(secret: MlKemSharedSecret): ArrayBuffer {
  return secret.slice().buffer as ArrayBuffer;
}

export type DecryptVerifyExample = {
  /** v10: the sender's ML-DSA-65 public key (Base64) — replaces `senderPublicJwk`. */
  senderMlDsaPublicKey: string;
  senderSignature: string;
  signatureValid: boolean;
};

/**
 * v10 step 3 example: one ML-KEM decapsulation.
 *
 * Proposal: rename from `DecryptEcdheSharedSecretExample` — the recipient
 * decapsulates the shard's `kemCiphertext` with their ML-KEM private key
 * (no ephemeral ECDH).
 */
export type DecryptKemDecapsulationExample = {
  kemCiphertextBase64: string;
  sharedSecretBase64: string;
};

export type DecryptImportHkdfMaterialExample = {
  sharedSecretBase64: string;
  hkdfMaterialFingerprintBase64: string;
};

export type DecryptDeriveKekExample = {
  hkdfMaterialFingerprintBase64: string;
  hkdfSaltBase64: string;
  kekBase64: string;
};

export type DecryptDekExample = {
  kekBase64: string;
  encryptedDekIvBase64: string;
  encryptedDekBase64: string;
  dekBase64: string;
};

export type DecryptContentExample = {
  dekBase64: string;
  contentIvBase64: string;
  ciphertextBase64: string;
  plaintextMessage: string;
};

/**
 * v10 step-by-step manifest decryption (ADR 0024):
 *
 * 1. Verify the ML-DSA-65 sender signature (replaces ES256)
 * 2. Extract the recipient's key-manifest shard (now carries `kemCiphertext`)
 * 3. ML-KEM decapsulation → shared secret (replaces ECDH)
 * 4. KEM secret → HKDF key material (unchanged)
 * 5. HKDF-expand → AES-GCM KEK with the shard's salt + bound context
 *    (sender/recipient keyIds — ADR 0027)
 * 6. AES-GCM-unwrap the DEK (unchanged)
 * 7. AES-GCM-decrypt the message body (unchanged)
 *
 * Proposal: rename to `useDecryptManifestV10Steps` — kept for call-site
 * continuity during the migration.
 */
export function useDecryptManifestSteps(encryptedPayload: string) {
  const mockExternal = useContext(MockExternalRecipientContext);

  /** v10: the mock recipient's ML-KEM-768 secret key (replaces the ECDH CryptoKey). */
  const recipientMlKemPrivateKeyRef = useRef<MlKemPrivateKey | null>(null);
  const recipientKeyIdRef = useRef<string | null>(null);
  /**
   * Sender-side keyId for the HKDF context binding (ADR 0027) — recomputed
   * from the verified core's ML-DSA public key at extraction (step 2).
   */
  const senderKeyIdRef = useRef<string | null>(null);
  const signableBodyJsonRef = useRef<string | null>(null);
  const keyManifestEntryRef = useRef<KeyManifestRecipientPayload | null>(null);
  const encryptedContentRef = useRef<ReturnType<
    typeof parseEncryptedContentFromPayload
  > | null>(null);
  const sharedSecretRef = useRef<MlKemSharedSecret | null>(null);
  const hkdfMaterialRef = useRef<CryptoKey | null>(null);
  const kekRef = useRef<CryptoKey | null>(null);
  const hkdfSaltRef = useRef<Uint8Array | null>(null);
  const rawDekRef = useRef<ArrayBuffer | null>(null);

  const [verifyExample, setVerifyExample] =
    useState<DecryptVerifyExample | null>(null);
  /** The sender's ML-DSA-65 public key from the payload (step 2 display). */
  const [senderMlDsaPublicKeyOutput, setSenderMlDsaPublicKeyOutput] =
    useState('');
  const [contentIvOutput, setContentIvOutput] = useState('');
  const [contentCiphertextOutput, setContentCiphertextOutput] = useState('');
  const [keyManifestEntryOutput, setKeyManifestEntryOutput] = useState('');
  const [kemDecapsulationExample, setKemDecapsulationExample] =
    useState<DecryptKemDecapsulationExample | null>(null);
  const [kemDecapsOutput, setKemDecapsOutput] = useState('');
  const [importHkdfMaterialExample, setImportHkdfMaterialExample] =
    useState<DecryptImportHkdfMaterialExample | null>(null);
  const [hkdfMaterialOutput, setHkdfMaterialOutput] = useState('');
  const [deriveKekExample, setDeriveKekExample] =
    useState<DecryptDeriveKekExample | null>(null);
  const [hkdfSaltOutput, setHkdfSaltOutput] = useState('');
  const [aesKekOutput, setAesKekOutput] = useState('');
  const [decryptDekExample, setDecryptDekExample] =
    useState<DecryptDekExample | null>(null);
  const [dekOutput, setDekOutput] = useState('');
  const [decryptContentExample, setDecryptContentExample] =
    useState<DecryptContentExample | null>(null);
  const [plaintextOutput, setPlaintextOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busyStep, setBusyStep] = useState<
    | 'verify'
    | 'extract'
    | 'kemDecaps'
    | 'hkdfImport'
    | 'aesKek'
    | 'decryptDek'
    | 'decrypt'
    | null
  >(null);
  const [runAllBusy, setRunAllBusy] = useState(false);

  const mockMlKemPrivateKey =
    mockExternal?.recipients?.[0]?.mlKemPrivateKey ?? null;
  const mockRecipientKeyId = mockExternal?.recipients?.[0]?.keyId ?? null;

  const keysLoading = Boolean(mockExternal?.loading ?? true);
  const decryptMockKeysReady = Boolean(
    mockMlKemPrivateKey && mockRecipientKeyId,
  );
  const payloadReady = Boolean(encryptedPayload.trim());

  const clearCryptoPath = useCallback(() => {
    recipientMlKemPrivateKeyRef.current = null;
    sharedSecretRef.current = null;
    hkdfMaterialRef.current = null;
    kekRef.current = null;
    hkdfSaltRef.current = null;
    rawDekRef.current = null;
    setKemDecapsOutput('');
    setKemDecapsulationExample(null);
    setHkdfMaterialOutput('');
    setImportHkdfMaterialExample(null);
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setDeriveKekExample(null);
    setDekOutput('');
    setDecryptDekExample(null);
    setPlaintextOutput('');
    setDecryptContentExample(null);
  }, []);

  const resetSteps = useCallback(() => {
    signableBodyJsonRef.current = null;
    keyManifestEntryRef.current = null;
    encryptedContentRef.current = null;
    recipientKeyIdRef.current = null;
    senderKeyIdRef.current = null;
    clearCryptoPath();
    setVerifyExample(null);
    setSenderMlDsaPublicKeyOutput('');
    setContentIvOutput('');
    setContentCiphertextOutput('');
    setKeyManifestEntryOutput('');
    setError(null);
  }, [clearCryptoPath]);

  useEffect(() => {
    // Resetting step UI when the payload changes is intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync reset on prop change
    resetSteps();
  }, [encryptedPayload, resetSteps]);

  const runVerifySignature = useCallback(async () => {
    setError(null);
    resetSteps();

    const trimmed = encryptedPayload.trim();
    if (!trimmed) {
      setError('No payload: generate encrypted text in the section above.');
      return;
    }

    setBusyStep('verify');
    try {
      const payload = parseManifestPayload(trimmed);
      // v10: ML-DSA-65 verification — synchronous, fail-closed.
      verifyManifestSignature(payload);
      const signableBody = getManifestSignableBody(payload);
      signableBodyJsonRef.current = JSON.stringify(signableBody, null, 2);
      setVerifyExample({
        senderMlDsaPublicKey: payload.senderMlDsaPublicKey,
        senderSignature: payload.senderSignature,
        signatureValid: true,
      });
    } catch (e) {
      signableBodyJsonRef.current = null;
      setVerifyExample(null);
      setError(
        e instanceof Error ? e.message : 'Signature verification failed.',
      );
    } finally {
      setBusyStep(null);
    }
  }, [encryptedPayload, resetSteps]);

  const runExtractManifestFields = useCallback(async () => {
    setError(null);
    clearCryptoPath();

    const trimmed = encryptedPayload.trim();
    if (!trimmed) {
      setError('No payload: generate encrypted text in the section above.');
      return;
    }
    if (!signableBodyJsonRef.current) {
      setError('Verify the sender signature first (step 1).');
      return;
    }
    if (!mockRecipientKeyId) {
      setError('Mock recipient key id is not ready yet.');
      return;
    }

    setBusyStep('extract');
    try {
      const payload = parseManifestPayload(trimmed);
      recipientKeyIdRef.current = mockRecipientKeyId;
      // ADR 0027: the sender context for KEK derivation (step 5) is
      // recomputed from the verified core's ML-DSA public key.
      senderKeyIdRef.current = mlDsaPublicKeyKeyId(
        mlDsaPublicKeyFromBase64(payload.senderMlDsaPublicKey),
      );

      const entry = getKeyManifestEntryForRecipient(
        payload,
        mockRecipientKeyId,
      );
      keyManifestEntryRef.current = entry;
      encryptedContentRef.current = parseEncryptedContentFromPayload(payload);

      const contentIvBase64 = payload.encryptedContent.iv;
      const ciphertextBase64 = payload.encryptedContent.ciphertext;
      const entryJson = JSON.stringify(entry, null, 2);

      setSenderMlDsaPublicKeyOutput(payload.senderMlDsaPublicKey);
      setContentIvOutput(contentIvBase64);
      setContentCiphertextOutput(ciphertextBase64);
      setKeyManifestEntryOutput(entryJson);
    } catch (e) {
      keyManifestEntryRef.current = null;
      encryptedContentRef.current = null;
      recipientKeyIdRef.current = null;
      senderKeyIdRef.current = null;
      setSenderMlDsaPublicKeyOutput('');
      setContentIvOutput('');
      setContentCiphertextOutput('');
      setKeyManifestEntryOutput('');
      setError(
        e instanceof Error ? e.message : 'Manifest field extraction failed.',
      );
    } finally {
      setBusyStep(null);
    }
  }, [encryptedPayload, mockRecipientKeyId, clearCryptoPath]);

  /**
   * Step 3: ML-KEM decapsulation of the shard's `kemCiphertext`.
   *
   * Proposal: rename from `runEcdhe` — v10 decapsulates with the recipient's
   * long-term ML-KEM private key; there is no ephemeral ECDH step.
   */
  const runKemDecapsulation = useCallback(async () => {
    setError(null);
    clearCryptoPath();

    const trimmed = encryptedPayload.trim();
    if (!trimmed) {
      setError('No payload: generate encrypted text in the section above.');
      return;
    }
    if (!keyManifestEntryRef.current || !encryptedContentRef.current) {
      setError('Extract manifest fields first (step 2).');
      return;
    }
    if (!mockMlKemPrivateKey) {
      setError('Mock private key is not ready yet.');
      return;
    }

    setBusyStep('kemDecaps');
    try {
      const entry = keyManifestEntryRef.current;
      recipientMlKemPrivateKeyRef.current = mockMlKemPrivateKey;

      const kemCiphertext = base64ToBytes(entry.kemCiphertext);
      const sharedSecret = kemDecapsulate(kemCiphertext, mockMlKemPrivateKey);
      sharedSecretRef.current = sharedSecret;
      const sharedSecretBase64 = bytesToBase64(sharedSecret);
      setKemDecapsOutput(joinLinesWithPaddedIndices([sharedSecretBase64]));

      setKemDecapsulationExample({
        kemCiphertextBase64: entry.kemCiphertext,
        sharedSecretBase64,
      });
    } catch (e) {
      sharedSecretRef.current = null;
      recipientMlKemPrivateKeyRef.current = null;
      setKemDecapsOutput('');
      setKemDecapsulationExample(null);
      setError(e instanceof Error ? e.message : 'ML-KEM decapsulation failed.');
    } finally {
      setBusyStep(null);
    }
  }, [encryptedPayload, mockMlKemPrivateKey, clearCryptoPath]);

  const runImportHkdfMaterial = useCallback(async () => {
    setError(null);
    setHkdfMaterialOutput('');
    setImportHkdfMaterialExample(null);
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setDeriveKekExample(null);
    setDekOutput('');
    setDecryptDekExample(null);
    setPlaintextOutput('');
    setDecryptContentExample(null);
    hkdfMaterialRef.current = null;
    kekRef.current = null;
    hkdfSaltRef.current = null;
    rawDekRef.current = null;

    const sharedSecret = sharedSecretRef.current;
    if (!sharedSecret) {
      setError('Run the ML-KEM decapsulation step first (step 3).');
      return;
    }

    setBusyStep('hkdfImport');
    try {
      const hkdfKeyMaterial =
        await importSharedSecretAsHkdfKeyMaterial(sharedSecret);
      hkdfMaterialRef.current = hkdfKeyMaterial;

      const digest = await crypto.subtle.digest(
        'SHA-256',
        kemSecretBuffer(sharedSecret),
      );
      const fingerprint = bytesToBase64(new Uint8Array(digest));
      setHkdfMaterialOutput(joinLinesWithPaddedIndices([fingerprint]));
      setImportHkdfMaterialExample({
        sharedSecretBase64: bytesToBase64(sharedSecret),
        hkdfMaterialFingerprintBase64: fingerprint,
      });
    } catch (e) {
      hkdfMaterialRef.current = null;
      setHkdfMaterialOutput('');
      setImportHkdfMaterialExample(null);
      setError(
        e instanceof Error ? e.message : 'HKDF key material import failed.',
      );
    } finally {
      setBusyStep(null);
    }
  }, []);

  const runDeriveKek = useCallback(async () => {
    setError(null);
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setDeriveKekExample(null);
    setDekOutput('');
    setDecryptDekExample(null);
    setPlaintextOutput('');
    setDecryptContentExample(null);
    kekRef.current = null;
    hkdfSaltRef.current = null;
    rawDekRef.current = null;

    const hkdfKeyMaterial = hkdfMaterialRef.current;
    const entry = keyManifestEntryRef.current;
    const sharedSecret = sharedSecretRef.current;
    const senderKeyId = senderKeyIdRef.current;
    if (!hkdfKeyMaterial || !entry || !senderKeyId) {
      setError('Import HKDF key material first (step 4).');
      return;
    }

    setBusyStep('aesKek');
    try {
      const salt = new Uint8Array(base64ToBytes(entry.salt));
      hkdfSaltRef.current = salt;
      const { kek } = await deriveAesGcmKekFromHkdfMaterial(hkdfKeyMaterial, {
        salt,
        // ADR 0027: bind the KEK to the wrap context (sender → recipient).
        info: manifestKekHkdfInfo(senderKeyId, entry.keyId),
        extractable: true,
        keyUsages: ['decrypt'],
      });
      kekRef.current = kek;

      const kekRaw = await crypto.subtle.exportKey('raw', kek);
      const kekBase64 = bytesToBase64(new Uint8Array(kekRaw));
      const saltBase64 = entry.salt;

      setHkdfSaltOutput(joinLinesWithPaddedIndices([saltBase64]));
      setAesKekOutput(joinLinesWithPaddedIndices([kekBase64]));

      if (sharedSecret) {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          kemSecretBuffer(sharedSecret),
        );
        setDeriveKekExample({
          hkdfMaterialFingerprintBase64: bytesToBase64(new Uint8Array(digest)),
          hkdfSaltBase64: saltBase64,
          kekBase64,
        });
      }
    } catch (e) {
      logError('useDecryptManifestSteps.runDeriveKek', e, {
        keyId: entry?.keyId,
      });
      kekRef.current = null;
      hkdfSaltRef.current = null;
      setHkdfSaltOutput('');
      setAesKekOutput('');
      setDeriveKekExample(null);
      setError(e instanceof Error ? e.message : 'HKDF KEK derivation failed.');
    } finally {
      setBusyStep(null);
    }
  }, []);

  const runDecryptDek = useCallback(async () => {
    setError(null);
    setDekOutput('');
    setDecryptDekExample(null);
    setPlaintextOutput('');
    setDecryptContentExample(null);
    rawDekRef.current = null;

    const kek = kekRef.current;
    const entry = keyManifestEntryRef.current;
    if (!kek || !entry) {
      setError('Derive the AES KEK first (step 5).');
      return;
    }

    setBusyStep('decryptDek');
    try {
      const iv = base64ToBytes(entry.iv);
      const encryptedDek = base64ToBytes(entry.encryptedDek);
      const rawDek = await aesGcmDecryptEncryptedDek(kek, iv, encryptedDek);
      rawDekRef.current = rawDek;

      const dekBase64 = bytesToBase64(new Uint8Array(rawDek));
      const kekRaw = await crypto.subtle.exportKey('raw', kek);
      setDekOutput(joinLinesWithPaddedIndices([dekBase64]));
      setDecryptDekExample({
        kekBase64: bytesToBase64(new Uint8Array(kekRaw)),
        encryptedDekIvBase64: entry.iv,
        encryptedDekBase64: entry.encryptedDek,
        dekBase64,
      });
    } catch (e) {
      logError('useDecryptManifestSteps.runDecryptDek', e, {
        keyId: entry?.keyId,
        hasEncryptedDek: Boolean(entry?.encryptedDek),
        keyManifestEntryKeys: entry ? Object.keys(entry) : [],
      });
      rawDekRef.current = null;
      setDekOutput('');
      setDecryptDekExample(null);
      setError(e instanceof Error ? e.message : 'DEK decryption failed.');
    } finally {
      setBusyStep(null);
    }
  }, []);

  const runDecryptContent = useCallback(async () => {
    setError(null);
    setPlaintextOutput('');
    setDecryptContentExample(null);

    const rawDek = rawDekRef.current;
    const encryptedContent = encryptedContentRef.current;
    if (!rawDek || !encryptedContent) {
      setError('Decrypt the DEK first (step 6).');
      return;
    }

    setBusyStep('decrypt');
    try {
      const dek = await importManifestDek(rawDek);
      const plaintext = await aesGcmDecryptManifestBody(dek, encryptedContent);
      setPlaintextOutput(plaintext);
      setDecryptContentExample({
        dekBase64: bytesToBase64(new Uint8Array(rawDek)),
        contentIvBase64: bytesToBase64(encryptedContent.contentIv),
        ciphertextBase64: bytesToBase64(encryptedContent.ciphertext),
        plaintextMessage: plaintext,
      });
    } catch (e) {
      logError('useDecryptManifestSteps.runDecryptContent', e);
      setPlaintextOutput('');
      setDecryptContentExample(null);
      setError(e instanceof Error ? e.message : 'Message decryption failed.');
    } finally {
      setBusyStep(null);
    }
  }, []);

  const runAllSteps = useCallback(async () => {
    setError(null);
    await runVerifySignature();
    if (!signableBodyJsonRef.current) return;

    await runExtractManifestFields();
    if (!keyManifestEntryRef.current) return;

    await runKemDecapsulation();
    if (!sharedSecretRef.current) return;

    await runImportHkdfMaterial();
    if (!hkdfMaterialRef.current) return;

    await runDeriveKek();
    if (!kekRef.current) return;

    await runDecryptDek();
    if (!rawDekRef.current) return;

    await runDecryptContent();
  }, [
    runVerifySignature,
    runExtractManifestFields,
    runKemDecapsulation,
    runImportHkdfMaterial,
    runDeriveKek,
    runDecryptDek,
    runDecryptContent,
  ]);

  const startRunAllSteps = useCallback(() => {
    if (runAllBusy || busyStep !== null) return;
    setRunAllBusy(true);
    window.setTimeout(() => {
      void runAllSteps().finally(() => setRunAllBusy(false));
    }, 0);
  }, [runAllBusy, busyStep, runAllSteps]);

  const canRunAllSteps =
    payloadReady && decryptMockKeysReady && busyStep === null && !runAllBusy;

  return {
    keysLoading,
    payloadReady,
    decryptMockKeysReady,
    verifyExample,
    senderMlDsaPublicKeyOutput,
    contentIvOutput,
    contentCiphertextOutput,
    keyManifestEntryOutput,
    kemDecapsulationExample,
    kemDecapsOutput,
    importHkdfMaterialExample,
    hkdfMaterialOutput,
    deriveKekExample,
    hkdfSaltOutput,
    aesKekOutput,
    decryptDekExample,
    dekOutput,
    decryptContentExample,
    plaintextOutput,
    error,
    busyStep,
    runAllBusy,
    runAllSteps,
    startRunAllSteps,
    canRunAllSteps,
    runVerifySignature,
    runExtractManifestFields,
    runKemDecapsulation,
    runImportHkdfMaterial,
    runDeriveKek,
    runDecryptDek,
    runDecryptContent,
    hasVerifiedSignature: Boolean(verifyExample?.signatureValid),
    hasExtractedFields: Boolean(keyManifestEntryOutput),
    hasKemDecapsDone: Boolean(kemDecapsOutput),
    hasHkdfMaterialDone: Boolean(hkdfMaterialOutput),
    hasKekDone: Boolean(aesKekOutput),
    hasDecryptedDek: Boolean(dekOutput),
  };
}
