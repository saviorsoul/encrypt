import {
  privateKeyEnvelopeToText,
  tryParsePrivateKeyEnvelopeText,
  type PrivateKeyEnvelope,
} from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import {
  importUploadedPrivateKeyMaterial,
  PrivateKeyMismatchError,
} from '@encrypt/core/crypto/privateKeyMaterial';
import type { PrivateKeySafeStorageStatus } from './types.ts';
import {
  cachePrivateKeyMaterial,
  getCachedPrivateKeyMaterial,
} from './sessionPrivateKeyStorage.ts';
import { isElectronApp } from './isElectronApp.ts';
import { getPrivateKeySafeStorageBridge } from './platformBridge.ts';
import { setPrivateKeySafeStorageAuthState } from './privateKeySafeStorageSession.ts';
import {
  ELECTRON_KEYCHAIN_LOCKED,
  ELECTRON_KEYCHAIN_LOOKUP_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_OPERATION_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_SESSION_NOT_BOUND,
  ELECTRON_KEYCHAIN_UNAVAILABLE,
} from './privateKeySafeStorageSessionErrors.ts';

export {
  ELECTRON_KEYCHAIN_LOCKED,
  ELECTRON_KEYCHAIN_LOOKUP_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_OPERATION_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_SESSION_NOT_BOUND,
  ELECTRON_KEYCHAIN_UNAVAILABLE,
};

export const ELECTRON_STORED_KEY_UNLOCK_FAILED =
  'Could not unlock your private key from the OS keychain.';

const ELECTRON_KEYCHAIN_SESSION_ERRORS = new Set([
  ELECTRON_KEYCHAIN_LOCKED,
  ELECTRON_KEYCHAIN_UNAVAILABLE,
  ELECTRON_KEYCHAIN_SESSION_NOT_BOUND,
  ELECTRON_KEYCHAIN_OPERATION_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_LOOKUP_NOT_ALLOWED,
]);

export function hasPlatformSafeStorageBridge(): boolean {
  return Boolean(getPrivateKeySafeStorageBridge());
}

export function isElectronKeychainSessionError(error: unknown): boolean {
  return (
    error instanceof Error &&
    ELECTRON_KEYCHAIN_SESSION_ERRORS.has(error.message)
  );
}

export function isElectronKeychainLockedError(error: unknown): boolean {
  return error instanceof Error && error.message === ELECTRON_KEYCHAIN_LOCKED;
}

export async function getElectronPrivateKeyEncryptionStatus(): Promise<PrivateKeySafeStorageStatus | null> {
  if (!hasPlatformSafeStorageBridge()) {
    return null;
  }

  return getPrivateKeySafeStorageBridge()!.getStatus();
}

export async function isElectronPrivateKeyEncryptionAvailable(): Promise<boolean> {
  const status = await getElectronPrivateKeyEncryptionStatus();
  return status?.available ?? false;
}

export async function beginElectronPrivateKeySession(
  keyId: string,
): Promise<void> {
  if (!hasPlatformSafeStorageBridge() || !keyId) {
    return;
  }

  await getPrivateKeySafeStorageBridge()!.beginSession(keyId);
}

export async function hasElectronStoredPrivateKey(
  keyId: string,
): Promise<boolean> {
  if (!hasPlatformSafeStorageBridge()) {
    return false;
  }

  await beginElectronPrivateKeySession(keyId);
  return getPrivateKeySafeStorageBridge()!.has(keyId);
}

/**
 * Persist a private key envelope (ADR 0025) to the OS keychain.
 *
 * The bridge field is still called `jwkText` (it is opaque secret text), but
 * the payload is now the pretty-printed envelope. Proposal: rename the bridge
 * field to `keyText`/`secretText` in the next native-bridge revision.
 */
export async function persistPrivateKeyJwkToElectronSafeStorage(
  keyId: string,
  envelope: PrivateKeyEnvelope,
): Promise<void> {
  if (!hasPlatformSafeStorageBridge()) {
    return;
  }

  const available = await isElectronPrivateKeyEncryptionAvailable();
  if (!available) {
    throw new Error(
      'OS keychain is not available. Install and unlock GNOME Keyring, KWallet, or another supported secret service.',
    );
  }

  await beginElectronPrivateKeySession(keyId);
  const envelopeText = privateKeyEnvelopeToText(envelope);
  await getPrivateKeySafeStorageBridge()!.store(keyId, envelopeText);
}

/**
 * Load the stored private key envelope for `keyId` (null when absent or
 * unparseable).
 *
 * Proposal: `loadPrivateKeyEnvelopeFromElectronSafeStorage` — name kept for
 * call-site continuity.
 */
export async function loadPrivateKeyJwkFromElectronSafeStorage(
  keyId: string,
): Promise<PrivateKeyEnvelope | null> {
  if (!hasPlatformSafeStorageBridge() || !keyId) {
    return null;
  }

  await beginElectronPrivateKeySession(keyId);
  const result = await getPrivateKeySafeStorageBridge()!.load(keyId);
  if (!result?.jwkText) {
    return null;
  }

  const parsed = tryParsePrivateKeyEnvelopeText(result.jwkText);
  if (parsed.ok === false) {
    return null;
  }

  return parsed.envelope;
}

export function clearElectronSafeStoragePrivateKeys(): void {
  if (!hasPlatformSafeStorageBridge()) {
    return;
  }

  void getPrivateKeySafeStorageBridge()!.clearAllForCleanLocalData();
}

export function syncPlatformSafeStorageAuthState(keyId: string): void {
  setPrivateKeySafeStorageAuthState({ isLoggedIn: true, keyId });

  if (!hasPlatformSafeStorageBridge()) {
    return;
  }

  if (isElectronApp() && window.electron) {
    if (window.electron.setAuthState) {
      window.electron.setAuthState({ isLoggedIn: true, keyId });
      return;
    }

    window.electron.setTrayAuthState?.({
      canExportPublicKey: false,
      publicKeyText: null,
      isLoggedIn: true,
      keyId,
    });
    return;
  }

  window.capacitorBridge?.setAuthState?.({ isLoggedIn: true, keyId });
}

/**
 * Register the signed-in user's private key envelope with safeStorage.
 *
 * Proposal: `registerElectronPrivateKeyEnvelope` — name kept for call-site
 * continuity.
 */
export async function registerElectronPrivateKey(
  envelope: PrivateKeyEnvelope,
): Promise<void> {
  if (!hasPlatformSafeStorageBridge()) {
    return;
  }

  const material = importUploadedPrivateKeyMaterial(envelope);
  const cached = getCachedPrivateKeyMaterial();
  if (cached?.keyId === material.keyId) {
    return;
  }

  let alreadyStored: boolean;
  try {
    alreadyStored = await hasElectronStoredPrivateKey(material.keyId);
  } catch (error) {
    if (isElectronKeychainLockedError(error)) {
      cachePrivateKeyMaterial(material);
      return;
    }
    throw error;
  }

  if (alreadyStored) {
    cachePrivateKeyMaterial(material);
    return;
  }

  await persistPrivateKeyJwkToElectronSafeStorage(material.keyId, envelope);
  cachePrivateKeyMaterial(material);
}

/**
 * Import + register a picked private key envelope for an account, verifying
 * the envelope's keyId matches.
 *
 * Proposal: `importElectronPrivateKeyEnvelopeForAccount` — name kept.
 */
export async function importElectronPrivateKeyForAccount(
  keyId: string,
  envelope: PrivateKeyEnvelope,
): Promise<void> {
  const material = importUploadedPrivateKeyMaterial(envelope);
  if (material.keyId !== keyId) {
    throw new PrivateKeyMismatchError(
      'Selected private key does not match this account.',
    );
  }

  await registerElectronPrivateKey(envelope);
}

export async function warmSessionPrivateKeyFromSafeStorage(
  keyId: string,
): Promise<boolean> {
  if (getCachedPrivateKeyMaterial()) {
    return true;
  }

  await beginElectronPrivateKeySession(keyId);
  const hasStored = await getPrivateKeySafeStorageBridge()!.has(keyId);
  if (!hasStored) {
    return false;
  }

  const envelope = await loadPrivateKeyJwkFromElectronSafeStorage(keyId);
  if (!envelope) {
    return false;
  }

  const material = importUploadedPrivateKeyMaterial(envelope);
  cachePrivateKeyMaterial(material);
  return true;
}
