// Last-write-wins for replication conflicts. CouchDB's own default winner is
// chosen by revision history, not by time, so whenever a doc has more than one
// live revision the one with the newest `updatedAt` is kept and the others are
// deleted. The deletions replicate like any write, so they don't come back.
//
// Every device applies the same ordering, so two devices resolving the same
// conflict agree. Neither can delete the newest revision of all, even if it
// has only seen some of them.
import { EXERCISE_SEED } from './db/seedData/exercises';
import type { AnyDoc } from './db/schema';

/** `updatedAt` of anything the app created by itself, so that any real edit is newer. */
export const EPOCH = new Date(0).toISOString();

type Revision = AnyDoc & { _rev: string; _conflicts?: string[] };

const SEEDED_EXERCISE_IDS = new Set(EXERCISE_SEED.map((e) => `exercise:${e.id}`));

function isDefaultId(id: string): boolean {
  return id === 'settings:profile' || id === 'notes:pt-reference' || id.startsWith('muscle:') || SEEDED_EXERCISE_IDS.has(id);
}

/**
 * When the user last wrote this revision. Defaults seeded before EPOCH was
 * introduced carry the time their device was set up, which could beat real
 * data; a first revision that was never modified is recognised as a default.
 */
function editedAt(doc: Revision): string {
  const untouchedDefault = doc._rev.startsWith('1-') && doc.createdAt === doc.updatedAt && isDefaultId(doc._id);
  return untouchedDefault ? EPOCH : (doc.updatedAt ?? EPOCH);
}

/** Newest first. Ties go to the longer history, then the revision id, so the order never depends on the device. */
function newestFirst(a: Revision, b: Revision): number {
  const generation = (d: Revision) => Number(d._rev.split('-')[0]);
  return editedAt(b).localeCompare(editedAt(a)) || generation(b) - generation(a) || b._rev.localeCompare(a._rev);
}

export async function resolveDocConflicts(database: PouchDB.Database<AnyDoc>, id: string): Promise<void> {
  try {
    const current = (await database.get(id, { conflicts: true })) as Revision;
    if (!current._conflicts?.length) return;
    const others = await Promise.all(current._conflicts.map(async (rev) => (await database.get(id, { rev })) as Revision));
    const [, ...losers] = [current, ...others].sort(newestFirst);
    // A 409 here only means something else removed that revision first.
    await database.bulkDocs(losers.map((d) => ({ _id: id, _rev: d._rev, _deleted: true }) as unknown as AnyDoc));
    console.warn(`[sync] conflict on ${id}: kept the newest, removed ${losers.length} older revision(s)`);
  } catch (err) {
    // 404: deleted while we were looking. Anything else is retried by the next sweep.
    if ((err as PouchDB.Core.Error).status !== 404) console.error('[sync] could not resolve conflict on', id, (err as Error).name);
  }
}

/** Checks every doc. Run after replication, and at startup for conflicts left from earlier. */
export async function resolveAllConflicts(database: PouchDB.Database<AnyDoc>): Promise<void> {
  const res = await database.allDocs({ include_docs: true, conflicts: true });
  for (const row of res.rows) {
    if ((row.doc as Revision | undefined)?._conflicts?.length) await resolveDocConflicts(database, row.id);
  }
}

/** Resolves conflicts as they arrive, from replication or anywhere else. */
export function watchConflicts(database: PouchDB.Database<AnyDoc>): void {
  database.changes({ live: true, since: 'now', include_docs: true, conflicts: true }).on('change', (change) => {
    if ((change.doc as Revision | undefined)?._conflicts?.length) void resolveDocConflicts(database, change.id);
  });
  void resolveAllConflicts(database);
}
