import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generateMlDsa65KeyPair,
  type MlDsaKeyPair,
} from '@encrypt/core/crypto/pq/pqMlDsa';
import {
  generateMlKem768KeyPair,
  type MlKemKeyPair,
} from '@encrypt/core/crypto/pq/pqMlKem';
import {
  createPrivateKeyEnvelope,
  type PrivateKeyEnvelope,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { createSignedBindingCredential } from '@encrypt/core/crypto/pq/pqBindingCredential';
import type { PublicKeyMaterial } from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import type { ManifestSenderIdentity } from '@encrypt/core/types/manifest';
import {
  deleteStoredPublicKeyForUsername,
  loadStoredPublicKeyMaterial,
  markPrivateKeyDownloadedForUsername,
  publicKeyMaterialFromStoredRecord,
  saveStoredPublicKeyForUsername,
  senderIdentityFromStoredRecord,
} from '@/services/db/storedPublicKeys.ts';
import { bytesToBase64 } from '@/utils/bytes.ts';
import {
  hasPlatformSafeStorageBridge,
  registerElectronPrivateKey,
} from '@/crypto/electronSafeStoragePrivateKey.ts';
import { markOnboardingComplete } from '@/components/providers/AuthProvider.tsx';
import { useAuth } from '@/hooks/useAuth.ts';
import { downloadJsonFile } from '@/utils/downloadJson.ts';
import { privateKeyDownloadFilename } from '@/utils/privateKeyFilename.ts';

export type UseKeysReturn = {
  loading: boolean;
  /**
   * The signed-in user's v10 identity (keyId + ML-DSA-65 + ML-KEM-768 public
   * keys). Proposal: `senderIdentity` replaces the v9 `publicKey`/`publicKeyJwk`
   * pair — the identity is now a PQ key pair, not a single ECDH key.
   */
  senderIdentity: ManifestSenderIdentity | null;
  /**
   * The signed-in user's full exchange artifact (public keys + signed
   * binding credential) — for paste-ready export (dialog, tray, deep link)
   * without re-signing. Proposal: `senderPublicKeyMaterial`.
   */
  senderMaterial: PublicKeyMaterial | null;
  /** True when the user must download their private key before using the app. */
  needsPrivateKeyDownload: boolean;
  /** Private key envelope offered for download during first-time setup. */
  pendingPrivateKeyEnvelope: PrivateKeyEnvelope | null;
  /** Filename for the pending private key download, if any. */
  privateKeyDownloadFilename: string | null;
  /** True after the user has downloaded and saved their private key in IndexedDB. */
  privateKeySaved: boolean;
  /** Ensure a pending private key exists for the download page. */
  ensurePendingPrivateKey: () => Promise<void>;
  /** Trigger the private key file download and mark it saved in IndexedDB. */
  downloadPendingPrivateKey: () => Promise<string>;
};

type PreparedKeys = {
  identity: ManifestSenderIdentity | null;
  material: PublicKeyMaterial | null;
  pendingDownload: boolean;
  savedToDb: boolean;
  privateEnvelope: PrivateKeyEnvelope | null;
  downloadFilename: string | null;
};

type GeneratedKeyMaterial = {
  mlDsaKeyPair: MlDsaKeyPair;
  mlKemKeyPair: MlKemKeyPair;
};

function generateV10KeyMaterial(): GeneratedKeyMaterial {
  return {
    mlDsaKeyPair: generateMlDsa65KeyPair(),
    mlKemKeyPair: generateMlKem768KeyPair(),
  };
}

async function createAndPersistPublicKeyPendingDownload(
  username: string,
): Promise<{
  identity: ManifestSenderIdentity;
  material: PublicKeyMaterial;
  privateEnvelope: PrivateKeyEnvelope;
  downloadFilename: string;
}> {
  const { mlDsaKeyPair, mlKemKeyPair } = generateV10KeyMaterial();
  const downloadFilename = privateKeyDownloadFilename(username);
  const keyId = mlDsaPublicKeyKeyId(mlDsaKeyPair.mlDsaPublicKey);

  // The binding credential is signed once here, at key generation, and
  // travels with the stored record + every export of the public material —
  // the offline guarantee that the ML-DSA key signs the KEM key usage
  // (ADR 0024 Decision; migration plan §6.1).
  const bindingCredential = createSignedBindingCredential(
    {
      keyId,
      mlKemPublicKey: bytesToBase64(mlKemKeyPair.mlKemPublicKey),
    },
    mlDsaKeyPair.mlDsaPrivateKey,
  );

  await saveStoredPublicKeyForUsername(
    username,
    mlDsaKeyPair.mlDsaPublicKey,
    mlKemKeyPair.mlKemPublicKey,
    bindingCredential,
    false,
  );

  const identity: ManifestSenderIdentity = {
    keyId,
    mlDsaPublicKey: mlDsaKeyPair.mlDsaPublicKey,
    mlKemPublicKey: mlKemKeyPair.mlKemPublicKey,
  };

  const material: PublicKeyMaterial = {
    keyId,
    mlDsaPublicKey: bytesToBase64(mlDsaKeyPair.mlDsaPublicKey),
    mlKemPublicKey: bytesToBase64(mlKemKeyPair.mlKemPublicKey),
    bindingCredential,
  };

  const privateEnvelope = createPrivateKeyEnvelope({
    mlDsaPrivateKey: mlDsaKeyPair.mlDsaPrivateKey,
    mlKemPrivateKey: mlKemKeyPair.mlKemPrivateKey,
  });

  return {
    identity,
    material,
    privateEnvelope,
    downloadFilename,
  };
}

async function loadExistingKeys(
  username: string,
): Promise<PreparedKeys | null> {
  const stored = await loadStoredPublicKeyMaterial(username);
  if (!stored) {
    return null;
  }

  if (stored.privateKeyDownloaded === false) {
    return {
      identity: senderIdentityFromStoredRecord(stored),
      material: publicKeyMaterialFromStoredRecord(stored),
      pendingDownload: true,
      savedToDb: false,
      privateEnvelope: null,
      downloadFilename: privateKeyDownloadFilename(username),
    };
  }

  return {
    identity: senderIdentityFromStoredRecord(stored),
    material: publicKeyMaterialFromStoredRecord(stored),
    pendingDownload: false,
    savedToDb: false,
    privateEnvelope: null,
    downloadFilename: null,
  };
}

async function ensureOnboardingKeys(username: string): Promise<PreparedKeys> {
  const stored = await loadStoredPublicKeyMaterial(username);

  if (!stored || stored.privateKeyDownloaded === false) {
    if (stored) {
      await deleteStoredPublicKeyForUsername(username);
    }
    const created = await createAndPersistPublicKeyPendingDownload(username);
    return {
      identity: created.identity,
      material: created.material,
      pendingDownload: true,
      savedToDb: false,
      privateEnvelope: created.privateEnvelope,
      downloadFilename: created.downloadFilename,
    };
  }

  return {
    identity: senderIdentityFromStoredRecord(stored),
    material: publicKeyMaterialFromStoredRecord(stored),
    pendingDownload: false,
    savedToDb: false,
    privateEnvelope: null,
    downloadFilename: null,
  };
}

function applyPreparedKeys(
  prepared: PreparedKeys,
  setters: {
    setSenderIdentity: (identity: ManifestSenderIdentity | null) => void;
    setSenderMaterial: (material: PublicKeyMaterial | null) => void;
    setNeedsPrivateKeyDownload: (value: boolean) => void;
    setPrivateKeySaved: (value: boolean) => void;
    setPendingPrivateKeyEnvelope: (envelope: PrivateKeyEnvelope | null) => void;
    setPrivateKeyDownloadFilenameState: (filename: string | null) => void;
  },
) {
  setters.setSenderIdentity(prepared.identity);
  setters.setSenderMaterial(prepared.material);
  setters.setNeedsPrivateKeyDownload(prepared.pendingDownload);
  setters.setPrivateKeySaved(prepared.savedToDb);
  setters.setPendingPrivateKeyEnvelope(prepared.privateEnvelope);
  setters.setPrivateKeyDownloadFilenameState(prepared.downloadFilename);
}

/**
 * Browser v10 public key material + IndexedDB persistence, scoped to the
 * logged-in user. Loads existing keys on sign-in; new key pairs are created
 * only via `ensurePendingPrivateKey` on the first-time download page.
 */
export function useKeys(): UseKeysReturn {
  const { user } = useAuth();
  const [senderIdentity, setSenderIdentity] =
    useState<ManifestSenderIdentity | null>(null);
  const [senderMaterial, setSenderMaterial] =
    useState<PublicKeyMaterial | null>(null);
  const [needsPrivateKeyDownload, setNeedsPrivateKeyDownload] = useState(false);
  const [privateKeySaved, setPrivateKeySaved] = useState(false);
  const [pendingPrivateKeyEnvelope, setPendingPrivateKeyEnvelope] =
    useState<PrivateKeyEnvelope | null>(null);
  const [privateKeyDownloadFilenameState, setPrivateKeyDownloadFilenameState] =
    useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const ensuringRef = useRef<Promise<PreparedKeys> | null>(null);
  const [prevUsername, setPrevUsername] = useState<string | undefined>(
    undefined,
  );

  const username = user?.username;

  function resetKeysState() {
    setSenderIdentity(null);
    setSenderMaterial(null);
    setNeedsPrivateKeyDownload(false);
    setPrivateKeySaved(false);
    setPendingPrivateKeyEnvelope(null);
    setPrivateKeyDownloadFilenameState(null);
    setLoading(true);
  }

  const runEnsureOnboardingKeys = useCallback(async (username: string) => {
    if (!ensuringRef.current) {
      ensuringRef.current = ensureOnboardingKeys(username).finally(() => {
        ensuringRef.current = null;
      });
    }
    return ensuringRef.current;
  }, []);

  const ensurePendingPrivateKey = useCallback(async () => {
    const username = user?.username;
    if (!username) return;

    setLoading(true);
    try {
      const prepared = await runEnsureOnboardingKeys(username);
      applyPreparedKeys(prepared, {
        setSenderIdentity,
        setSenderMaterial,
        setNeedsPrivateKeyDownload,
        setPrivateKeySaved,
        setPendingPrivateKeyEnvelope,
        setPrivateKeyDownloadFilenameState,
      });
      if (hasPlatformSafeStorageBridge() && prepared.privateEnvelope) {
        await registerElectronPrivateKey(prepared.privateEnvelope);
      }
    } finally {
      setLoading(false);
    }
  }, [user?.username, runEnsureOnboardingKeys]);

  if (username !== prevUsername) {
    setPrevUsername(username);
    if (!username) {
      resetKeysState();
    }
  }

  useEffect(() => {
    if (!username) {
      return;
    }

    let cancelled = false;

    async function init(activeUsername: string) {
      setLoading(true);
      try {
        const prepared = await loadExistingKeys(activeUsername);
        if (cancelled) return;
        if (prepared) {
          applyPreparedKeys(prepared, {
            setSenderIdentity,
            setSenderMaterial,
            setNeedsPrivateKeyDownload,
            setPrivateKeySaved,
            setPendingPrivateKeyEnvelope,
            setPrivateKeyDownloadFilenameState,
          });
          if (!prepared.pendingDownload) {
            markOnboardingComplete();
          }
          return;
        }

        setSenderIdentity(null);
        setSenderMaterial(null);
        setNeedsPrivateKeyDownload(false);
        setPrivateKeySaved(false);
        setPendingPrivateKeyEnvelope(null);
        setPrivateKeyDownloadFilenameState(null);
      } catch {
        if (!cancelled) {
          setSenderIdentity(null);
          setSenderMaterial(null);
          setNeedsPrivateKeyDownload(false);
          setPrivateKeySaved(false);
          setPendingPrivateKeyEnvelope(null);
          setPrivateKeyDownloadFilenameState(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void init(username);

    return () => {
      cancelled = true;
    };
  }, [username]);

  const downloadPendingPrivateKey = useCallback(async () => {
    const username = user?.username;
    if (!username || !pendingPrivateKeyEnvelope) {
      throw new Error('No private key is available to download.');
    }

    const filename =
      privateKeyDownloadFilenameState ?? privateKeyDownloadFilename(username);
    const savedToMessage = await downloadJsonFile(
      pendingPrivateKeyEnvelope,
      filename,
    );
    await markPrivateKeyDownloadedForUsername(username);

    if (hasPlatformSafeStorageBridge()) {
      // Keys are already written to secure storage in ensurePendingPrivateKey; re-register is
      // idempotent and only warms cache if the user skipped auto-prepare.
      await registerElectronPrivateKey(pendingPrivateKeyEnvelope);
    }

    setPrivateKeySaved(true);
    setPendingPrivateKeyEnvelope(null);
    return savedToMessage;
  }, [
    user?.username,
    pendingPrivateKeyEnvelope,
    privateKeyDownloadFilenameState,
  ]);

  return {
    loading,
    senderIdentity,
    senderMaterial,
    needsPrivateKeyDownload,
    privateKeySaved,
    pendingPrivateKeyEnvelope,
    privateKeyDownloadFilename: privateKeyDownloadFilenameState,
    ensurePendingPrivateKey,
    downloadPendingPrivateKey,
  };
}
