import {
  ELECTRON_STORED_KEY_UNLOCK_FAILED,
  hasPlatformSafeStorageBridge,
  hasElectronStoredPrivateKey,
  importElectronPrivateKeyForAccount,
  loadPrivateKeyJwkFromElectronSafeStorage,
} from './electronSafeStoragePrivateKey.ts';
import { getActivePrivateKeyId } from './activePrivateKeyId.ts';
import {
  FILE_SELECTION_CANCELLED,
  pickPrivateKeyJwkFile,
  pickPrivateKeyJwkInElectronNativeDialog,
} from './privateKeyJwkPickers.ts';
import { isElectronApp } from './isElectronApp.ts';
import { readPrivateKeyEnvelopeFromText } from './privateKeyJwkText.ts';
import {
  cachePrivateKeyMaterial,
  clearSessionPrivateKeyStorage,
  getCachedPrivateKeyMaterial,
} from './sessionPrivateKeyStorage.ts';
import {
  importUploadedPrivateKeyMaterial,
  isPrivateKeyMismatchError,
  type UploadedPrivateKeyMaterial,
} from '@encrypt/core/crypto/privateKeyMaterial';
import type { PrivateKeyEnvelope } from '@encrypt/core/crypto/pq/pqKeyEnvelope';

export type { PickedPrivateKeyJwkFile } from './privateKeyJwkPickers.ts';
export {
  FILE_SELECTION_CANCELLED,
  pickPrivateKeyJwkFile,
  pickPrivateKeyJwkFileWithName,
  pickPrivateKeyJwkInElectronNativeDialog,
} from './privateKeyJwkPickers.ts';

export type { ParsePrivateKeyEnvelopeResult } from './privateKeyJwkText.ts';
export {
  parsePrivateKeyEnvelopeText,
  readPrivateKeyEnvelopeFromText,
} from './privateKeyJwkText.ts';

/**
 * Read + parse a private key file into an ADR 0025 envelope.
 *
 * Proposal: `readPrivateKeyEnvelopeFromFile` — the legacy
 * `readPrivateKeyJwkFromFile` name described the v9 bare-JWK format.
 */
export async function readPrivateKeyJwkFromFile(
  file: File,
): Promise<PrivateKeyEnvelope> {
  const text = await file.text();
  return readPrivateKeyEnvelopeFromText(text);
}

export function isPrivateKeyFileSelectionCancelled(error: unknown): boolean {
  return error instanceof Error && error.message === FILE_SELECTION_CANCELLED;
}

async function runWithCachedPrivateKeyMaterial<T>(
  material: UploadedPrivateKeyMaterial,
  fn: (material: UploadedPrivateKeyMaterial) => Promise<T>,
): Promise<T> {
  try {
    return await fn(material);
  } catch (error) {
    if (isPrivateKeyMismatchError(error)) {
      clearSessionPrivateKeyStorage();
    }
    throw error;
  }
}

async function runWithImportedPrivateKeyMaterial<T>(
  material: UploadedPrivateKeyMaterial,
  fn: (material: UploadedPrivateKeyMaterial) => Promise<T>,
): Promise<T> {
  try {
    const result = await fn(material);
    cachePrivateKeyMaterial(material);
    return result;
  } catch (error) {
    if (isPrivateKeyMismatchError(error)) {
      clearSessionPrivateKeyStorage();
    }
    throw error;
  }
}

async function withElectronSafeStoragePrivateKey<T>(
  fn: (material: UploadedPrivateKeyMaterial) => Promise<T>,
  keyId: string,
): Promise<T> {
  const storedEnvelope = await loadPrivateKeyJwkFromElectronSafeStorage(keyId);
  if (storedEnvelope) {
    const material = importUploadedPrivateKeyMaterial(storedEnvelope);
    return runWithImportedPrivateKeyMaterial(material, fn);
  }

  const hasStored = await hasElectronStoredPrivateKey(keyId);
  if (hasStored) {
    throw new Error(ELECTRON_STORED_KEY_UNLOCK_FAILED);
  }

  const envelope = await pickPrivateKeyJwkInElectronNativeDialog();
  await importElectronPrivateKeyForAccount(keyId, envelope);
  const material = importUploadedPrivateKeyMaterial(envelope);
  return runWithImportedPrivateKeyMaterial(material, fn);
}

async function withWebPrivateKeyFile<T>(
  fn: (material: UploadedPrivateKeyMaterial) => Promise<T>,
): Promise<T> {
  const envelope = await pickPrivateKeyJwkFile();
  const material = importUploadedPrivateKeyMaterial(envelope);
  return runWithImportedPrivateKeyMaterial(material, fn);
}

export async function withUploadedPrivateKey<T>(
  fn: (material: UploadedPrivateKeyMaterial) => Promise<T>,
): Promise<T> {
  const cached = getCachedPrivateKeyMaterial();
  if (cached) {
    return runWithCachedPrivateKeyMaterial(cached, fn);
  }

  if (hasPlatformSafeStorageBridge()) {
    const keyId = getActivePrivateKeyId();
    if (!keyId) {
      throw new Error('Sign in and wait for your public key to load.');
    }
    return withElectronSafeStoragePrivateKey(fn, keyId);
  }

  return withWebPrivateKeyFile(fn);
}

export async function importPlatformPrivateKeyFromFile(
  keyId: string,
): Promise<void> {
  const envelope =
    isElectronApp() && hasPlatformSafeStorageBridge()
      ? await pickPrivateKeyJwkInElectronNativeDialog()
      : await pickPrivateKeyJwkFile();
  await importElectronPrivateKeyForAccount(keyId, envelope);
}

export async function importElectronPrivateKeyFromFile(
  keyId: string,
): Promise<void> {
  await importPlatformPrivateKeyFromFile(keyId);
}