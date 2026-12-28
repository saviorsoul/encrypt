import { useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useKeysContext } from '@/hooks/useKeysContext.ts';
import {
  MOCK_EXTERNAL_RECIPIENT_COUNT,
  MockExternalRecipientContext,
} from '@/components/providers/MockExternalRecipientProvider.tsx';
import type { DemoParentFeedMessage } from '@/crypto/demoFeedCommentPoC.ts';
import {
  deriveAesGcmKekFromHkdfMaterial,
  encryptManifestWithPerRecipientKek,
  encapsulateMlKemForRecipients,
  importSharedSecretAsHkdfKeyMaterial,
  recipientsIncludingSender,
  type ManifestRecipientKeys,
  type ManifestRecipientKeysWithKek,
  type PerRecipientKemEncapsulation,
} from '@/crypto/manifestEncrypt.ts';
import {
  decryptDekFromManifestPayload,
  parseManifestPayload,
} from '@/crypto/manifestDecrypt.ts';
import { signManifestShareBody } from '@/crypto/manifestShare.ts';
import { verifyManifestSignature } from '@/crypto/manifestSign.ts';
import { manifestKekHkdfInfo } from '@encrypt/core/crypto/kekBinding';
import { mlDsaPublicKeyToBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import type { MlKemSharedSecret } from '@encrypt/core/crypto/pq/pqMlKem';
import type {
  ManifestShareSignableBody,
  ManifestShareWirePayload,
} from '@/types/manifestShare.ts';
import {
  MANIFEST_SHARE_VERSION,
  MANIFEST_SHARE_WRAP,
} from '@/constants/manifestShare.ts';
import { assembleShareExportPayloadJson } from '@/crypto/exportFeedMessage.ts';
import { assertUploadedPrivateKeyMatchesKeyId } from '@/crypto/privateKeyMaterial.ts';
import {
  isPrivateKeyFileSelectionCancelled,
  withUploadedPrivateKey,
} from '@/crypto/privateKeyFile.ts';
import type { KeyManifestMap } from '@/types/manifest.ts';
import { bytesToBase64 } from '@/utils/bytes.ts';
import { stringifyManifestPayloadForDisplay } from '@/utils/formatManifestJsonForDisplay.ts';
import { joinLinesWithPaddedIndices } from '@/utils/joinLinesWithPaddedIndices.ts';

/** Copy a KEM secret into a standalone ArrayBuffer for WebCrypto digest. */
function kemSecretBuffer(secret: MlKemSharedSecret): ArrayBuffer {
  return secret.slice().buffer as ArrayBuffer;
}

/**
 * Share v2 step 2 example: one recipient's ML-KEM-768 encapsulation.
 *
 * Proposal: rename from `ShareEcdheSharedSecretExample` — the sharer
 * re-encapsulates fresh KEM ciphertexts per new recipient; there is no
 * ephemeral ECDH key pair (ADR 0024).
 */
export type ShareKemEncapsulationExample = {
  recipientLabel: string;
  recipientMlKemPublicKeyBase64: string;
  kemCiphertextBase64: string;
  kemSharedSecretBase64: string;
};

export type ShareImportHkdfMaterialExample = {
  recipientLabel: string;
  sharedSecretBase64: string;
  hkdfMaterialFingerprintBase64: string;
};

export type ShareDeriveKekExample = {
  recipientLabel: string;
  hkdfMaterialFingerprintBase64: string;
  hkdfSaltBase64: string;
  kekBase64: string;
};

export type ShareRewrapDekExample = {
  recipientLabel: string;
  kekBase64: string;
  dekBase64: string;
  encryptedDekIvBase64: string;
  encryptedDekBase64: string;
};

type ShareBusyStep =
  | 'deriveDek'
  /**
   * Proposal: rename from `'ecdhe'` — step 2 is now ML-KEM encapsulation
   * (kept short; the step-UI busy key).
   */
  | 'kem'
  | 'hkdfImport'
  | 'deriveKek'
  | 'rewrapDek'
  | 'assemble'
  | 'sign';

/**
 * v10 share step-by-step flow (ADR 0024 / plan §6.3):
 *
 * 1. Recover the parent DEK through the sharer's own shard (ML-KEM decapsulation)
 * 2. Fresh ML-KEM encapsulation per new recipient + sharer (replaces ECDH)
 * 3. KEM secret → HKDF key material (unchanged)
 * 4. HKDF-expand → per-recipient KEK + random salt (unchanged)
 * 5. AES-GCM re-wrap the DEK (shards gain `kemCiphertext`)
 * 6. Share v2 signable body (`sharerMlDsaPublicKey`; no ephemeral key)
 * 7. ML-DSA-65 signature over the share body (replaces ES256)
 */
export function useShareFeedMessageSteps(demo: DemoParentFeedMessage | null) {
  const keys = useKeysContext();
  const mockExternal = useContext(MockExternalRecipientContext);

  const rawDekRef = useRef<ArrayBuffer | null>(null);
  /**
   * ML-KEM encapsulations from step 2 (ciphertext + shared secret per
   * recipient, including the sharer). Replaces the v9
   * `ephemeralAgreementRef` + `sharedSecretsRef` pair.
   *
   * Proposal: `kemEncapsulationsRef` — kept as the step-2 cache.
   */
  const kemEncapsulationsRef = useRef<Array<
    ManifestRecipientKeys & PerRecipientKemEncapsulation
  > | null>(null);
  const hkdfMaterialKeysRef = useRef<CryptoKey[] | null>(null);
  const kekSetupsRef = useRef<ManifestRecipientKeysWithKek[] | null>(null);
  const keyManifestRef = useRef<KeyManifestMap | null>(null);
  const allRecipientsRef = useRef<ManifestRecipientKeys[] | null>(null);
  const signableBodyRef = useRef<ManifestShareSignableBody | null>(null);

  const [dekOutput, setDekOutput] = useState('');
  const [parentVerified, setParentVerified] = useState(false);
  /** Per-recipient KEM ciphertexts (Base64 lines) — go into the share shards. */
  const [kemCiphertextOutput, setKemCiphertextOutput] = useState('');
  /** Per-recipient KEM shared secrets (Base64 lines) — HKDF input, never stored. */
  const [kemSharedSecretOutput, setKemSharedSecretOutput] = useState('');
  const [kemEncapsulationExample, setKemEncapsulationExample] =
    useState<ShareKemEncapsulationExample | null>(null);
  const [hkdfMaterialOutput, setHkdfMaterialOutput] = useState('');
  const [importHkdfMaterialExample, setImportHkdfMaterialExample] =
    useState<ShareImportHkdfMaterialExample | null>(null);
  const [hkdfSaltOutput, setHkdfSaltOutput] = useState('');
  const [aesKekOutput, setAesKekOutput] = useState('');
  const [deriveKekExample, setDeriveKekExample] =
    useState<ShareDeriveKekExample | null>(null);
  const [encryptedDekIvOutput, setEncryptedDekIvOutput] = useState('');
  const [encryptedDekOutput, setEncryptedDekOutput] = useState('');
  const [rewrapDekExample, setRewrapDekExample] =
    useState<ShareRewrapDekExample | null>(null);
  const [assemblyOutput, setAssemblyOutput] = useState('');
  const [sharerSignatureOutput, setSharerSignatureOutput] = useState('');
  const [shareCoreJson, setShareCoreJson] = useState('');
  const [exportPayloadJson, setExportPayloadJson] = useState('');
  const [exportPayloadDisplay, setExportPayloadDisplay] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorStep, setErrorStep] = useState<ShareBusyStep | null>(null);
  const [busyStep, setBusyStep] = useState<ShareBusyStep | null>(null);

  const mockRecipients = useMemo(
    () => mockExternal?.recipients ?? [],
    [mockExternal?.recipients],
  );

  const demoReady = Boolean(demo);
  const keysReady = Boolean(
    keys?.senderIdentity &&
    mockRecipients.length === MOCK_EXTERNAL_RECIPIENT_COUNT &&
    mockRecipients.every((r) => r.mlKemPublicKey && r.keyId),
  );
  const keysLoading =
    Boolean(keys?.loading ?? true) || Boolean(mockExternal?.loading ?? true);

  const clearError = useCallback(() => {
    setError(null);
    setErrorStep(null);
  }, []);

  const clearFromSign = useCallback(() => {
    setSharerSignatureOutput('');
    setShareCoreJson('');
    setExportPayloadJson('');
    setExportPayloadDisplay('');
  }, []);

  const clearFromAssemble = useCallback(() => {
    signableBodyRef.current = null;
    setAssemblyOutput('');
    clearFromSign();
  }, [clearFromSign]);

  const clearFromRewrapDek = useCallback(() => {
    keyManifestRef.current = null;
    setEncryptedDekIvOutput('');
    setEncryptedDekOutput('');
    setRewrapDekExample(null);
    clearFromAssemble();
  }, [clearFromAssemble]);

  const clearFromDeriveKek = useCallback(() => {
    kekSetupsRef.current = null;
    setHkdfSaltOutput('');
    setAesKekOutput('');
    setDeriveKekExample(null);
    clearFromRewrapDek();
  }, [clearFromRewrapDek]);

  const clearFromHkdfImport = useCallback(() => {
    hkdfMaterialKeysRef.current = null;
    setHkdfMaterialOutput('');
    setImportHkdfMaterialExample(null);
    clearFromDeriveKek();
  }, [clearFromDeriveKek]);

  const clearFromKemEncapsulation = useCallback(() => {
    kemEncapsulationsRef.current = null;
    allRecipientsRef.current = null;
    setKemCiphertextOutput('');
    setKemSharedSecretOutput('');
    setKemEncapsulationExample(null);
    clearFromHkdfImport();
  }, [clearFromHkdfImport]);

  const clearFromDeriveDek = useCallback(() => {
    rawDekRef.current = null;
    setDekOutput('');
    setParentVerified(false);
    clearFromKemEncapsulation();
  }, [clearFromKemEncapsulation]);

  const runDeriveDek = useCallback(async () => {
    clearError();
    clearFromDeriveDek();

    if (!demo) {
      setError('Demo feed post is not ready.');
      setErrorStep('deriveDek');
      return;
    }

    setBusyStep('deriveDek');
    try {
      const parentPayload = demo.parentPayload;
      const parentManifest = parseManifestPayload(parentPayload);
      // v10: ML-DSA-65 verification — synchronous, fail-closed.
      verifyManifestSignature(parentManifest);
      setParentVerified(true);

      await withUploadedPrivateKey(async (material) => {
        assertUploadedPrivateKeyMatchesKeyId(
          material,
          demo.recipientKeyId,
          'Uploaded private key does not match your stored public key.',
        );

        // v10: the sharer unwraps their own shard through ML-KEM
        // decapsulation of the shard's `kemCiphertext`.
        const rawDek = await decryptDekFromManifestPayload(
          parentPayload,
          material.keyId,
          material.mlKemPrivateKey,
        );
        rawDekRef.current = rawDek;
        setDekOutput(bytesToBase64(new Uint8Array(rawDek)));
      });
    } catch (e) {
      if (isPrivateKeyFileSelectionCancelled(e)) {
        return;
      }
      clearFromDeriveDek();
      setError(
        e instanceof Error ? e.message : 'Failed to derive message DEK.',
      );
      setErrorStep('deriveDek');
    } finally {
      setBusyStep(null);
    }
  }, [demo, clearFromDeriveDek, clearError]);

  /**
   * Step 2: fresh ML-KEM-768 encapsulation per new recipient + sharer.
   *
   * Proposal: rename from `runEcdhe` — share v2 re-encapsulates with
   * `ML-KEM.Encaps`; there is no ephemeral agreement key pair (ADR 0024).
   */
  const runKemEncapsulation = useCallback(async () => {
    clearError();
    clearFromKemEncapsulation();

    const senderIdentity = keys?.senderIdentity;
    if (!senderIdentity) {
      setError('Keys are not ready.');
      setErrorStep('kem');
      return;
    }

    if (!rawDekRef.current) {
      setError('Derive the message DEK first (step 1).');
      setErrorStep('kem');
      return;
    }

    if (mockRecipients.length !== MOCK_EXTERNAL_RECIPIENT_COUNT) {
      setError('Mock recipients are not ready.');
      setErrorStep('kem');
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
      clearFromKemEncapsulation();
      setError(e instanceof Error ? e.message : 'ML-KEM encapsulation failed.');
      setErrorStep('kem');
    } finally {
      setBusyStep(null);
    }
  }, [keys, mockRecipients, clearFromKemEncapsulation, clearError]);

  const runImportHkdfMaterial = useCallback(async () => {
    clearError();
    clearFromHkdfImport();

    const encapsulations = kemEncapsulationsRef.current;
    const allRecipients = allRecipientsRef.current;
    if (
      !encapsulations ||
      !allRecipients ||
      encapsulations.length !== allRecipients.length
    ) {
      setError('Run the ML-KEM encapsulation step first (step 2).');
      setErrorStep('hkdfImport');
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
      clearFromHkdfImport();
      setError(
        e instanceof Error ? e.message : 'HKDF key material import failed.',
      );
      setErrorStep('hkdfImport');
    } finally {
      setBusyStep(null);
    }
  }, [clearFromHkdfImport, clearError]);

  const runDeriveKeks = useCallback(async () => {
    clearError();
    clearFromDeriveKek();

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
      setErrorStep('deriveKek');
      return;
    }

    setBusyStep('deriveKek');
    try {
      const senderIdentity = keys?.senderIdentity;
      if (!senderIdentity) {
        setError('Keys are not ready.');
        setErrorStep('deriveKek');
        return;
      }
      const perRecipientKek = await Promise.all(
        materials.map((hkdfKeyMaterial, i) =>
          // ADR 0027: bind each KEK to the share wrap context
          // (sharer → new recipient).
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
      clearFromDeriveKek();
      setError(e instanceof Error ? e.message : 'HKDF KEK derivation failed.');
      setErrorStep('deriveKek');
    } finally {
      setBusyStep(null);
    }
  }, [keys, clearFromDeriveKek, clearError]);

  const runRewrapDek = useCallback(async () => {
    clearError();
    clearFromRewrapDek();

    const setups = kekSetupsRef.current;
    const allRecipients = allRecipientsRef.current;
    const rawDek = rawDekRef.current;
    if (!setups || !allRecipients || setups.length !== allRecipients.length) {
      setError('Derive per-recipient KEKs first (step 4).');
      setErrorStep('rewrapDek');
      return;
    }
    if (!rawDek) {
      setError('Derive the message DEK first (step 1).');
      setErrorStep('rewrapDek');
      return;
    }

    setBusyStep('rewrapDek');
    try {
      const keyManifest = await encryptManifestWithPerRecipientKek(setups, {
        rawDek,
      });
      keyManifestRef.current = keyManifest;

      const entriesInOrder = setups.map((r) => keyManifest[r.keyId]);
      const wrapIvLines = entriesInOrder.map((entry) => entry.iv);
      const encryptedDekLines = entriesInOrder.map(
        (entry) => entry.encryptedDek,
      );
      setEncryptedDekIvOutput(joinLinesWithPaddedIndices(wrapIvLines));
      setEncryptedDekOutput(joinLinesWithPaddedIndices(encryptedDekLines));

      const firstSetup = setups[0];
      const firstEntry = entriesInOrder[0];
      const firstKekRaw = await crypto.subtle.exportKey('raw', firstSetup.kek);
      setRewrapDekExample({
        recipientLabel: '001',
        kekBase64: bytesToBase64(new Uint8Array(firstKekRaw)),
        dekBase64: bytesToBase64(new Uint8Array(rawDek)),
        encryptedDekIvBase64: firstEntry.iv,
        encryptedDekBase64: firstEntry.encryptedDek,
      });
    } catch (e) {
      clearFromRewrapDek();
      setError(e instanceof Error ? e.message : 'DEK re-wrap failed.');
      setErrorStep('rewrapDek');
    } finally {
      setBusyStep(null);
    }
  }, [clearFromRewrapDek, clearError]);

  const runAssembleShare = useCallback(async () => {
    clearError();
    clearFromAssemble();

    if (!demo) {
      setError('Demo feed post is not ready.');
      setErrorStep('assemble');
      return;
    }

    const senderIdentity = keys?.senderIdentity;
    const keyManifest = keyManifestRef.current;
    if (!senderIdentity) {
      setError('Keys are not ready.');
      setErrorStep('assemble');
      return;
    }
    if (!keyManifest) {
      setError('Re-wrap the DEK per recipient first (step 5).');
      setErrorStep('assemble');
      return;
    }

    setBusyStep('assemble');
    try {
      // v10 share v2: the sharer's ML-DSA-65 public key replaces the v1
      // `sharerPublicJwk` (ECDH JWK) and the ephemeral agreement public key
      // disappears (ML-KEM encapsulations live in the shards).
      const signableBody: ManifestShareSignableBody = {
        version: MANIFEST_SHARE_VERSION,
        wrap: MANIFEST_SHARE_WRAP,
        parentMessageId: demo.messageId,
        sharerMlDsaPublicKey: mlDsaPublicKeyToBase64(
          senderIdentity.mlDsaPublicKey,
        ),
      };
      signableBodyRef.current = signableBody;

      setAssemblyOutput(stringifyManifestPayloadForDisplay(signableBody));
    } catch (e) {
      signableBodyRef.current = null;
      setAssemblyOutput('');
      setError(
        e instanceof Error ? e.message : 'Failed to assemble share payload.',
      );
      setErrorStep('assemble');
    } finally {
      setBusyStep(null);
    }
  }, [demo, keys, clearFromAssemble, clearError]);

  const runSignShare = useCallback(async () => {
    clearError();
    clearFromSign();

    if (!demo) {
      setError('Demo feed post is not ready.');
      setErrorStep('sign');
      return;
    }

    const senderIdentity = keys?.senderIdentity;
    const signableBody = signableBodyRef.current;
    const keyManifest = keyManifestRef.current;
    if (!senderIdentity) {
      setError('Keys are not ready.');
      setErrorStep('sign');
      return;
    }
    if (!signableBody) {
      setError('Assemble the share payload first (step 6).');
      setErrorStep('sign');
      return;
    }
    if (!keyManifest) {
      setError('Re-wrap the DEK per recipient first (step 5).');
      setErrorStep('sign');
      return;
    }

    setBusyStep('sign');
    try {
      await withUploadedPrivateKey(async (material) => {
        assertUploadedPrivateKeyMatchesKeyId(
          material,
          senderIdentity.keyId,
          'Uploaded private key does not match your stored public key.',
        );

        // v10: ML-DSA-65 (FIPS 204) signing — synchronous, over the canonical
        // body `{version, wrap, parentMessageId, sharerMlDsaPublicKey}`.
        const sharerSignature = signManifestShareBody(
          material.mlDsaSignPrivateKey,
          signableBody,
        );
        setSharerSignatureOutput(sharerSignature);

        const shareCore: ManifestShareWirePayload = {
          sharerSignature,
          ...signableBody,
        };
        const shareCoreJsonValue = JSON.stringify(shareCore);
        setShareCoreJson(shareCoreJsonValue);

        const exportJson = assembleShareExportPayloadJson(
          shareCoreJsonValue,
          keyManifest,
        );
        setExportPayloadJson(exportJson);
        setExportPayloadDisplay(
          stringifyManifestPayloadForDisplay(JSON.parse(exportJson)),
        );
      });
    } catch (e) {
      if (isPrivateKeyFileSelectionCancelled(e)) {
        return;
      }
      clearFromSign();
      setError(e instanceof Error ? e.message : 'Failed to sign share.');
      setErrorStep('sign');
    } finally {
      setBusyStep(null);
    }
  }, [demo, keys, clearFromSign, clearError]);

  return {
    demoReady,
    keysLoading,
    keysReady,
    dekOutput,
    parentVerified,
    kemCiphertextOutput,
    kemSharedSecretOutput,
    kemEncapsulationExample,
    hkdfMaterialOutput,
    importHkdfMaterialExample,
    hkdfSaltOutput,
    aesKekOutput,
    deriveKekExample,
    encryptedDekIvOutput,
    encryptedDekOutput,
    rewrapDekExample,
    assemblyOutput,
    sharerSignatureOutput,
    shareCoreJson,
    exportPayloadJson,
    exportPayloadDisplay,
    error,
    errorStep,
    busyStep,
    runDeriveDek,
    /** Proposal: rename from `runEcdhe` — v10 step 2 is ML-KEM encapsulation. */
    runKemEncapsulation,
    runImportHkdfMaterial,
    runDeriveKeks,
    runRewrapDek,
    runAssembleShare,
    runSignShare,
    /** Proposal: rename from `canRunEcdhe`. */
    canRunKemEncapsulation: Boolean(dekOutput),
    canRunImportHkdfMaterial: Boolean(kemSharedSecretOutput),
    canRunDeriveKek: Boolean(hkdfMaterialOutput),
    canRunRewrapDek: Boolean(aesKekOutput),
    canRunAssemble: Boolean(encryptedDekOutput),
    hasAssemblyDone: Boolean(assemblyOutput),
  };
}

export type ShareFeedMessageSteps = ReturnType<typeof useShareFeedMessageSteps>;
