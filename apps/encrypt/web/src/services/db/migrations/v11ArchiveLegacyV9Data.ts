import {
  COMMENTS_OLD_V9_STORE,
  COMMENTS_STORE,
  MESSAGES_OLD_V9_STORE,
  MESSAGES_STORE,
  MESSAGE_KEY_MANIFEST_OLD_V9_STORE,
  MESSAGE_KEY_MANIFEST_STORE,
  ONE_TO_ONE_MESSAGES_OLD_V9_STORE,
  ONE_TO_ONE_MESSAGES_STORE,
  SHARES_OLD_V9_STORE,
  SHARES_STORE,
  USERS_OLD_V9_STORE,
  USERS_STORE,
} from '../cryptoDb.ts';
import { archiveStore } from './helpers.ts';
import type { DbMigration } from './types.ts';

/**
 * A user record is readable by the v10 build only when it carries the
 * post-quantum identity material: the ML-DSA-65 signing key, the ML-KEM-768
 * agreement key, and the owner-signed binding credential (ADR 0024). Legacy
 * v9-era records carry a single P-256 `publicJwk` instead, so the absence of
 * that trio is a reliable "this row is not readable under v10" signal — the
 * same test `parseStoredKeyRecord` applies when it loads users.
 *
 * The check is deliberately a cheap shape test, not a full parse: the
 * migration must not pull the PQ verification stack into the upgrade
 * transaction. A v10-shaped row with a tampered credential is still kept here
 * and rejected (fail-closed) at load time by the app, which is the correct
 * layer for that decision.
 */
function isLegacyV9UserRecord(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return true;
  }

  const record = value as Record<string, unknown>;
  return !(
    typeof record.mlDsaPublicKey === 'string' &&
    typeof record.mlKemPublicKey === 'string' &&
    typeof record.bindingCredential === 'string'
  );
}

/**
 * Archive every legacy v9-era store into its frozen `*_old_v9` counterpart.
 *
 * The `users` store is archived **format-aware**: only rows that fail the v10
 * shape test move to `users_old_v9`; valid v10 records (with the ML-DSA /
 * ML-KEM / binding-credential material) stay in place. This matters because
 * the migration keys off the database *version*, not the row contents — a
 * development database that already held v10 records at version 10 must not
 * have its working identities thrown into the archive. The remaining stores
 * are archived wholesale: their v9-era payloads are ECDH-wrapped and cannot
 * be unwrapped by the ML-KEM path regardless of where the row lives, so
 * moving them is preservation + cleanup, not loss of readable data.
 *
 * Shared by the v11 migration and the v12 catch-up (see
 * `v12CatchUpLegacyV9Archive.ts`). Idempotent: re-running it over already
 * clean stores finds nothing legacy and creates no archive stores.
 */
export function archiveLegacyV9Stores(
  db: IDBDatabase,
  tx: IDBTransaction,
): void {
  archiveStore(
    db,
    tx,
    USERS_STORE,
    USERS_OLD_V9_STORE,
    'keyId',
    isLegacyV9UserRecord,
  );
  archiveStore(db, tx, MESSAGES_STORE, MESSAGES_OLD_V9_STORE, 'id');
  archiveStore(db, tx, SHARES_STORE, SHARES_OLD_V9_STORE, 'id');
  archiveStore(db, tx, COMMENTS_STORE, COMMENTS_OLD_V9_STORE, 'id');
  archiveStore(
    db,
    tx,
    MESSAGE_KEY_MANIFEST_STORE,
    MESSAGE_KEY_MANIFEST_OLD_V9_STORE,
    ['messageId', 'keyId'],
  );
  archiveStore(
    db,
    tx,
    ONE_TO_ONE_MESSAGES_STORE,
    ONE_TO_ONE_MESSAGES_OLD_V9_STORE,
    'id',
  );
}

/**
 * v11 — archive legacy v9-era rows into frozen `*_old_v9` stores.
 *
 * The post-quantum (v10 protocol) build is the first to bump `DB_VERSION`
 * past 10, so a database upgraded from a 0.5.9 / 0.5.10 install holds rows
 * written entirely by a v9-era build. Those rows are undecryptable under v10
 * (the ciphertext is wrapped to P-256/ECDH material the ML-KEM path cannot
 * unwrap), and the `users` rows additionally block re-onboarding: the store
 * has a unique index on `username`, so a legacy row still holding `"alice"`
 * makes a fresh v10 `"alice"` hit a `ConstraintError` even though the v10
 * loader treats the legacy row as absent.
 *
 * Rather than delete that data, this migration *moves* it untouched into
 * parallel archive stores:
 *
 *  1. **It fixes the login-breaking collision.** Archiving the legacy user
 *     rows frees their usernames for v10 re-onboarding.
 *  2. **It preserves the old data.** The rows stay on disk, untouched, for
 *     recovery / audit / a future "import legacy data" feature. (They are
 *     *not* made readable in the v10 UI — that would require reviving the v9
 *     decrypt paths, which ADR 0024 rejects; this is preservation, not
 *     migration of content.)
 *
 * The `users` archive is format-aware (see `archiveLegacyV9Stores`) so that
 * databases which already contain valid v10 records at version 10 keep them;
 * only genuine v9-era rows are archived. Fresh installs (`oldVersion === 0`)
 * have nothing to archive and are skipped.
 *
 * Archive stores carry the source `keyPath` but no indexes (bulk retrieval
 * only). The `comments` archive (`comments_old_v9`) already exists from the
 * v10 migration; any straggler comments written after it are appended here.
 */
export const v11ArchiveLegacyV9Data: DbMigration = {
  version: 11,
  name: 'Archive legacy v9 rows to *_old_v9 stores',
  upgrade({ db, tx, oldVersion }) {
    if (oldVersion === 0) {
      return;
    }

    archiveLegacyV9Stores(db, tx);
  },
};
