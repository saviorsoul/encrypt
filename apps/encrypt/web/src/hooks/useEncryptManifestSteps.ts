import {
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import {
  MOCK_EXTERNAL_RECIPIENT_COUNT,
  MockExternalRecipientContext,
} from '@/components/providers/MockExternalRecipientProvider.tsx';
import {
  aesGcmEncryptManifestBody,
  buildManifestAssembly,
  deriveAesGcmKekFromHkdfMaterial,
  encryptManifestWithPerRecipientKek,
  encapsulateMlKemForRecipients,
  generateManifestDek,
  importSharedSecretAsHkdfKeyMaterial,
  recipientsIncludingSender,
  type ManifestEncryptedContent,
  type ManifestDek,
  type ManifestRecipientKeys,
  type ManifestRecipientKeysWithKek,
  type PerRecipientKemEncapsulation,
} from '@/crypto/manifestEncrypt.ts';
import { signManifestBody } from '@/crypto/manifestSign.ts';
import { manifestKekHkdfInfo } from '@encrypt/core/crypto/kekBinding';
import type { MlKemSharedSecret } from '@encrypt/core/crypto/pq/pqMlKem';
import { assertUploadedPrivateKeyMatchesKeyId } from '@/crypto/privateKeyMaterial.ts';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import type { KeyManifestMap, ManifestAssembly } from '@/types/manifest.ts';
import { bytesToBase64 } from '@/utils/bytes.ts';
import { stringifyManifestPayloadForDisplay } from '@/utils/formatManifestJsonForDisplay.ts';
import { joinLinesWithPaddedIndices } from '@/utils/joinLinesWithPaddedIndices.ts';

/** Copy a KEM secret into a standalone ArrayBuffer for WebCrypto digest. */
function kemSecretBuffer(secret: MlKemSharedSecret): ArrayBuffer {
  return secret.slice().buffer as ArrayBuffer;
}

export type EncryptContentExample = {
  dekBase64: string;
  plaintextMessage: string;
  contentIvBase64: string;
  ciphertextBase64: string;
};

/**
 * v10 step 2 example: one recipient's ML-KEM-768 encapsulation.
 *
 * Proposal: rename from `EcdheSharedSecretExample` — v10 replaces ephemeral
 * ECDH with `ML-KEM.Encaps` (randomized, one-way; no sender private key).
 */
export type KemEncapsulationExample = {
  recipientLabel: string;
  recipientMlKemPublicKeyBase64: string;
  kemCiphertextBase64: string;
  kemSharedSecretBase64: string;
};

export type ImportHkdfMaterialExample = {
  recipientLabel: string;
  sharedSecretBase64: string;
  hkdfMaterialFingerprintBase64: string;
};

export type DeriveKekExample = {
  recipientLabel: string;
  hkdfMaterialFingerprintBase64: string;
  hkdfSaltBase64: string;
  kekBase64: string;
};

export type EncryptDekExample = {
  recipientLabel: string;
  kekBase64: string;
  dekBase64: string;
  encryptedDekIvBase64: string;
  encryptedDekBase64: string;
};

/**
 * v10 step-by-step manifest encryption (ADR 0024):
 *
 * 1. DEK generation + AES-GCM message encryption (unchanged from v9)
 * 2. ML-KEM-768 encapsulation per recipient (replaces ephemeral ECDH)
 * 3. KEM shared secret → Web Crypto HKDF key material (unchanged)
 * 4. HKDF-expand → per-recipient AES-GCM KEK + random salt (unchanged)
 * 5. AES-GCM-wrap the DEK per recipient (entries gain `kemCiphertext`)
 * 6. Manifest assembly (sender = ML-DSA-65 public key; no ephemeral key)
 * 7. ML-DSA-65 signature over the signable body (replaces ES256)
 *
 * Proposal: rename to `useEncryptManifestV10Steps` — kept for call-site
 * continuity during the migration.
 */
export function useEncryptManifestSteps(
  getPlaintextRef: RefObject<() => string>,
) {
  const keys = useKeysContext();
  const mockExternal = useContext(MockExternalRecipientContext);

  /**
   * ML-KEM encapsulations from step 2 (ciphertext + shared secret per
   * recipient). Replaces the v9 `ephemeralAgreementRef` + `sharedSecretsRef`
   * pair — KEM encapsulation is one-way, so there is no sender private key.
   * Proposal: `kemEncapsulationsRef` — kept as the step-2 cache.
   */
  const kemEncapsulationsRef = useRef<Array<
    ManifestRecipientKeys & PerRecipientKemEncapsulation
  > | null>(null);
  /** HKDF-imported key material from step 3 — consumed by step 4 (HKDF expand). */
  const hkdfMaterialKeysRef = useRef<CryptoKey[] | null>(null);
  /** Recipients with KEKs + HKDF salts + KEM ciphertexts from step 4 — consumed by step 5. */
  const kekSetupsRef = useRef<ManifestRecipientKeysWithKek[] | null>(null);
  /** DEK from step 1 — consumed by step 5 (encrypt DEK per recipient). */
  const dekRef = useRef<ManifestDek | null>(null);
  /** AES-GCM ciphertext from step 1 — consumed by step 6 (manifest assembly). */
  const encryptedContentRef = useRef<ManifestEncryptedContent | null>(null);
  /** Per-recipient encrypted DEKs from step 5 — consumed by step 6 (manifest assembly). */
  const keyManifestRef = useRef<KeyManifestMap | null>(null);
  /** Mock recipients, then sender when included (step 2 onward). */
  const allRecipientsRef = useRef<ManifestRecipientKeys[] | null>(null);
  /** Manifest assembly from step 6 — consumed by step 7 (sign manifest). */
  const assemblyRef = useRef<ManifestAssembly | null>(null);
  /** Set when step 7 produces a signed payload (for run-all). */
  const signedPayloadReadyRef = useRef(false);
  /** Per-recipient ML-KEM ciphertexts (Base64 lines) — go into the key manifest. */
  const [kemCiphertextOutput, setKemCiphertextOutput] = useState('');
  /** Per-recipient KEM shared secrets (Base64 lines) — HKDF input, never stored. */
  const [kemSharedSecretOutput, setKemSharedSecretOutput] = useState('');
  /** SHA-256 fingerprints of KEM secrets used as HKDF key material (per recipient). */
  const [hkdfMaterialOutput, setHkdfMaterialOutput] = useState('');
  const [hkdfSaltOutput, setHkdfSaltOutput] = useState('');
  const [aesKekOutput, setAesKekOutput] = useState('');
  const [aesDekOutput, setAesDekOutput] = useState('');
  const [aesContentIvOutput, setAesContentIvOutput] = useState('');
  const [aesContentCiphertextOutput, setAesContentCiphertextOutput] =
    useState('');
  const [encryptedDekIvOutput, setEncryptedDekIvOutput] = useState('');
  const [encryptedDekOutput, setEncryptedDekOutput] = useState('');
  const [encryptContentExample, setEncryptContentExample] =
    useState<EncryptContentExample | null>(null);
  const [kemEncapsulationExample, setKemEncapsulationExample] =
    useState<KemEncapsulationExample | null>(null);
  const [importHkdfMaterialExample, setImportHkdfMaterialExample] =
    useState<ImportHkdfMaterialExample | null>(null);
  const [deriveKekExample, setDeriveKekExample] =
    useState<DeriveKekExample | null>(null);
  const [encryptDekExample, setEncryptDekExample] =
    useState<EncryptDekExample | null>(null);
  const [assemblyOutput, setAssemblyOutput] = useState('');
  const [senderSignatureOutput, setSenderSignatureOutput] = useState('');
  const [aesOutput, setAesOutput] = useState('');
  const [signedPayloadJson, setSignedPayloadJson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorStep, setErrorStep] = useState<
    | 'kem'
    | 'hkdfImport'
    | 'aesKek'
    | 'aesContent'
    | 'encryptDek'
    | 'manifest'
    | 'signManifest'
    | null
  >(null);
  const [busyStep, setBusyStep] = useState<
    | 'kem'
    | 'hkdfImport'
    | 'aesKek'
    | 'aesContent'
    | 'encryptDek'
    | 'manifest'
    | 'signManifest'
    | null
  >(null);
  const [runAllBusy, setRunAllBusy] = useState(false);

  const clearError = useCallback(() => {
    setError(null);
    setErrorStep(null);
  }, []);

  const mockRecipients = useMemo(
    () => mockExternal?.recipients ?? [],
    [mockExternal?.recipients],
  );

  const keysReady = Boolean(
    keys?.senderIdentity &&
    mockRecipients.length === MOCK_EXTERNAL_RECIPIENT_COUNT &&
    mockRecipients.every((r) => r.mlKemPublicKey && r.keyId),
  );

  const keysLoading =
    Boolean(keys?.loading ?? true) || Boolean(mockExternal?.loading ?? true);

  const clearSignedPayloadDisplay = useCallback(() => {
    signedPayloadReadyRef.current = false;
    setSignedPayloadJson('');
    setAesOutput('');
    setSenderSignatureOutput('');
  }, []);

  const clearManifestOutputs = useCallback(() => {
    assemblyRef.current = null;
    setAssemblyOutput('');
    setSignedPayloadJson('');
    setAesOutput('');
    setSenderSignatureOutput('');
  }, []);

  const clearEncryptedDekOutputs = useCallback(() => {
    keyManifestRef.current = null;
    setEncryptedDekIvOutput('');
    setEncryptedDekOutput('');
    setEncryptDekExample(null);
    clearManifestOutputs();
  }, [clearManifestOutputs]);

  const clearKekOutputs = useCallback(() => {
    kekSetupsRef.current = null;
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setDeriveKekExample(null);
    clearEncryptedDekOutputs();
  }, [clearEncryptedDekOutputs]);

  const resetSteps = useCallback(() => {
    kemEncapsulationsRef.current = null;
    hkdfMaterialKeysRef.current = null;
    kekSetupsRef.current = null;
    dekRef.current = null;
    encryptedContentRef.current = null;
    keyManifestRef.current = null;
    allRecipientsRef.current = null;
    clearManifestOutputs();
    setKemCiphertextOutput('');
    setKemSharedSecretOutput('');
    setHkdfMaterialOutput('');
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setEncryptContentExample(null);
    setKemEncapsulationExample(null);
    setImportHkdfMaterialExample(null);
    setDeriveKekExample(null);
    setAesDekOutput('');
    setAesContentIvOutput('');
    setAesContentCiphertextOutput('');
    setEncryptedDekIvOutput('');
    setEncryptedDekOutput('');
    setEncryptDekExample(null);
    clearError();
  }, [clearManifestOutputs, clearError]);

  /**
   * Step 2: ML-KEM-768 encapsulation per recipient.
   *
   * Proposal: rename from `runEcdhe` — v10 has no ephemeral agreement key
   * pair; `ML-KEM.Encaps(recipientKemPublicKey)` yields a fresh ciphertext +
   * shared secret per recipient (ADR 0024 / plan §6.2).
   */
  const runKemEncapsulation = useCallback(async () => {
    clearError();
    setHkdfMaterialOutput('');
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setImportHkdfMaterialExample(null);
    setDeriveKekExample(null);
    clearEncryptedDekOutputs();
    kemEncapsulationsRef.current = null;
    allRecipientsRef.current = null;
    hkdfMaterialKeysRef.current = null;
    kekSetupsRef.current = null;
    setKemCiphertextOutput('');
    setKemSharedSecretOutput('');
    setKemEncapsulationExample(null);

    const senderIdentity = keys?.senderIdentity;
    if (
      !senderIdentity ||
      mockRecipients.length !== MOCK_EXTERNAL_RECIPIENT_COUNT
    ) {
      setError('Keys are not ready.');
      return;
    }

    setBusyStep('kem');
    try {
      const allRecipients = await recipientsIncludingSender(
        mockRecipients.map(({ keyId, mlKemPublicKey }) => ({
          keyId,
          mlKemPublicKey,
        })),
        senderIdentity,
      );
      allRecipientsRef.current = allRecipients;

      const encapsulations = encapsulateMlKemForRecipients(allRecipients);
      kemEncapsulationsRef.current = encapsulations;

      const ciphertextLines = encapsulations.map((encapsulation) =>
        bytesToBase64(encapsulation.kemCiphertext),
      );
      const sharedSecretLines = encapsulations.map((encapsulation) =>
        bytesToBase64(encapsulation.kemSharedSecret),
      );
      setKemCiphertextOutput(joinLinesWithPaddedIndices(ciphertextLines));
      setKemSharedSecretOutput(joinLinesWithPaddedIndices(sharedSecretLines));

      const firstRecipient = mockRecipients[0];
      const firstEncapsulation = encapsulations[0];
      if (firstRecipient && firstEncapsulation) {
        setKemEncapsulationExample({
          recipientLabel: '001',
          recipientMlKemPublicKeyBase64: bytesToBase64(
            firstRecipient.mlKemPublicKey,
          ),
          kemCiphertextBase64: bytesToBase64(firstEncapsulation.kemCiphertext),
          kemSharedSecretBase64: bytesToBase64(
            firstEncapsulation.kemSharedSecret,
          ),
        });
      }
    } catch (e) {
      kemEncapsulationsRef.current = null;
      allRecipientsRef.current = null;
      setKemCiphertextOutput('');
      setKemSharedSecretOutput('');
      setKemEncapsulationExample(null);
      setError(e instanceof Error ? e.message : 'ML-KEM encapsulation failed.');
    } finally {
      setBusyStep(null);
    }
  }, [keys, mockRecipients, clearEncryptedDekOutputs, clearError]);

  const runImportHkdfMaterial = useCallback(async () => {
    clearError();
    setHkdfMaterialOutput('');
    setImportHkdfMaterialExample(null);
    clearKekOutputs();
    hkdfMaterialKeysRef.current = null;

    const encapsulations = kemEncapsulationsRef.current;
    const allRecipients = allRecipientsRef.current;
    if (
      !encapsulations ||
      !allRecipients ||
      encapsulations.length !== allRecipients.length
    ) {
      setError('Run the ML-KEM encapsulation step first (step 2).');
      return;
    }

    setBusyStep('hkdfImport');
    try {
      const materials = await Promise.all(
        encapsulations.map((encapsulation) =>
          importSharedSecretAsHkdfKeyMaterial(encapsulation.kemSharedSecret),
        ),
      );
      hkdfMaterialKeysRef.current = materials;

      const digestLines = await Promise.all(
        encapsulations.map(async (encapsulation) => {
          const digest = await crypto.subtle.digest(
            'SHA-256',
            kemSecretBuffer(encapsulation.kemSharedSecret),
          );
          return bytesToBase64(new Uint8Array(digest));
        }),
      );
      setHkdfMaterialOutput(joinLinesWithPaddedIndices(digestLines));

      const firstEncapsulation = encapsulations[0];
      if (firstEncapsulation) {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          kemSecretBuffer(firstEncapsulation.kemSharedSecret),
        );
        setImportHkdfMaterialExample({
          recipientLabel: '001',
          sharedSecretBase64: bytesToBase64(firstEncapsulation.kemSharedSecret),
          hkdfMaterialFingerprintBase64: bytesToBase64(new Uint8Array(digest)),
        });
      }
    } catch (e) {
      hkdfMaterialKeysRef.current = null;
      setHkdfMaterialOutput('');
      setImportHkdfMaterialExample(null);
      setError(
        e instanceof Error ? e.message : 'HKDF key material import failed.',
      );
    } finally {
      setBusyStep(null);
    }
  }, [clearKekOutputs, clearError]);

  const runDeriveAesKeks = useCallback(async () => {
    clearError();
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setDeriveKekExample(null);
    clearEncryptedDekOutputs();
    kekSetupsRef.current = null;

    const materials = hkdfMaterialKeysRef.current;
    const encapsulations = kemEncapsulationsRef.current;
    const allRecipients = allRecipientsRef.current;
    if (
      !materials ||
      !encapsulations ||
      !allRecipients ||
      materials.length !== allRecipients.length
    ) {
      setError('Import HKDF key material first (step 3).');
      return;
    }

    const senderIdentity = keys?.senderIdentity;
    if (!senderIdentity) {
      setError('Keys are not ready.');
      return;
    }

    setBusyStep('aesKek');
    try {
      const perRecipientKek = await Promise.all(
        materials.map((hkdfKeyMaterial, i) =>
          // ADR 0027: bind each KEK to the wrap context (sender → recipient).
          deriveAesGcmKekFromHkdfMaterial(hkdfKeyMaterial, {
            info: manifestKekHkdfInfo(
              senderIdentity.keyId,
              allRecipients[i].keyId,
            ),
            extractable: true,
          }),
        ),
      );

      kekSetupsRef.current = encapsulations.map((encapsulation, i) => ({
        keyId: encapsulation.keyId,
        mlKemPublicKey: encapsulation.mlKemPublicKey,
        kemCiphertext: encapsulation.kemCiphertext,
        ...perRecipientKek[i],
      }));

      const saltLines = perRecipientKek.map((p) => bytesToBase64(p.hkdfSalt));

      const keyRawList = await Promise.all(
        perRecipientKek.map((p) => crypto.subtle.exportKey('raw', p.kek)),
      );
      const keyLines = keyRawList.map((raw) =>
        bytesToBase64(new Uint8Array(raw)),
      );
      setHkdfSaltOutput(joinLinesWithPaddedIndices(saltLines));
      setAesKekOutput(joinLinesWithPaddedIndices(keyLines));

      const firstKek = perRecipientKek[0];
      const firstEncapsulation = encapsulations[0];
      if (firstKek && firstEncapsulation) {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          kemSecretBuffer(firstEncapsulation.kemSharedSecret),
        );
        setDeriveKekExample({
          recipientLabel: '001',
          hkdfMaterialFingerprintBase64: bytesToBase64(new Uint8Array(digest)),
          hkdfSaltBase64: bytesToBase64(firstKek.hkdfSalt),
          kekBase64: keyLines[0] ?? '',
        });
      }
    } catch (e) {
      clearKekOutputs();
      setError(e instanceof Error ? e.message : 'HKDF KEK derivation failed.');
    } finally {
      setBusyStep(null);
    }
  }, [keys, clearEncryptedDekOutputs, clearKekOutputs, clearError]);

  const runGenerateDekAndEncrypt = useCallback(async () => {
    clearError();
    setAesDekOutput('');
    setAesContentIvOutput('');
    setAesContentCiphertextOutput('');
    setEncryptContentExample(null);
    clearEncryptedDekOutputs();
    dekRef.current = null;
    encryptedContentRef.current = null;

    const plain = getPlaintextRef.current?.().trim() ?? '';
    if (!plain) {
      setError('Enter a message to encrypt.');
      return;
    }

    setBusyStep('aesContent');
    try {
      const dekMaterial = await generateManifestDek();
      dekRef.current = dekMaterial;
      setAesDekOutput(bytesToBase64(new Uint8Array(dekMaterial.rawDek)));

      const encryptedContent = await aesGcmEncryptManifestBody(
        dekMaterial.dek,
        plain,
      );
      encryptedContentRef.current = encryptedContent;
      const dekBase64 = bytesToBase64(new Uint8Array(dekMaterial.rawDek));
      const contentIvBase64 = bytesToBase64(encryptedContent.plaintextIv);
      const ciphertextBase64 = bytesToBase64(
        new Uint8Array(encryptedContent.ciphertext),
      );
      setAesContentIvOutput(contentIvBase64);
      setAesContentCiphertextOutput(ciphertextBase64);
      setEncryptContentExample({
        dekBase64,
        plaintextMessage: plain,
        contentIvBase64,
        ciphertextBase64,
      });
    } catch (e) {
      dekRef.current = null;
      encryptedContentRef.current = null;
      setAesDekOutput('');
      setAesContentIvOutput('');
      setAesContentCiphertextOutput('');
      setEncryptContentExample(null);
      setError(
        e instanceof Error
          ? e.message
          : 'DEK generation or message encryption failed.',
      );
    } finally {
      setBusyStep(null);
    }
  }, [getPlaintextRef, clearEncryptedDekOutputs, clearError]);

  const runEncryptDekPerRecipient = useCallback(async () => {
    clearError();
    clearEncryptedDekOutputs();

    const setups = kekSetupsRef.current;
    const allRecipients = allRecipientsRef.current;
    if (!setups || !allRecipients || setups.length !== allRecipients.length) {
      setError('Derive AES KEKs first (step 4).');
      return;
    }

    const dekMaterial = dekRef.current;
    if (!dekMaterial) {
      setError('Generate DEK and encrypt the message first (step 1).');
      return;
    }

    setBusyStep('encryptDek');
    try {
      const keyManifest = await encryptManifestWithPerRecipientKek(
        setups,
        dekMaterial,
      );
      keyManifestRef.current = keyManifest;

      const entriesInOrder = setups.map((r) => keyManifest[r.keyId]);
      const wrapIvLines = entriesInOrder.map((entry) => entry.iv);
      const encryptedDekLines = entriesInOrder.map(
        (entry) => entry.encryptedDek,
      );
      setEncryptedDekIvOutput(joinLinesWithPaddedIndices(wrapIvLines));
      setEncryptedDekOutput(joinLinesWithPaddedIndices(encryptedDekLines));

      const firstEntry = entriesInOrder[0];
      const firstKekRaw = await crypto.subtle.exportKey('raw', setups[0].kek);
      setEncryptDekExample({
        recipientLabel: '001',
        kekBase64: bytesToBase64(new Uint8Array(firstKekRaw)),
        dekBase64: bytesToBase64(new Uint8Array(dekMaterial.rawDek)),
        encryptedDekIvBase64: firstEntry.iv,
        encryptedDekBase64: firstEntry.encryptedDek,
      });
    } catch (e) {
      clearEncryptedDekOutputs();
      setError(e instanceof Error ? e.message : 'DEK encryption failed.');
    } finally {
      setBusyStep(null);
    }
  }, [clearEncryptedDekOutputs, clearError]);

  const runBuildManifest = useCallback(async () => {
    clearError();
    clearSignedPayloadDisplay();
    assemblyRef.current = null;
    setAssemblyOutput('');

    const senderIdentity = keys?.senderIdentity;
    if (!senderIdentity) {
      setError('Keys are not ready.');
      setErrorStep('manifest');
      return;
    }

    const encryptedContent = encryptedContentRef.current;
    if (!encryptedContent) {
      setError('Generate DEK and encrypt the message first (step 1).');
      setErrorStep('manifest');
      return;
    }

    const keyManifest = keyManifestRef.current;
    if (!keyManifest) {
      setError('Encrypt the DEK per recipient first (step 5).');
      setErrorStep('manifest');
      return;
    }

    setBusyStep('manifest');
    try {
      // v10: the sender key is the ML-DSA-65 public key; there is no
      // ephemeral agreement public key (ML-KEM replaces ephemeral ECDH).
      const assembly = await buildManifestAssembly(
        senderIdentity.mlDsaPublicKey,
        encryptedContent,
        keyManifest,
      );
      assemblyRef.current = assembly;
      setAssemblyOutput(stringifyManifestPayloadForDisplay(assembly));
    } catch (e) {
      assemblyRef.current = null;
      setAssemblyOutput('');
      setError(e instanceof Error ? e.message : 'Manifest assembly failed.');
      setErrorStep('manifest');
    } finally {
      setBusyStep(null);
    }
  }, [keys?.senderIdentity, clearSignedPayloadDisplay, clearError]);

  const runSignManifest = useCallback(async () => {
    clearError();
    clearSignedPayloadDisplay();

    const senderIdentity = keys?.senderIdentity;
    const signableBody = assemblyRef.current;
    if (!senderIdentity) {
      setError('Keys are not ready.');
      setErrorStep('signManifest');
      return;
    }
    if (!signableBody) {
      setError('Assemble the manifest JSON first (step 6).');
      setErrorStep('signManifest');
      return;
    }

    setBusyStep('signManifest');
    try {
      await withUploadedPrivateKey(async (material) => {
        assertUploadedPrivateKeyMatchesKeyId(
          material,
          senderIdentity.keyId,
          'Uploaded private key does not match your stored public key.',
        );

        // v10: ML-DSA-65 (FIPS 204) signing — synchronous, over the canonical
        // body `{version, wrap, senderMlDsaPublicKey, encryptedContent}`.
        const senderSignature = signManifestBody(
          material.mlDsaSignPrivateKey,
          signableBody,
        );
        setSenderSignatureOutput(senderSignature);
        const signedPayload = { senderSignature, ...signableBody };
        const signedJson = JSON.stringify(signedPayload);
        signedPayloadReadyRef.current = true;
        setSignedPayloadJson(signedJson);
        setAesOutput(stringifyManifestPayloadForDisplay(signedPayload));
      });
    } catch (e) {
      if (isPrivateKeyFileSelectionCancelled(e)) {
        return;
      }
      signedPayloadReadyRef.current = false;
      setError(e instanceof Error ? e.message : 'Manifest signing failed.');
      setErrorStep('signManifest');
      setSignedPayloadJson('');
      setAesOutput('');
      setSenderSignatureOutput('');
    } finally {
      setBusyStep(null);
    }
  }, [keys?.senderIdentity, clearSignedPayloadDisplay, clearError]);

  const runAllSteps = useCallback(async () => {
    clearError();
    await runGenerateDekAndEncrypt();
    if (!encryptedContentRef.current) return;

    await runKemEncapsulation();
    if (!kemEncapsulationsRef.current) return;

    await runImportHkdfMaterial();
    if (!hkdfMaterialKeysRef.current) return;

    await runDeriveAesKeks();
    if (!kekSetupsRef.current) return;

    await runEncryptDekPerRecipient();
    if (!keyManifestRef.current) return;

    await runBuildManifest();
    if (!assemblyRef.current) return;
  }, [
    clearError,
    runGenerateDekAndEncrypt,
    runKemEncapsulation,
    runImportHkdfMaterial,
    runDeriveAesKeks,
    runEncryptDekPerRecipient,
    runBuildManifest,
  ]);

  const startRunAllSteps = useCallback(() => {
    if (runAllBusy || busyStep !== null) return;
    setRunAllBusy(true);
    window.setTimeout(() => {
      runAllSteps().finally(() => setRunAllBusy(false));
    }, 0);
  }, [runAllBusy, busyStep, runAllSteps]);

  const canRunAllSteps = keysReady && busyStep === null && !runAllBusy;

  return {
    keysLoading,
    keysReady,
    kemCiphertextOutput,
    kemSharedSecretOutput,
    hkdfMaterialOutput,
    hkdfSaltOutput,
    aesKekOutput,
    aesDekOutput,
    aesContentIvOutput,
    aesContentCiphertextOutput,
    encryptedDekIvOutput,
    encryptedDekOutput,
    encryptContentExample,
    kemEncapsulationExample,
    importHkdfMaterialExample,
    deriveKekExample,
    encryptDekExample,
    assemblyOutput,
    senderSignatureOutput,
    aesOutput,
    signedPayloadJson,
    error,
    errorStep,
    busyStep,
    runAllBusy,
    resetSteps,
    runAllSteps,
    startRunAllSteps,
    canRunAllSteps,
    runKemEncapsulation,
    runImportHkdfMaterial,
    runDeriveAesKeks,
    runGenerateDekAndEncrypt,
    runEncryptDekPerRecipient,
    runBuildManifest,
    runSignManifest,
    canRunImportHkdfMaterial: Boolean(kemCiphertextOutput),
    canRunDeriveKeks: Boolean(hkdfMaterialOutput),
    hasKeksDone: Boolean(aesKekOutput),
    hasEncryptedContentDone: Boolean(aesContentCiphertextOutput),
    hasEncryptedDekDone: Boolean(encryptedDekOutput),
    hasAssemblyDone: Boolean(assemblyOutput),
    hasManifestSignedDone: Boolean(senderSignatureOutput),
  };
}
