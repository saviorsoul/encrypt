import { base64ToBytes, bytesToBase64 } from '@/utils/bytes.ts';
import type { MlDsaPublicKey } from '@encrypt/core/crypto/pq/pqMlDsa';
import type { MlKemPublicKey } from '@encrypt/core/crypto/pq/pqMlKem';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';
import {
  verifyPublicKeyMaterialBindingCredential,
  type PublicKeyMaterial,
} from '@encrypt/core/crypto/pq/pqPublicKeyMaterial';
import type { ManifestRecipientKeys } from '@/crypto/manifestEncrypt.ts';
import type { ManifestSenderIdentity } from '@/types/manifest.ts';
import { isRecord } from '@/utils/isRecord.ts';
import { USERS_STORE, USERS_USERNAME_INDEX, openCryptoDb } from './cryptoDb.ts';

/**
 * Stored user record (v10): the user's v10 address (`keyId` — ML-DSA-65
 * thumbprint) + both public keys as standard Base64 + the owner-signed
 * binding credential.
 *
 * Signature change vs v9: `publicJwk` (P-256 ECDH JWK) is replaced by the
 * ML-DSA-65 signing key + ML-KEM-768 agreement key (ADR 0024). Legacy v9
 * records fail `parseStoredKeyRecord` and are treated as absent — users
 * re-onboard with a new key envelope.
 *
 * The `bindingCredential` (ADR 0024 Decision) is re-verified on every load:
 * a stored record whose KEM key was substituted locally (or whose credential
 * was tampered with) fails verification and is treated as absent, so the
 * poisoned key is never used for encapsulation — the offline guarantee that
 * makes key-acquisition trust hold without a directory.
 */
export type StoredPublicKeyRecord = {
  keyId: string;
  /** ML-DSA-65 public key, standard Base64. */
  mlDsaPublicKey: string;
  /** ML-KEM-768 public key, standard Base64. */
  mlKemPublicKey: string;
  /**
   * Owner-signed binding of the KEM key to `keyId`, carried from the
   * exchanged material (or signed locally at key generation / sign-in): the
   * ML-DSA-65 signature over this record's `{ keyId, mlKemPublicKey }` fields.
   */
  bindingCredential: string;
  username?: string;
  /** False until the user downloads their private key on first setup. */
  privateKeyDownloaded?: boolean;
};

export function requiresPrivateKeyOnboarding(
  record: StoredPublicKeyRecord | null,
): boolean {
  if (!record) return true;
  return record.privateKeyDownloaded === false;
}

type LoadedPublicKey = {
  mlDsaPublicKey: MlDsaPublicKey;
  mlKemPublicKey: MlKemPublicKey;
};

function publicKeyMaterialFromStored(
  stored: Record<string, unknown>,
): { mlDsaPublicKey: string; mlKemPublicKey: string } | null {
  const mlDsaPublicKey = stored.mlDsaPublicKey;
  const mlKemPublicKey = stored.mlKemPublicKey;
  if (
    typeof mlDsaPublicKey !== 'string' ||
    typeof mlKemPublicKey !== 'string' ||
    !mlDsaPublicKey ||
    !mlKemPublicKey
  ) {
    return null;
  }
  return { mlDsaPublicKey, mlKemPublicKey };
}

function parseBindingCredential(value: unknown): string | null {
  if (typeof value !== 'string' || !value) {
    return null;
  }
  return value;
}

function parseStoredKeyRecord(value: unknown): StoredPublicKeyRecord | null {
  if (!isRecord(value) || typeof value.keyId !== 'string') {
    return null;
  }

  const publicKeyMaterial = publicKeyMaterialFromStored(value);
  if (!publicKeyMaterial) {
    return null;
  }

  const bindingCredential = parseBindingCredential(value.bindingCredential);
  if (!bindingCredential) {
    // Pre-credential records (and malformed ones) are treated as absent —
    // the user re-onboards / re-adds the peer with fresh material.
    return null;
  }

  const material: PublicKeyMaterial = {
    keyId: value.keyId,
    mlDsaPublicKey: publicKeyMaterial.mlDsaPublicKey,
    mlKemPublicKey: publicKeyMaterial.mlKemPublicKey,
    bindingCredential,
  };

  try {
    // Fail-closed on every load: structure + binding-credential signature.
    // Catches a locally substituted KEM key or a tampered credential before
    // the record is ever used for encapsulation.
    verifyPublicKeyMaterialBindingCredential(material);
  } catch {
    return null;
  }

  const username =
    typeof value.username === 'string' && value.username.length > 0
      ? value.username
      : undefined;

  const privateKeyDownloaded =
    typeof value.privateKeyDownloaded === 'boolean'
      ? value.privateKeyDownloaded
      : undefined;

  return {
    keyId: value.keyId,
    mlDsaPublicKey: publicKeyMaterial.mlDsaPublicKey,
    mlKemPublicKey: publicKeyMaterial.mlKemPublicKey,
    bindingCredential,
    username,
    privateKeyDownloaded,
  };
}

/**
 * Save (or update) a stored user's v10 public key material.
 *
 * Signature change vs v9: the P-256 `publicJwk` parameter is replaced by the
 * ML-DSA-65 + ML-KEM-768 public key raw bytes; `bindingCredential` (the
 * owner-signed KEM-key binding, ADR 0024 Decision) is stored alongside and
 * re-verified on every load.
 */
export async function saveStoredPublicKey(
  keyId: string,
  mlDsaPublicKey: MlDsaPublicKey,
  mlKemPublicKey: MlKemPublicKey,
  bindingCredential: string,
  username?: string,
  privateKeyDownloaded?: boolean,
): Promise<void> {
  // Validate before writing: a record that fails verification would be
  // dropped on the next load (treated as absent), so reject bad material
  // here instead — fail-closed at the trust point.
  verifyPublicKeyMaterialBindingCredential({
    keyId,
    mlDsaPublicKey: bytesToBase64(mlDsaPublicKey),
    mlKemPublicKey: bytesToBase64(mlKemPublicKey),
    bindingCredential,
  });

  const db = await openCryptoDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(USERS_STORE, 'readwrite');
    const store = tx.objectStore(USERS_STORE);
    const getRequest = store.get(keyId);

    getRequest.onsuccess = () => {
      const existing = parseStoredKeyRecord(getRequest.result);
      const record: StoredPublicKeyRecord = {
        keyId,
        mlDsaPublicKey: bytesToBase64(mlDsaPublicKey),
        mlKemPublicKey: bytesToBase64(mlKemPublicKey),
        bindingCredential,
      };
      const resolvedUsername = username ?? existing?.username;
      if (resolvedUsername) {
        record.username = resolvedUsername;
      }
      if (privateKeyDownloaded !== undefined) {
        record.privateKeyDownloaded = privateKeyDownloaded;
      } else if (existing?.privateKeyDownloaded !== undefined) {
        record.privateKeyDownloaded = existing.privateKeyDownloaded;
      }
      store.put(record);
    };

    getRequest.onerror = () => reject(getRequest.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Save a v10 user record keyed by username; returns the derived `keyId`.
 *
 * Signature change vs v9: `publicJwk` → ML-DSA-65 + ML-KEM-768 public key
 * bytes; `keyId` is now the synchronous ML-DSA thumbprint; `bindingCredential`
 * is the owner-signed KEM-key binding (ADR 0024 Decision).
 */
export async function saveStoredPublicKeyForUsername(
  username: string,
  mlDsaPublicKey: MlDsaPublicKey,
  mlKemPublicKey: MlKemPublicKey,
  bindingCredential: string,
  privateKeyDownloaded?: boolean,
): Promise<string> {
  const keyId = mlDsaPublicKeyKeyId(mlDsaPublicKey);
  await saveStoredPublicKey(
    keyId,
    mlDsaPublicKey,
    mlKemPublicKey,
    bindingCredential,
    username,
    privateKeyDownloaded,
  );
  return keyId;
}

/** Save a 1:1 recipient (public keys + binding credential) with onboarding already marked complete. */
export async function saveStoredRecipientForUsername(
  username: string,
  mlDsaPublicKey: MlDsaPublicKey,
  mlKemPublicKey: MlKemPublicKey,
  bindingCredential: string,
): Promise<string> {
  return saveStoredPublicKeyForUsername(
    username,
    mlDsaPublicKey,
    mlKemPublicKey,
    bindingCredential,
    true,
  );
}

export async function deleteStoredPublicKeyForUsername(
  username: string,
): Promise<void> {
  const db = await openCryptoDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(USERS_STORE, 'readwrite');
    const store = tx.objectStore(USERS_STORE);
    const index = store.index(USERS_USERNAME_INDEX);
    const request = index.get(username);

    request.onsuccess = () => {
      const record = parseStoredKeyRecord(request.result ?? null);
      if (record) {
        store.delete(record.keyId);
      }
    };

    request.onerror = () => reject(request.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function markPrivateKeyDownloadedForUsername(
  username: string,
): Promise<void> {
  const stored = await loadStoredPublicKeyMaterial(username);
  if (!stored) {
    throw new Error('No stored public key for this user.');
  }
  await saveStoredPublicKey(
    stored.keyId,
    base64ToBytes(stored.mlDsaPublicKey),
    base64ToBytes(stored.mlKemPublicKey),
    stored.bindingCredential,
    username,
    true,
  );
}

export async function loadStoredPublicKeyMaterialByKeyId(
  keyId: string,
): Promise<StoredPublicKeyRecord | null> {
  const db = await openCryptoDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(USERS_STORE, 'readonly');
    const store = tx.objectStore(USERS_STORE);
    const request = store.get(keyId);

    request.onsuccess = () => {
      resolve(parseStoredKeyRecord(request.result ?? null));
    };
    request.onerror = () => reject(request.error);
  });
}

export async function loadStoredPublicKeyMaterial(
  username: string,
): Promise<StoredPublicKeyRecord | null> {
  const db = await openCryptoDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(USERS_STORE, 'readonly');
    const store = tx.objectStore(USERS_STORE);
    const index = store.index(USERS_USERNAME_INDEX);
    const request = index.get(username);

    request.onsuccess = () => {
      resolve(parseStoredKeyRecord(request.result ?? null));
    };
    request.onerror = () => reject(request.error);
  });
}

export async function listStoredUsers(): Promise<
  Array<{ keyId: string; username: string }>
> {
  const db = await openCryptoDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(USERS_STORE, 'readonly');
    const store = tx.objectStore(USERS_STORE);
    const request = store.getAll();

    request.onsuccess = () => {
      const users = (request.result ?? [])
        .map(parseStoredKeyRecord)
        .filter(
          (row): row is StoredPublicKeyRecord =>
            row !== null && Boolean(row.username),
        )
        .map((row) => ({ keyId: row.keyId, username: row.username! }))
        .sort((a, b) => a.username.localeCompare(b.username));
      resolve(users);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function listStoredUsernames(): Promise<string[]> {
  const users = await listStoredUsers();
  return users.map((user) => user.username);
}

export async function getUsernameForKeyId(
  keyId: string,
): Promise<string | null> {
  const record = await loadStoredPublicKeyMaterialByKeyId(keyId);
  return record?.username ?? null;
}

/**
 * Decode a stored record into raw v10 public key bytes.
 *
 * Proposal: `loadPublicKeyBytesFromStored` — replaces the v9
 * `loadPublicKeyFromStored` (which imported an ECDH `CryptoKey` from a JWK).
 */
export function storedPublicKeyBytesFromRecord(
  record: StoredPublicKeyRecord,
): LoadedPublicKey {
  return {
    mlDsaPublicKey: base64ToBytes(record.mlDsaPublicKey),
    mlKemPublicKey: base64ToBytes(record.mlKemPublicKey),
  };
}

/** Build the sender's v10 identity from a stored record (self-shard + wire). */
export function senderIdentityFromStoredRecord(
  record: StoredPublicKeyRecord,
): ManifestSenderIdentity {
  const { mlDsaPublicKey, mlKemPublicKey } =
    storedPublicKeyBytesFromRecord(record);
  return {
    keyId: record.keyId,
    mlDsaPublicKey,
    mlKemPublicKey,
  };
}

/**
 * Build the full exchange artifact (public keys + signed binding credential)
 * from a stored record — for re-export (paste-ready text, tray copy, deep
 * link) without needing the private key again.
 *
 * Proposal: `storedRecordToPublicKeyMaterial` — records are validated on
 * load, so the credential they carry is already signature-verified.
 */
export function publicKeyMaterialFromStoredRecord(
  record: StoredPublicKeyRecord,
): PublicKeyMaterial {
  return {
    keyId: record.keyId,
    mlDsaPublicKey: record.mlDsaPublicKey,
    mlKemPublicKey: record.mlKemPublicKey,
    bindingCredential: record.bindingCredential,
  };
}

export async function loadRecipientKeysForUsername(
  username: string,
): Promise<ManifestRecipientKeys | null> {
  const stored = await loadStoredPublicKeyMaterial(username);
  if (!stored) {
    return null;
  }

  return {
    keyId: stored.keyId,
    mlKemPublicKey: base64ToBytes(stored.mlKemPublicKey),
  };
}

export async function loadRecipientKeysForKeyId(
  keyId: string,
): Promise<ManifestRecipientKeys | null> {
  const stored = await loadStoredPublicKeyMaterialByKeyId(keyId);
  if (!stored) {
    return null;
  }

  return {
    keyId: stored.keyId,
    mlKemPublicKey: base64ToBytes(stored.mlKemPublicKey),
  };
}
