import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { setActivePrivateKeyId } from '@/crypto/activePrivateKeyId.ts';
// Spies target the real platform/core modules: the app-level shims
// (`@/crypto/*.ts`) are pure re-exports, so spying on their namespaces would
// not intercept the calls made inside `withUploadedPrivateKey`'s module graph.
import * as electronSafeStoragePrivateKey from '@encrypt/platform/electronSafeStoragePrivateKey';
import * as privateKeyMaterial from '@encrypt/core/crypto/privateKeyMaterial';
import * as privateKeyJwkPickers from '@encrypt/platform/privateKeyJwkPickers';
import { withUploadedPrivateKey } from '@/crypto/privateKeyFile.ts';
import { getCachedPrivateKeyMaterial } from '@/crypto/sessionPrivateKeyStorage.ts';
import {
  clearWindowElectron,
  setWindowElectron,
} from '@/test/electronWindow.ts';
import {
  createTestPrivateKeyEnvelope,
  createTestPrivateKeyMaterial,
} from '@/test/privateKeyMaterialFixtures.ts';

const testMaterial = createTestPrivateKeyMaterial(
  'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
);

describe('withUploadedPrivateKey (Electron safeStorage)', () => {
  const armSession = vi.fn();
  const pickPrivateKeyJwkInElectronNativeDialog = vi.fn(async () =>
    createTestPrivateKeyEnvelope(),
  );

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    clearWindowElectron();
    armSession.mockClear();
    pickPrivateKeyJwkInElectronNativeDialog.mockClear();
    setActivePrivateKeyId(testMaterial.keyId);
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'hasPlatformSafeStorageBridge',
    ).mockReturnValue(true);
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'loadPrivateKeyJwkFromElectronSafeStorage',
    ).mockResolvedValue(null);
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'hasElectronStoredPrivateKey',
    ).mockResolvedValue(false);
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'importElectronPrivateKeyForAccount',
    ).mockResolvedValue();
    vi.spyOn(
      privateKeyMaterial,
      'importUploadedPrivateKeyMaterial',
    ).mockReturnValue(testMaterial);
    vi.spyOn(
      privateKeyJwkPickers,
      'pickPrivateKeyJwkInElectronNativeDialog',
    ).mockImplementation(pickPrivateKeyJwkInElectronNativeDialog);
  });

  afterEach(() => {
    clearWindowElectron();
  });

  function enableElectronArmSessionTracking(): void {
    vi.stubEnv('VITE_ELECTRON', '1');
    setWindowElectron({
      privateKeySafeStorage: {
        armSession,
      },
    });
  }

  it('requires the active logged-in key id on Electron', async () => {
    setActivePrivateKeyId(null);

    await expect(withUploadedPrivateKey(async () => 'ok')).rejects.toThrow(
      'Sign in and wait for your public key to load.',
    );
  });

  it('loads from safeStorage without opening the file picker', async () => {
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'loadPrivateKeyJwkFromElectronSafeStorage',
    ).mockResolvedValue(createTestPrivateKeyEnvelope());

    await withUploadedPrivateKey(async () => 'ok');

    expect(pickPrivateKeyJwkInElectronNativeDialog).not.toHaveBeenCalled();
    expect(
      electronSafeStoragePrivateKey.importElectronPrivateKeyForAccount,
    ).not.toHaveBeenCalled();
  });

  it('opens the file picker only when the account key is not stored yet', async () => {
    await withUploadedPrivateKey(async () => 'ok');

    expect(pickPrivateKeyJwkInElectronNativeDialog).toHaveBeenCalledTimes(1);
    expect(
      electronSafeStoragePrivateKey.importElectronPrivateKeyForAccount,
    ).toHaveBeenCalled();
  });

  it('does not open the file picker when safeStorage unlock fails', async () => {
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'hasElectronStoredPrivateKey',
    ).mockResolvedValue(true);

    await expect(withUploadedPrivateKey(async () => 'ok')).rejects.toThrow(
      'Could not unlock your private key from the OS keychain.',
    );

    expect(pickPrivateKeyJwkInElectronNativeDialog).not.toHaveBeenCalled();
  });

  it('arms the keychain session after caching a key loaded from safeStorage', async () => {
    enableElectronArmSessionTracking();
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'loadPrivateKeyJwkFromElectronSafeStorage',
    ).mockResolvedValue(createTestPrivateKeyEnvelope());

    await withUploadedPrivateKey(async () => 'ok');

    expect(getCachedPrivateKeyMaterial()).toEqual(testMaterial);
    expect(armSession).toHaveBeenCalledWith(testMaterial.keyId);
  });

  it('does not open the file picker when the keychain session is locked', async () => {
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'loadPrivateKeyJwkFromElectronSafeStorage',
    ).mockRejectedValue(
      new Error(electronSafeStoragePrivateKey.ELECTRON_KEYCHAIN_LOCKED),
    );

    await expect(withUploadedPrivateKey(async () => 'ok')).rejects.toThrow(
      electronSafeStoragePrivateKey.ELECTRON_KEYCHAIN_LOCKED,
    );

    expect(pickPrivateKeyJwkInElectronNativeDialog).not.toHaveBeenCalled();
  });
});
