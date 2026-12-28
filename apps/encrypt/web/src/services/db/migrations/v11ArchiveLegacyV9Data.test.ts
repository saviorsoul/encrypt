import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  COMMENTS_OLD_V9_STORE,
  COMMENTS_STORE,
  DB_NAME,
  MESSAGES_OLD_V9_STORE,
  MESSAGES_STORE,
  MESSAGE_KEY_MANIFEST_OLD_V9_STORE,
  MESSAGE_KEY_MANIFEST_STORE,
  ONE_TO_ONE_MESSAGES_OLD_V9_STORE,
  ONE_TO_ONE_MESSAGES_STORE,
  openCryptoDb,
  SHARES_OLD_V9_STORE,
  SHARES_STORE,
  USERS_OLD_V9_STORE,
  USERS_STORE,
} from '../cryptoDb.ts';

/**
 * v11 PQ migration tests (ADR 0024 post-quantum upgrade).
 *
 * Strategy: seed a version-10 database holding legacy v9-era rows (mirroring
 * what a 0.5.9 / 0.5.10 install leaves behind), then open it through the real
 * `openCryptoDb`. That fires `onupgradeneeded` (oldVersion 10 → newVersion =
 * current DB_VERSION), runs the registered migrations, and lets us assert the
 * archive actually happened through the production code path.
 */

// --- minimal async wrappers over the IDB request API -----------------------

function countRows(db: IDBDatabase, store: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const request = tx.objectStore(store).count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getAllRows<T = Record<string, unknown>>(
  db: IDBDatabase,
  store: string,
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const request = tx.objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
}

function putRow(
  db: IDBDatabase,
  store: string,
  value: Record<string, unknown>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

// --- legacy fixtures --------------------------------------------------------

const LEGACY_USER = {
  keyId: 'p256-alice-thumbprint',
  username: 'alice',
  // v9 record shape: a bare P-256 public JWK, no ML-DSA / ML-KEM / credential.
  publicJwk: { kty: 'EC', crv: 'P-256', x: 'x-value', y: 'y-value' },
  privateKeyDownloaded: true,
};

const LEGACY_MANIFEST_SHARD = {
  messageId: 'msg-1',
  keyId: 'p256-alice-thumbprint',
  // v9 shards carried an ECDH-derived DEK, not a kemCiphertext.
  dekCiphertext: 'v9-shard-blob',
};

/**
 * A valid v10 user record: the ML-DSA-65 signing key, ML-KEM-768 agreement
 * key, and the owner-signed binding credential. This is the shape the v10
 * loader accepts, so the migration must leave it in the active store.
 */
const V10_USER = {
  keyId: 'mldsa-bob-thumbprint',
  username: 'bob',
  mlDsaPublicKey: 'ml-dsa-pub-bob',
  mlKemPublicKey: 'ml-kem-pub-bob',
  bindingCredential: 'sig-bob',
  privateKeyDownloaded: true,
};

/**
 * Creates `crypto-db` at version 10 with the base schema and seeds the given
 * user rows into the `users` store (other stores left empty). Used to exercise
 * the format-aware users archiving in isolation.
 */
function seedVersion10DbWithUsers(
  users: Record<string, unknown>[],
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 10);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction!;

      const usersStore = db.createObjectStore(USERS_STORE, {
        keyPath: 'keyId',
      });
      usersStore.createIndex('username', 'username', { unique: true });
      db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
      const shares = db.createObjectStore(SHARES_STORE, { keyPath: 'id' });
      shares.createIndex('messageId', 'messageId', { unique: false });
      const comments = db.createObjectStore(COMMENTS_STORE, { keyPath: 'id' });
      comments.createIndex('messageId', 'messageId', { unique: false });
      const manifest = db.createObjectStore(MESSAGE_KEY_MANIFEST_STORE, {
        keyPath: ['messageId', 'keyId'],
      });
      manifest.createIndex('keyId', 'keyId', { unique: false });
      manifest.createIndex('messageId', 'messageId', { unique: false });
      const oneToOne = db.createObjectStore(ONE_TO_ONE_MESSAGES_STORE, {
        keyPath: 'id',
      });
      oneToOne.createIndex('threadKey', 'threadKey', { unique: false });

      for (const user of users) {
        tx.objectStore(USERS_STORE).put(user);
      }
    };

    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Creates `crypto-db` at version 10 with the base schema (mirroring
 * `openCryptoDb`'s `onupgradeneeded` for the v10 state) and seeds one legacy
 * row per store. Closes the connection so a later open can upgrade the version.
 */
function seedLegacyV9Db(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 10);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction!;

      const users = db.createObjectStore(USERS_STORE, { keyPath: 'keyId' });
      users.createIndex('username', 'username', { unique: true });
      db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
      const shares = db.createObjectStore(SHARES_STORE, { keyPath: 'id' });
      shares.createIndex('messageId', 'messageId', { unique: false });
      const comments = db.createObjectStore(COMMENTS_STORE, { keyPath: 'id' });
      comments.createIndex('messageId', 'messageId', { unique: false });
      const manifest = db.createObjectStore(MESSAGE_KEY_MANIFEST_STORE, {
        keyPath: ['messageId', 'keyId'],
      });
      manifest.createIndex('keyId', 'keyId', { unique: false });
      manifest.createIndex('messageId', 'messageId', { unique: false });
      const oneToOne = db.createObjectStore(ONE_TO_ONE_MESSAGES_STORE, {
        keyPath: 'id',
      });
      oneToOne.createIndex('threadKey', 'threadKey', { unique: false });

      tx.objectStore(USERS_STORE).put(LEGACY_USER);
      tx.objectStore(MESSAGES_STORE).put({
        id: 'msg-1',
        payload: 'v9-cipher-msg-1',
        createdAt: 1000,
      });
      tx.objectStore(SHARES_STORE).put({
        id: 'share-1',
        messageId: 'msg-1',
        payload: 'v9-share-1',
        createdAt: 1001,
      });
      tx.objectStore(COMMENTS_STORE).put({
        id: 'comment-1',
        messageId: 'msg-1',
        payload: 'v9-comment-1',
        createdAt: 1002,
      });
      tx.objectStore(MESSAGE_KEY_MANIFEST_STORE).put(LEGACY_MANIFEST_SHARD);
      tx.objectStore(ONE_TO_ONE_MESSAGES_STORE).put({
        id: 'o2o-1',
        threadKey: 'thread-alice-bob',
        payload: 'v9-o2o-1',
        createdAt: 1003,
      });
    };

    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

describe('v11ArchiveLegacyV9Data', () => {
  beforeEach(() => {
    // A fresh in-memory IndexedDB per test so databases never leak between
    // cases. The app reads the bare global `indexedDB`, so swapping it is the
    // isolation seam (fake-indexeddb installs writable/configurable globals).
    globalThis.indexedDB = new IDBFactory();
  });

  it('moves every legacy row into its *_old_v9 store and empties the active store', async () => {
    await seedLegacyV9Db();
    const db = await openCryptoDb();

    // Active stores are emptied…
    expect(await countRows(db, USERS_STORE)).toBe(0);
    expect(await countRows(db, MESSAGES_STORE)).toBe(0);
    expect(await countRows(db, SHARES_STORE)).toBe(0);
    expect(await countRows(db, COMMENTS_STORE)).toBe(0);
    expect(await countRows(db, MESSAGE_KEY_MANIFEST_STORE)).toBe(0);
    expect(await countRows(db, ONE_TO_ONE_MESSAGES_STORE)).toBe(0);

    // …and the legacy rows survive, untouched, in the archives.
    const users = await getAllRows(db, USERS_OLD_V9_STORE);
    expect(users).toEqual([LEGACY_USER]);

    const messages = await getAllRows(db, MESSAGES_OLD_V9_STORE);
    expect(messages).toEqual([
      { id: 'msg-1', payload: 'v9-cipher-msg-1', createdAt: 1000 },
    ]);

    const shares = await getAllRows(db, SHARES_OLD_V9_STORE);
    expect(shares).toEqual([
      {
        id: 'share-1',
        messageId: 'msg-1',
        payload: 'v9-share-1',
        createdAt: 1001,
      },
    ]);

    const comments = await getAllRows(db, COMMENTS_OLD_V9_STORE);
    expect(comments).toEqual([
      {
        id: 'comment-1',
        messageId: 'msg-1',
        payload: 'v9-comment-1',
        createdAt: 1002,
      },
    ]);

    const shards = await getAllRows(db, MESSAGE_KEY_MANIFEST_OLD_V9_STORE);
    expect(shards).toEqual([LEGACY_MANIFEST_SHARD]);

    const oneToOne = await getAllRows(db, ONE_TO_ONE_MESSAGES_OLD_V9_STORE);
    expect(oneToOne).toEqual([
      {
        id: 'o2o-1',
        threadKey: 'thread-alice-bob',
        payload: 'v9-o2o-1',
        createdAt: 1003,
      },
    ]);

    db.close();
  });

  it('frees the username so re-onboarding does not hit the unique-index ConstraintError', async () => {
    await seedLegacyV9Db();
    const db = await openCryptoDb();

    // The legacy row still owned "alice" on the unique username index, which is
    // what broke v10 re-onboarding. After archiving, a fresh record reusing the
    // username under a new (ML-DSA-derived) keyId must succeed.
    await expect(
      putRow(db, USERS_STORE, {
        keyId: 'mldsa-alice-thumbprint',
        username: 'alice',
        mlDsaPublicKey: 'ml-dsa-pub',
        mlKemPublicKey: 'ml-kem-pub',
        bindingCredential: 'sig',
      }),
    ).resolves.toBeUndefined();

    const users = await getAllRows(db, USERS_STORE);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({
      keyId: 'mldsa-alice-thumbprint',
      username: 'alice',
    });

    db.close();
  });

  it('preserves the compound [messageId, keyId] key on archived manifest shards', async () => {
    await seedLegacyV9Db();
    const db = await openCryptoDb();

    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(MESSAGE_KEY_MANIFEST_OLD_V9_STORE, 'readonly');
      const request = tx
        .objectStore(MESSAGE_KEY_MANIFEST_OLD_V9_STORE)
        .getAllKeys();
      request.onsuccess = () => resolve(request.result as IDBValidKey[]);
      request.onerror = () => reject(request.error);
    });

    // Compound key survived as an array key, not flattened to a string.
    expect(keys).toEqual([['msg-1', 'p256-alice-thumbprint']]);

    db.close();
  });

  it('appends straggler comments onto a comments_old_v9 archive that already exists', async () => {
    // Simulate a user who had comments at the v10 upgrade (so comments_old_v9
    // already exists, populated) and wrote one more comment afterwards.
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 10);
      request.onupgradeneeded = () => {
        const db = request.result;
        const tx = request.transaction!;
        const users = db.createObjectStore(USERS_STORE, { keyPath: 'keyId' });
        users.createIndex('username', 'username', { unique: true });
        const comments = db.createObjectStore(COMMENTS_STORE, {
          keyPath: 'id',
        });
        comments.createIndex('messageId', 'messageId', { unique: false });

        // Pre-existing archive from the v10 migration.
        const archive = db.createObjectStore(COMMENTS_OLD_V9_STORE, {
          keyPath: 'id',
        });
        archive.createIndex('messageId', 'messageId', { unique: false });
        archive.put({
          id: 'comment-old',
          messageId: 'msg-0',
          payload: 'archived',
        });

        // A straggler written after v10 ran.
        tx.objectStore(COMMENTS_STORE).put({
          id: 'comment-straggler',
          messageId: 'msg-1',
          payload: 'straggler',
        });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });

    const db = await openCryptoDb();

    const archived = await getAllRows(db, COMMENTS_OLD_V9_STORE);
    expect(archived).toHaveLength(2);
    expect(archived.map((row) => row.id).sort()).toEqual([
      'comment-old',
      'comment-straggler',
    ]);
    expect(await countRows(db, COMMENTS_STORE)).toBe(0);

    db.close();
  });

  it('is a no-op on a fresh database and creates no archive stores', async () => {
    // openCryptoDb on an empty origin: oldVersion 0 → migration must skip.
    const db = await openCryptoDb();

    expect(db.objectStoreNames.contains(USERS_OLD_V9_STORE)).toBe(false);
    expect(db.objectStoreNames.contains(MESSAGES_OLD_V9_STORE)).toBe(false);
    expect(db.objectStoreNames.contains(SHARES_OLD_V9_STORE)).toBe(false);
    expect(db.objectStoreNames.contains(COMMENTS_OLD_V9_STORE)).toBe(false);
    expect(
      db.objectStoreNames.contains(MESSAGE_KEY_MANIFEST_OLD_V9_STORE),
    ).toBe(false);
    expect(db.objectStoreNames.contains(ONE_TO_ONE_MESSAGES_OLD_V9_STORE)).toBe(
      false,
    );

    // Base schema still exists and is empty.
    expect(db.objectStoreNames.contains(USERS_STORE)).toBe(true);
    expect(await countRows(db, USERS_STORE)).toBe(0);

    db.close();
  });

  it('does not create archive stores for empty active stores on upgrade', async () => {
    // Upgrade from version 10 with an *empty* users/messages set: the migration
    // runs but, finding nothing to archive, must not spawn empty archive stores.
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 10);
      request.onupgradeneeded = () => {
        const db = request.result;
        const users = db.createObjectStore(USERS_STORE, { keyPath: 'keyId' });
        users.createIndex('username', 'username', { unique: true });
        db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
        db.createObjectStore(SHARES_STORE, { keyPath: 'id' });
        db.createObjectStore(COMMENTS_STORE, { keyPath: 'id' });
        db.createObjectStore(MESSAGE_KEY_MANIFEST_STORE, {
          keyPath: ['messageId', 'keyId'],
        });
        db.createObjectStore(ONE_TO_ONE_MESSAGES_STORE, { keyPath: 'id' });
        // No rows seeded.
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });

    const db = await openCryptoDb();

    expect(db.objectStoreNames.contains(USERS_OLD_V9_STORE)).toBe(false);
    expect(db.objectStoreNames.contains(MESSAGES_OLD_V9_STORE)).toBe(false);

    db.close();
  });

  it('keeps valid v10 user records in the active store and creates no users archive', async () => {
    // A dev database that already holds v10 records at version 10 must not
    // have its working identities thrown into the archive by a version-keyed
    // migration. Only genuine v9-era rows are legacy.
    await seedVersion10DbWithUsers([V10_USER]);
    const db = await openCryptoDb();

    expect(db.objectStoreNames.contains(USERS_OLD_V9_STORE)).toBe(false);

    const users = await getAllRows(db, USERS_STORE);
    expect(users).toEqual([V10_USER]);

    db.close();
  });

  it('archives only the legacy v9 user when both shapes are present', async () => {
    await seedVersion10DbWithUsers([LEGACY_USER, V10_USER]);
    const db = await openCryptoDb();

    // The v9 row ("alice", publicJwk) is archived; the v10 row ("bob") stays.
    const archived = await getAllRows(db, USERS_OLD_V9_STORE);
    expect(archived).toEqual([LEGACY_USER]);

    const active = await getAllRows(db, USERS_STORE);
    expect(active).toEqual([V10_USER]);

    db.close();
  });
});
