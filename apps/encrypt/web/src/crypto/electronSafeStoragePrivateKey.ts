import {
  beginElectronPrivateKeySession,
  clearElectronSafeStoragePrivateKeys,
  hasElectronStoredPrivateKey,
  hasPlatformSafeStorageBridge,
  importElectronPrivateKeyForAccount,
  isElectronKeychainLockedError,
  isElectronKeychainSessionError,
  isElectronPrivateKeyEncryptionAvailable,
  loadPrivateKeyJwkFromElectronSafeStorage,
  persistPrivateKeyJwkToElectronSafeStorage,
  registerElectronPrivateKey,
  warmSessionPrivateKeyFromSafeStorage,
  ELECTRON_STORED_KEY_UNLOCK_FAILED,
  ELECTRON_KEYCHAIN_LOCKED,
  ELECTRON_KEYCHAIN_LOOKUP_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_OPERATION_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_SESSION_NOT_BOUND,
  ELECTRON_KEYCHAIN_UNAVAILABLE,
  getElectronPrivateKeyEncryptionStatus,
} from '@encrypt/platform';
import { importUploadedPrivateKeyMaterial } from '@encrypt/core/crypto/privateKeyMaterial';
import type { PrivateKeyEnvelope } from '@encrypt/core/crypto/pq/pqKeyEnvelope';
import { isElectronApp } from '@encrypt/platform/isElectronApp';

export {
  beginElectronPrivateKeySession,
  clearElectronSafeStoragePrivateKeys,
  hasElectronStoredPrivateKey,
  hasPlatformSafeStorageBridge,
  importElectronPrivateKeyForAccount,
  isElectronKeychainLockedError,
  isElectronKeychainSessionError,
  isElectronPrivateKeyEncryptionAvailable,
  loadPrivateKeyJwkFromElectronSafeStorage,
  persistPrivateKeyJwkToElectronSafeStorage,
  registerElectronPrivateKey,
  warmSessionPrivateKeyFromSafeStorage,
  ELECTRON_STORED_KEY_UNLOCK_FAILED,
  ELECTRON_KEYCHAIN_LOCKED,
  ELECTRON_KEYCHAIN_LOOKUP_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_OPERATION_NOT_ALLOWED,
  ELECTRON_KEYCHAIN_SESSION_NOT_BOUND,
  ELECTRON_KEYCHAIN_UNAVAILABLE,
  getElectronPrivateKeyEncryptionStatus,
};

function syncPlatformLoggedInKeySession(keyId: string): void {
  if (!hasPlatformSafeStorageBridge()) {
    return;
  }

  if (isElectronApp() && window.electron) {
    window.electron.setTrayAuthState({
      isLoggedIn: true,
      keyId,
    });
    return;
  }

  window.capacitorBridge?.setAuthState({
    isLoggedIn: true,
    keyId,
  });
}

/**
 * Register the sign-in private key envelope with safeStorage + session state.
 *
 * Proposal: `registerElectronPrivateKeyEnvelopeOnLogin` — name kept for
 * call-site continuity.
 */
export async function registerElectronPrivateKeyOnLogin(
  envelope: PrivateKeyEnvelope,
): Promise<void> {
  if (!hasPlatformSafeStorageBridge()) {
    return;
  }

  const material = importUploadedPrivateKeyMaterial(envelope);
  syncPlatformLoggedInKeySession(material.keyId);
  await registerElectronPrivateKey(envelope);
}
