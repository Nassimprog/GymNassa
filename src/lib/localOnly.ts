// Running without a sync server: the app works fully, but the data then lives
// only on this device, so it nudges towards regular exports. Also finds the
// sync server the app's own host offers, if any (the Docker image's built-in
// /couchdb/ proxy), to suggest in Config.
import type { DeviceSettingsDoc } from './db/schema';

export const EXPORT_REMINDER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isLocalOnly(device: Pick<DeviceSettingsDoc, 'couchDbUrl'>): boolean {
  return !device.couchDbUrl;
}

/** Whole days since the last export, or since install if there's never been one. Null if unknown. */
export function daysSinceBackup(device: Pick<DeviceSettingsDoc, 'lastExportAt' | 'installedAt'>, now = Date.now()): number | null {
  const since = device.lastExportAt ?? device.installedAt;
  if (!since) return null;
  const t = Date.parse(since);
  return Number.isNaN(t) ? null : Math.floor((now - t) / DAY_MS);
}

/** Local-only, and no export for EXPORT_REMINDER_DAYS (counting from install before the first one). */
export function exportReminderDue(
  device: Pick<DeviceSettingsDoc, 'couchDbUrl' | 'lastExportAt' | 'installedAt'>,
  now = Date.now(),
): boolean {
  if (!isLocalOnly(device)) return false;
  const days = daysSinceBackup(device, now);
  return days != null && days >= EXPORT_REMINDER_DAYS;
}

/**
 * The sync URL this app's own server offers, e.g. https://gym.example.com/couchdb/gymnassa,
 * or null when it offers none (a plain static host, the dev server, offline).
 */
export async function offeredSyncUrl(): Promise<string | null> {
  try {
    const res = await fetch('/gymnassa-server.json', { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const path = (body as { syncPath?: unknown } | null)?.syncPath;
    if (typeof path !== 'string' || !path.startsWith('/')) return null;
    return new URL(path, window.location.origin).href;
  } catch {
    return null;
  }
}
