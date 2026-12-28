import { archiveLegacyV9Stores } from './v11ArchiveLegacyV9Data.ts';
import type { DbMigration } from './types.ts';

/**
 * v12 — catch-up pass for the v9 legacy archive.
 *
 * The v11 migration only runs inside `onupgradeneeded`, i.e. when a database
 * is *upgraded* from version ≤ 10 to 11. A database that was already brought
 * to version 11 by an earlier build — before the v11 archive migration was
 * registered — never fires `onupgradeneeded` again at version 11, so its
 * legacy rows would sit in the active stores forever. They cannot be repaired
 * in place either: archive stores can only be created inside an upgrade
 * transaction, so a plain start-up pass has no way to add them.
 *
 * Bumping `DB_VERSION` to 12 re-opens exactly those databases through
 * `onupgradeneeded` (11 → 12) and re-runs the same idempotent, format-aware
 * archiving as v11. On a cleanly migrated database (or a fresh install) every
 * store is already free of legacy rows, so this is a cheap no-op that creates
 * no archive stores.
 */
export const v12CatchUpLegacyV9Archive: DbMigration = {
  version: 12,
  name: 'Catch-up: archive legacy v9 rows missed by v11',
  upgrade({ db, tx, oldVersion }) {
    if (oldVersion === 0) {
      return;
    }

    archiveLegacyV9Stores(db, tx);
  },
};
