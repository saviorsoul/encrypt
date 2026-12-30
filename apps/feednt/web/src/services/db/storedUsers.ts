import { mlDsaPublicKeyFromBase64 } from '@encrypt/core/crypto/pq/pqMlDsa';
import { mlDsaPublicKeyKeyId } from '@encrypt/core/crypto/pq/pqIdentity';

const STORAGE_KEY_PREFIX = 'feednt-stored-users:';

export type FeedntStoredUser = {
  keyId: string;
  username: string;
  mlDsaPublicKey?: string;
  mlKemPublicKey?: string;
  acceptedInvitationToken?: string;
};

export type FeedntStoredUserKeys = {
  keyId: string;
  mlDsaPublicKey?: string;
  mlKemPublicKey?: string;
};

function storageKeyForOwner(ownerKeyId: string): string {
  return `${STORAGE_KEY_PREFIX}${ownerKeyId}`;
}

function parseStoredUser(value: unknown): FeedntStoredUser | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { keyId?: unknown }).keyId !== 'string' ||
    typeof (value as { username?: unknown }).username !== 'string'
  ) {
    return null;
  }

  const record = value as {
    keyId: string;
    username: string;
    mlDsaPublicKey?: unknown;
    mlKemPublicKey?: unknown;
    acceptedInvitationToken?: unknown;
  };

  const user: FeedntStoredUser = {
    keyId: record.keyId,
    username: record.username,
  };
  if (typeof record.mlDsaPublicKey === 'string') {
    user.mlDsaPublicKey = record.mlDsaPublicKey;
  }
  if (typeof record.mlKemPublicKey === 'string') {
    user.mlKemPublicKey = record.mlKemPublicKey;
  }
  if (typeof record.acceptedInvitationToken === 'string') {
    user.acceptedInvitationToken = record.acceptedInvitationToken;
  }
  return user;
}

function readStoredUsers(ownerKeyId: string): FeedntStoredUser[] {
  try {
    if (typeof localStorage === 'undefined') {
      return [];
    }
    const raw = localStorage.getItem(storageKeyForOwner(ownerKeyId));
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map(parseStoredUser)
      .filter((row): row is FeedntStoredUser => row !== null)
      .sort((a, b) => a.username.localeCompare(b.username));
  } catch {
    return [];
  }
}

function writeStoredUsers(ownerKeyId: string, users: FeedntStoredUser[]): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    const key = storageKeyForOwner(ownerKeyId);
    if (users.length === 0) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(
      key,
      JSON.stringify(
        users.sort((a, b) => a.username.localeCompare(b.username)),
      ),
    );
  } catch {
    /* ignore quota / privacy mode */
  }
}

export type SaveFeedntUserOptions = {
  acceptedInvitationToken?: string;
};

export async function saveFeedntUser(
  ownerKeyId: string,
  username: string,
  user: FeedntStoredUserKeys,
  options?: SaveFeedntUserOptions,
): Promise<string> {
  if (user.mlDsaPublicKey) {
    const derivedKeyId = mlDsaPublicKeyKeyId(
      mlDsaPublicKeyFromBase64(user.mlDsaPublicKey),
    );
    if (derivedKeyId !== user.keyId) {
      throw new Error('Key ID does not match the public key.');
    }
  }

  const users = readStoredUsers(ownerKeyId);
  const existing = users.find((entry) => entry.keyId === user.keyId);

  const usernameConflict = users.find(
    (entry) => entry.username === username && entry.keyId !== user.keyId,
  );
  if (usernameConflict) {
    throw new Error('Username already taken.');
  }

  const mlDsaPublicKey = user.mlDsaPublicKey ?? existing?.mlDsaPublicKey;
  const mlKemPublicKey = user.mlKemPublicKey ?? existing?.mlKemPublicKey;
  const acceptedInvitationToken =
    options?.acceptedInvitationToken ?? existing?.acceptedInvitationToken;

  const record: FeedntStoredUser = {
    keyId: user.keyId,
    username,
    ...(mlDsaPublicKey ? { mlDsaPublicKey } : {}),
    ...(mlKemPublicKey ? { mlKemPublicKey } : {}),
    ...(acceptedInvitationToken ? { acceptedInvitationToken } : {}),
  };

  const nextUsers = users.filter((entry) => entry.keyId !== user.keyId);
  nextUsers.push(record);
  writeStoredUsers(ownerKeyId, nextUsers);

  return user.keyId;
}

export async function listFeedntStoredUsers(
  ownerKeyId: string,
): Promise<FeedntStoredUser[]> {
  return readStoredUsers(ownerKeyId);
}

export async function loadFeedntUserByKeyId(
  ownerKeyId: string,
  keyId: string,
): Promise<FeedntStoredUser | null> {
  return (
    readStoredUsers(ownerKeyId).find((user) => user.keyId === keyId) ?? null
  );
}

export async function loadFeedntUserByUsername(
  ownerKeyId: string,
  username: string,
): Promise<FeedntStoredUser | null> {
  return (
    readStoredUsers(ownerKeyId).find((user) => user.username === username) ??
    null
  );
}

export function clearFeedntStoredUsers(ownerKeyId: string): void {
  writeStoredUsers(ownerKeyId, []);
}
