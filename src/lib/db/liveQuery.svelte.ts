// Bridges PouchDB's own changes feed into Svelte reactivity. Screens fetch
// their data once (in an $effect keyed off `dbChanges.version` below)
// because PouchDB reads are plain promises with no reactivity of their
// own — that's fine for changes the screen itself made (it already has the
// result in hand), but docs arriving via CouchDB replication (sync.svelte.ts)
// or from elsewhere land in the local db with nothing to tell an already-
// mounted screen to re-read it. This is that signal.
import { db } from './index';

class DbChanges {
  version = $state(0);

  private started = false;
  private debounceHandle: ReturnType<typeof setTimeout> | null = null;

  start(): void {
    if (this.started) return;
    this.started = true;
    db.changes({ live: true, since: 'now' }).on('change', () => {
      // A single replication pass can land many docs in quick succession
      // (e.g. the very first sync after a fresh install/wipe) — coalesce
      // those into one re-fetch per screen instead of one per doc.
      if (this.debounceHandle != null) clearTimeout(this.debounceHandle);
      this.debounceHandle = setTimeout(() => {
        this.debounceHandle = null;
        this.version += 1;
      }, 250);
    });
  }
}

export const dbChanges = new DbChanges();
