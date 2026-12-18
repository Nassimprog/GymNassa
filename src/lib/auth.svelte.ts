// The optional app lock ("Require unlock when opening"), off by default. It
// only guards the UI: sync uses the credentials stored in settings:device (see
// sync.svelte.ts) and there is no server session.
//
// Unlocking checks the entered sync password against a PBKDF2 key kept in
// localStorage, so it works with no network.
import { readStoredAuth, setupOfflineUnlock, verifyOffline } from './authCore';
import type { DeviceSettingsDoc } from './db/schema';

export type AuthStatus = 'checking' | 'locked' | 'unlocked';

async function storeKey(device: DeviceSettingsDoc): Promise<void> {
  if (device.couchDbPassword) await setupOfflineUnlock(device.couchDbUsername, device.couchDbPassword);
}

class Auth {
  status = $state<AuthStatus>('checking');
  required = $state(false);

  /** Call once at startup, after seeding. */
  async init(device: DeviceSettingsDoc): Promise<void> {
    localStorage.removeItem('gymnassa:session'); // left over from the old 30-day sign-in
    // The browser can evict localStorage and keep the database, which must
    // not switch the lock off.
    if (device.requireUnlock && !readStoredAuth()) await storeKey(device);
    this.required = !!device.requireUnlock && readStoredAuth() != null;
    this.status = this.required ? 'locked' : 'unlocked';
  }

  /** After the lock setting is switched; the app stays open either way. */
  async setRequired(device: DeviceSettingsDoc): Promise<void> {
    if (device.requireUnlock) await storeKey(device);
    this.required = !!device.requireUnlock && readStoredAuth() != null;
  }

  /** New credentials mean a new unlock password. */
  async credentialsChanged(device: DeviceSettingsDoc): Promise<void> {
    if (device.requireUnlock) await this.setRequired(device);
  }

  async unlock(password: string): Promise<boolean> {
    const stored = readStoredAuth();
    const ok = !!stored && (await verifyOffline(stored.username, password)) === true;
    if (ok) this.status = 'unlocked';
    return ok;
  }

  lock(): void {
    this.status = 'locked';
  }
}

export const auth = new Auth();
