/**
 * Rewrites every record in an object store inside an upgrade transaction.
 * Return `null` from `rewrite` to delete a record.
 */
export function rewriteObjectStore<T extends Record<string, unknown>>(
  store: IDBObjectStore,
  rewrite: (record: T) => T | null,
): void {
  const request = store.openCursor();

  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      return;
    }

    const next = rewrite(cursor.value as T);
    if (next === null) {
      cursor.delete();
    } else {
      cursor.update(next);
    }
    cursor.continue();
  };
}

/**
 * Moves legacy records from `sourceName` into a frozen `archiveName` store.
 *
 * When `isLegacy` is supplied, only records it returns `true` for are moved —
 * every other record stays in the source untouched. This lets a migration
 * preserve genuinely-legacy rows while keeping rows the new build can still
 * read (e.g. the v11 PQ migration archiving v9-era user records but leaving
 * valid v10 records in place). When omitted, every record is moved.
 *
 * The archive store is created lazily — only when the first legacy record is
 * encountered — with the given `keyPath` (mirroring the source key structure
 * so records keep their keys); it carries no indexes, because archives exist
 * for bulk retrieval / a future import feature, not indexed queries. A source
 * with no legacy records therefore never grows an empty archive store.
 *
 * Used by the v11 PQ migration to preserve legacy v9-era rows untouched
 * instead of deleting them (see `v11ArchiveLegacyV9Data.ts`).
 */
export function archiveStore(
  db: IDBDatabase,
  tx: IDBTransaction,
  sourceName: string,
  archiveName: string,
  keyPath: string | string[],
  isLegacy?: (record: unknown) => boolean,
): void {
  const source = tx.objectStore(sourceName);
  const request = source.openCursor();
  let archive: IDBObjectStore | null = null;

  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      return;
    }

    const value = cursor.value;
    if (isLegacy === undefined || isLegacy(value)) {
      if (archive === null) {
        if (!db.objectStoreNames.contains(archiveName)) {
          db.createObjectStore(archiveName, { keyPath });
        }
        archive = tx.objectStore(archiveName);
      }

      archive.put(value);
      cursor.delete();
    }

    cursor.continue();
  };
}
