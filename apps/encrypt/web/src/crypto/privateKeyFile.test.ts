import { describe, expect, it, beforeEach, vi } from 'vitest';
import * as electronSafeStoragePrivateKey from '@/crypto/electronSafeStoragePrivateKey.ts';
import { PrivateKeyMismatchError } from '@/crypto/privateKeyMaterial.ts';
import {
  createTestPrivateKeyEnvelope,
  createTestPrivateKeyMaterial,
} from '@/test/privateKeyMaterialFixtures.ts';
import * as privateKeyMaterial from '@encrypt/core/crypto/privateKeyMaterial';
import * as privateKeyJwkPickers from '@encrypt/platform/privateKeyJwkPickers';
import { withUploadedPrivateKey } from '@/crypto/privateKeyFile.ts';
import {
  clearSessionPrivateKeyStorage,
  getCachedPrivateKeyMaterial,
  setPrivateKeyMemoryCacheEnabled,
} from '@/crypto/sessionPrivateKeyStorage.ts';
import { setSessionPrivateKeyStorageEnabled } from '@/utils/sessionPrivateKeyPreference.ts';

const testMaterial = createTestPrivateKeyMaterial('test-key-id');

describe('withUploadedPrivateKey', () => {
  beforeEach(() => {
    setSessionPrivateKeyStorageEnabled(true);
    setPrivateKeyMemoryCacheEnabled(true);
    clearSessionPrivateKeyStorage();
    vi.restoreAllMocks();
    vi.spyOn(
      electronSafeStoragePrivateKey,
      'hasPlatformSafeStorageBridge',
    ).mockReturnValue(false);
    vi.spyOn(privateKeyJwkPickers, 'pickPrivateKeyJwkFile').mockResolvedValue(
      createTestPrivateKeyEnvelope(),
    );
  });

  it('does not cache a key when the operation fails with a mismatch error', async () => {
    vi.spyOn(
      privateKeyMaterial,
      'importUploadedPrivateKeyMaterial',
    ).mockReturnValue(testMaterial);

    await expect(
      withUploadedPrivateKey(async () => {
        throw new PrivateKeyMismatchError('wrong key');
      }),
    ).rejects.toThrow('wrong key');

    expect(getCachedPrivateKeyMaterial()).toBeNull();
  });

  it('caches a key only after the operation succeeds', async () => {
    vi.spyOn(
      privateKeyMaterial,
      'importUploadedPrivateKeyMaterial',
    ).mockReturnValue(testMaterial);

    await withUploadedPrivateKey(async () => 'ok');

    expect(getCachedPrivateKeyMaterial()).toEqual(testMaterial);
  });

  it('clears a mismatched cached key so the user can pick again', async () => {
    vi.spyOn(
      privateKeyMaterial,
      'importUploadedPrivateKeyMaterial',
    ).mockReturnValue(testMaterial);
    clearSessionPrivateKeyStorage();
    await withUploadedPrivateKey(async () => 'ok');
    expect(getCachedPrivateKeyMaterial()).toEqual(testMaterial);

    await expect(
      withUploadedPrivateKey(async () => {
        throw new PrivateKeyMismatchError('wrong key');
      }),
    ).rejects.toThrow('wrong key');

    expect(getCachedPrivateKeyMaterial()).toBeNull();
  });

  it('keeps a cached key when a non-mismatch operation fails', async () => {
    vi.spyOn(
      privateKeyMaterial,
      'importUploadedPrivateKeyMaterial',
    ).mockReturnValue(testMaterial);
    clearSessionPrivateKeyStorage();
    await withUploadedPrivateKey(async () => 'ok');

    await expect(
      withUploadedPrivateKey(async () => {
        throw new Error('network error');
      }),
    ).rejects.toThrow('network error');

    expect(getCachedPrivateKeyMaterial()).toEqual(testMaterial);
  });
});
