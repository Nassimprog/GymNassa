// PouchDB live two-way replication to the CouchDB server (spec 2/5.
// Opportunistic: the app works identically whether this is connected or
// not, so nothing here ever blocks or is awaited by the rest of the app —
// it just updates a status the UI can show.
import PouchDB from 'pouchdb-browser';
import { db } from './db/index';
import { resolveAllConflicts } from './conflicts';
import { getDeviceSettings } from './db/queries';
import { NO_PASSWORD, checkConnection, statusFailure, unreachableFailure, type SyncFailure } from './syncConnection';
import type { AnyDoc, DeviceSettingsDoc } from './db/schema';

export type SyncStatus = 'synced' | 'syncing' | 'pending' | 'offline' | 'error';

const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 5 * 60 * 1000;

/**
 * Bump this to force `ensureFullCatchUp` to run again on every device,
 * even ones that already recorded a (possibly broken) prior run. See its
 * call site below for why version 1 didn't actually work.
 */
const FULL_CATCHUP_VERSION = 2;

/** Wording for each status. A failure's own reason replaces the 'error' line — see `syncManager.label`. */
const SYNC_LABEL: Record<SyncStatus, string> = {
  synced: 'Synced',
  syncing: 'Syncing…',
  pending: 'Connecting…',
  offline: 'Local only',
  error: 'Sync failed',
};

/**
 * settings:device (spec 8) is this install's own connection details
 * (CouchDB URL, theme) — never synced. The Ollama endpoint/model used to
 * live here too, but moved onto the synced profile doc: an installed PWA's
 * local storage can get evicted by the OS, and only synced data self-heals
 * from CouchDB afterwards (see the ProfileSettingsDoc field comment in
 * schema.ts). Exported (not inlined in `start()` below) so the sync smoke
 * test exercises this exact predicate rather than a hand-copied duplicate.
 */
export function isSyncableDoc(doc: { _id: string }): boolean {
  return !doc._id.startsWith('settings:device');
}

class SyncManager {
  status = $state<SyncStatus>('offline');
  /** Why sync is failing, while `status` is 'error'. */
  failure = $state<SyncFailure | null>(null);

  private handle: PouchDB.Replication.Sync<AnyDoc> | null = null;
  private currentUrl: string | null = null;
  private enabled = false;
  /** Bumped on every teardown, so callbacks from an older connection are ignored. */
  private generation = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RETRY_MIN_MS;
  // Set once the server has answered. PouchDB's own 'paused' event can fire
  // for a request that failed outright, so it isn't trusted on its own.
  private reachable = false;

  get label(): string {
    return this.status === 'error' && this.failure ? `Sync failed — ${this.failure.short}` : SYNC_LABEL[this.status];
  }

  /** Starts syncing with the stored credentials. A no-op if already started. */
  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    void this.connect();
  }

  /** Reconnects now, without waiting out the backoff: after new credentials, or when the app resumes. */
  restart(): void {
    this.enabled = true;
    this.retryDelay = RETRY_MIN_MS;
    void this.connect();
  }

  stop(): void {
    this.enabled = false;
    this.teardown();
    this.status = 'offline';
    this.failure = null;
  }

  private teardown(): void {
    this.generation += 1;
    if (this.retryTimer != null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.handle?.cancel();
    this.handle = null;
    this.currentUrl = null;
    this.reachable = false;
  }

  /** Drops the connection, shows why, and tries again later — doubling the wait each time. */
  private fail(generation: number, failure: SyncFailure): void {
    if (generation !== this.generation) return;
    this.teardown();
    this.status = 'error';
    this.failure = failure;
    // A wrong password won't fix itself, and hammering the server with it
    // can get the account locked.
    const wait = failure.credentials ? RETRY_MAX_MS : this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
    this.retryTimer = setTimeout(() => void this.connect(), wait);
  }

  private async connect(): Promise<void> {
    this.teardown();
    const generation = this.generation;
    const { couchDbUrl: url, couchDbUsername: username, couchDbPassword: password } = await getDeviceSettings();
    if (generation !== this.generation) return;

    if (!url) {
      this.status = 'offline';
      this.failure = null;
      return;
    }
    if (!username || !password) {
      this.status = 'error';
      this.failure = NO_PASSWORD;
      return;
    }

    // While retrying, the last failure stays on screen until something changes.
    if (this.status !== 'error') this.status = 'pending';
    const check = await checkConnection(url, username, password);
    if (generation !== this.generation) return;
    if (!check.ok) {
      this.fail(generation, check.failure);
      return;
    }
    this.failure = null;
    this.status = 'pending';
    this.currentUrl = url;

    // HTTP Basic on every request, so there's no session that can expire.
    const remote = new PouchDB<AnyDoc>(url, {
      auth: { username, password },
      skip_setup: true,
      fetch: (input, opts) =>
        fetch(input as string, { ...opts, credentials: 'omit' })
          .then((res) => {
            if (res.status === 401 || res.status >= 500) this.fail(generation, statusFailure(res.status));
            else if (generation === this.generation) this.reachable = true;
            return res;
          })
          .catch((err: unknown) => {
            if ((err as Error)?.name !== 'AbortError') this.fail(generation, unreachableFailure());
            throw err;
          }),
    });

    const current = () => generation === this.generation;
    this.handle = db
      .sync<AnyDoc>(remote, {
        live: true,
        // Retrying is done here (see `fail`), so that the reason is shown.
        retry: false,
        filter: isSyncableDoc,
      })
      .on('change', () => {
        if (current()) this.status = 'syncing';
      })
      .on('active', () => {
        if (current()) this.status = 'syncing';
      })
      .on('paused', (err) => {
        if (!current() || err || !this.reachable) return;
        void resolveAllConflicts(db);
        this.status = 'synced';
        this.retryDelay = RETRY_MIN_MS;
      })
      .on('denied', (err) => {
        console.error('[sync] write denied (permissions?)', (err as PouchDB.Core.Error).name);
      })
      .on('error', (err) => {
        const status = (err as PouchDB.Core.Error).status;
        console.error('[sync] error', status, (err as PouchDB.Core.Error).name);
        this.fail(generation, status ? statusFailure(status) : unreachableFailure());
      });

    void this.ensureFullCatchUp(url, remote);
  }

  /**
   * One-off, non-live pull of the remote's entire history, gated by
   * `settings:device.fullResyncVersion` reaching `FULL_CATCHUP_VERSION` so
   * it only ever runs once per device per version. Live `sync()`'s
   * incremental checkpoint is normally all that's needed — this exists
   * because a week of real server restarts/redeploys left real devices
   * reporting "synced" while a week of real meal logs they'd already
   * pushed were never pulled back down (confirmed present on the server
   * the whole time by reading it directly). Rather than chase exactly how
   * that checkpoint got out of sync, an unconditional full re-pull is
   * cheap to do once and guarantees it's repaired regardless of cause.
   * Runs alongside the live sync above, not instead of it — a second,
   * independent replication onto the same local db is safe since both
   * only ever write docs idempotently.
   */
  private async ensureFullCatchUp(couchDbUrl: string, remote: PouchDB.Database<AnyDoc>): Promise<void> {
    let device: PouchDB.Core.Document<DeviceSettingsDoc>;
    try {
      device = await db.get<DeviceSettingsDoc>('settings:device');
    } catch {
      return; // not seeded yet — the live sync above still runs normally
    }
    if ((device.fullResyncVersion ?? 0) >= FULL_CATCHUP_VERSION) {
      console.log(`[sync] full catch-up v${FULL_CATCHUP_VERSION} already done on this device, skipping`);
      return;
    }

    console.log(`[sync] running one-off full catch-up pull (v${FULL_CATCHUP_VERSION})…`);
    let result: PouchDB.Replication.ReplicationResult<AnyDoc>;
    try {
      // `checkpoint: false` is the actual fix here, not just belt-and-
      // suspenders: this pull uses the exact same filter as the live
      // sync's own pull half, so PouchDB computes the *same* replication
      // ID for both and — without this — would read the exact same stuck
      // checkpoint the live sync already had, fetching nothing "new" by
      // its own (wrong) accounting. `checkpoint: false` makes PouchDB
      // skip reading any existing checkpoint entirely and start this one
      // pull from sequence 0, independent of whatever the live sync
      // believes. It also skips writing a checkpoint for this call, which
      // is fine — it only ever needs to run once, gated by fullResyncAt.
      result = await db.replicate.from(remote, { filter: isSyncableDoc, checkpoint: false });
      await resolveAllConflicts(db);
    } catch (err) {
      console.error('[sync] one-off full catch-up pull failed — will retry on the next connect', (err as PouchDB.Core.Error).name);
      return;
    }
    console.log(`[sync] full catch-up pull done — wrote ${result.docs_written} doc(s), ${result.doc_write_failures} failure(s)`, result);
    if (this.currentUrl !== couchDbUrl) return; // moved on to a different server mid-pull

    try {
      device.fullResyncAt = new Date().toISOString();
      device.fullResyncVersion = FULL_CATCHUP_VERSION;
      await db.put(device);
    } catch {
      // Lost a write race on the singleton doc — harmless: the pull itself
      // already succeeded, so missing the flag only costs one more
      // (redundant but safe) full pull next time.
    }
  }

}

export const syncManager = new SyncManager();
