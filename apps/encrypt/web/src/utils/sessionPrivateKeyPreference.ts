import { isCapacitorApp } from '@/utils/isCapacitorApp.ts';
import { isElectronApp } from '@/utils/isElectronApp.ts';
import { setPrivateKeyMemoryCacheEnabled } from '@encrypt/platform/sessionPrivateKeyStorage';

export const SESSION_PRIVATE_KEY_STORAGE_PREFERENCE_KEY =
  'encrypt-session-private-key-storage-enabled';

const ENABLED_VALUE = '1';
const DISABLED_VALUE = '0';

let enabledInMemory = false;
let initialized = false;

function usesPlatformSecureStorage(): boolean {
  return isElectronApp() || isCapacitorApp();
}

function readStoredPreference(): boolean | null {
  try {
    const value = localStorage.getItem(
      SESSION_PRIVATE_KEY_STORAGE_PREFERENCE_KEY,
    );
    if (value === ENABLED_VALUE) {
      return true;
    }
    if (value === DISABLED_VALUE) {
      return false;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Keep the platform memory-cache flag in sync with this preference.
 *
 * The platform cache (`cachePrivateKeyMaterial` / `getCachedPrivateKeyMaterial`)
 * gates on its own flag, which the app's session-private-key shim initializes
 * once at module load. Without this sync, preference changes made after load
 * (settings toggle, storage cleanup) would not take effect until a reload.
 */
function applyPreferenceToPlatformCache(enabled: boolean): void {
  setPrivateKeyMemoryCacheEnabled(enabled);
}

export function initSessionPrivateKeyStoragePreference(): boolean {
  if (usesPlatformSecureStorage()) {
    enabledInMemory = true;
  } else {
    const stored = readStoredPreference();
    enabledInMemory = stored ?? false;
  }
  initialized = true;
  applyPreferenceToPlatformCache(enabledInMemory);
  return enabledInMemory;
}

function ensureSessionPrivateKeyStoragePreferenceInitialized(): void {
  if (!initialized) {
    initSessionPrivateKeyStoragePreference();
  }
}

export function hasExplicitlyDisabledPrivateKeyStorage(): boolean {
  if (usesPlatformSecureStorage()) {
    return false;
  }
  return readStoredPreference() === false;
}

export function isSessionPrivateKeyStorageEnabled(): boolean {
  ensureSessionPrivateKeyStoragePreferenceInitialized();
  return enabledInMemory;
}

export function isPrivateKeyMemoryCacheEnabled(): boolean {
  if (usesPlatformSecureStorage()) {
    return true;
  }
  ensureSessionPrivateKeyStoragePreferenceInitialized();
  if (hasExplicitlyDisabledPrivateKeyStorage()) {
    return false;
  }
  return enabledInMemory;
}

export function setSessionPrivateKeyStorageEnabled(enabled: boolean): void {
  if (usesPlatformSecureStorage()) {
    enabledInMemory = true;
    initialized = true;
    applyPreferenceToPlatformCache(true);
    return;
  }

  enabledInMemory = enabled;
  initialized = true;
  applyPreferenceToPlatformCache(enabled);
  try {
    localStorage.setItem(
      SESSION_PRIVATE_KEY_STORAGE_PREFERENCE_KEY,
      enabled ? ENABLED_VALUE : DISABLED_VALUE,
    );
  } catch {
    /* ignore quota / privacy mode */
  }
}

export function clearSessionPrivateKeyStoragePreference(): void {
  if (usesPlatformSecureStorage()) {
    initialized = true;
    enabledInMemory = true;
    applyPreferenceToPlatformCache(true);
    return;
  }

  try {
    localStorage.removeItem(SESSION_PRIVATE_KEY_STORAGE_PREFERENCE_KEY);
  } catch {
    /* ignore */
  }
  initialized = true;
  enabledInMemory = false;
  applyPreferenceToPlatformCache(false);
}
