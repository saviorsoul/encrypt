import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MESSAGES_OLD_V9_STORE,
  MESSAGES_STORE,
  DB_NAME,
  ONE_TO_ONE_MESSAGES_OLD_V9_STORE,
  ONE_TO_ONE_MESSAGES_STORE,
  openCryptoDb,
  USERS_OLD_V9_STORE,
  USERS_STORE,
} from '../cryptoDb.ts';

/**
 * v12 catch-up migration tests.
 *
 * The v12 migration exists for databases that were already brought to version
 * 11 by an earlier build — before the v11 archive migration was registered —
 * and therefore never ran the archive. Opening such a database at version 11
 * fires no `onupgradeneeded`, so the only way to repair it is a version bump
 * that re-opens it through `onupgradeneeded` (11 → 12) and re-runs the same
 * idempotent, format-aware archiving.
 *
 * Strategy: build a version-11 database with the base schema and legacy rows
 * but *no* archive stores (the "skipped" state), then open it through the real
 * `openCryptoDb` and assert v12 archives the legacy rows.
 */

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

const LEGACY_USER = {
  keyId: 'p256-alice-thumbprint',
  username: 'alice',
  publicJwk: { kty: 'EC', crv: 'P-256', x: 'x-value', y: 'y-value' },
  privateKeyDownloaded: true,
};

const V10_USER = {
  keyId: 'mldsa-bob-thumbprint',
  username: 'bob',
  mlDsaPublicKey: 'ml-dsa-pub-bob',
  mlKemPublicKey: 'ml-kem-pub-bob',
  bindingCredential: 'sig-bob',
  privateKeyDownloaded: true,
};

/**
 * Creates `crypto-db` at version 11 with the base schema and the given rows,
 * but deliberately does NOT run the v11 archive migration and does NOT create
 * any `*_old_v9` store — the state a database is in when it reached version 11
 * before the archive migration was registered.
 */
function seedVersion11DbSkippedArchive(options: {
  users: Record<string, unknown>[];
  messages?: Record<string, unknown>[];
  oneToOne?: Record<string, unknown>[];
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 11);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction!;

      const users = db.createObjectStore(USERS_STORE, { keyPath: 'keyId' });
      users.createIndex('username', 'username', { unique: true });
      db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
      const oneToOne = db.createObjectStore(ONE_TO_ONE_MESSAGES_STORE, {
        keyPath: 'id',
      });
      oneToOne.createIndex('threadKey', 'threadKey', { unique: false });

      for (const user of options.users) {
        tx.objectStore(USERS_STORE).put(user);
      }
      for (const message of options.messages ?? []) {
        tx.objectStore(MESSAGES_STORE).put(message);
      }
      for (const message of options.oneToOne ?? []) {
        tx.objectStore(ONE_TO_ONE_MESSAGES_STORE).put(message);
      }
    };

    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

describe('v12CatchUpLegacyV9Archive', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  it('archives legacy rows left behind by a database that reached v11 without the migration', async () => {
    await seedVersion11DbSkippedArchive({
      users: [LEGACY_USER, V10_USER],
      messages: [{ id: 'msg-1', payload: 'v9-cipher', createdAt: 1000 }],
      oneToOne: [
        {
          id: 'o2o-1',
          threadKey: 'thread-alice-bob',
          payload: 'v9-o2o',
          createdAt: 1003,
        },
      ],
    });

    // Opening at the current DB_VERSION (> 11) fires onupgradeneeded
    // (11 → 12); v11 is skipped (11 <= oldVersion) and v12 runs the archive.
    const db = await openCryptoDb();

    // Legacy user archived, valid v10 user kept.
    expect(await getAllRows(db, USERS_OLD_V9_STORE)).toEqual([LEGACY_USER]);
    expect(await getAllRows(db, USERS_STORE)).toEqual([V10_USER]);

    // Message / 1:1 stores have no row-level discriminator, so they archive
    // wholesale.
    expect(await countRows(db, MESSAGES_STORE)).toBe(0);
    expect(await getAllRows(db, MESSAGES_OLD_V9_STORE)).toEqual([
      { id: 'msg-1', payload: 'v9-cipher', createdAt: 1000 },
    ]);
    expect(await countRows(db, ONE_TO_ONE_MESSAGES_STORE)).toBe(0);
    expect(await getAllRows(db, ONE_TO_ONE_MESSAGES_OLD_V9_STORE)).toEqual([
      {
        id: 'o2o-1',
        threadKey: 'thread-alice-bob',
        payload: 'v9-o2o',
        createdAt: 1003,
      },
    ]);

    db.close();
  });

  it('is a no-op on an already-clean version-11 database', async () => {
    // Only a valid v10 user, nothing legacy: v12 must keep it and must not
    // spawn an empty users archive.
    await seedVersion11DbSkippedArchive({ users: [V10_USER] });
    const db = await openCryptoDb();

    expect(db.objectStoreNames.contains(USERS_OLD_V9_STORE)).toBe(false);
    expect(await getAllRows(db, USERS_STORE)).toEqual([V10_USER]);
    expect(await countRows(db, MESSAGES_STORE)).toBe(0);

    db.close();
  });
});
