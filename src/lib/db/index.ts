import PouchDB from 'pouchdb-browser';
import PouchDBFind from 'pouchdb-find';
import type { AnyDoc } from './schema';

PouchDB.plugin(PouchDBFind);

// The app only ever reads/writes this local database directly — CouchDB
// replication (build-order step 5, see sync.svelte.ts) runs as a layer on
// top via db.sync(), never replacing these local reads/writes. Everything
// still works fully offline; sync is purely opportunistic.
export const db = new PouchDB<AnyDoc>('gymnassa');

// High sentinel for allDocs prefix range scans: `${prefix}:` .. `${prefix}:${RANGE_END}`
// covers every id starting with that prefix, since U+FFF0 sorts after any
// realistic id character.
export const RANGE_END = '￰';

let indexesReady: Promise<void> | null = null;

// A few persistent Mango indexes instead of design-doc sprawl (spec 4).
// Reserved for genuinely filtered queries (logs by date range, by
// exerciseId) — full "every doc of this type" listings use allByType below.
export function ensureIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      await db.createIndex({ index: { fields: ['type'] } });
      await db.createIndex({ index: { fields: ['type', 'date'] } });
      await db.createIndex({ index: { fields: ['type', 'exerciseId'] } });
    })();
  }
  return indexesReady;
}

/**
 * All docs whose `_id` starts with `${prefix}:`, via allDocs key range
 * rather than `db.find` — `find()` silently defaults to CouchDB's
 * `limit: 25` when none is given, which would truncate a full exercise or
 * muscle listing. IDs are prefixed by type specifically so this range scan
 * works (spec section 4).
 */
export async function allByType<T>(prefix: string): Promise<T[]> {
  const res = await db.allDocs<T>({
    startkey: `${prefix}:`,
    endkey: `${prefix}:${RANGE_END}`,
    include_docs: true,
  });
  return res.rows.map((row) => row.doc).filter((doc): doc is NonNullable<typeof doc> => doc != null) as T[];
}

export async function docExists(id: string): Promise<boolean> {
  try {
    await db.get(id);
    return true;
  } catch (err) {
    if ((err as PouchDB.Core.Error).status === 404) return false;
    throw err;
  }
}
