// Talking to the sync server with the stored credentials: the connection check,
// and the wording for why a connection failed. No Svelte runes here.

export interface SyncFailure {
  /** A few words, for the header chip. */
  short: string;
  /** A full sentence, for Config and the nav menu. */
  message: string;
  /** True when retrying can't help until the credentials change. */
  credentials: boolean;
}

export const NO_PASSWORD: SyncFailure = {
  short: 'Password needed',
  message: 'Enter your sync username and password in Config.',
  credentials: true,
};

/** For a request that got no response at all. The browser doesn't say why. */
export function unreachableFailure(): SyncFailure {
  if (!navigator.onLine) {
    return { short: 'No internet', message: 'This device is offline.', credentials: false };
  }
  return {
    short: "Network can't be reached",
    message:
      "Can't reach the sync server. Check your network connection (and your VPN, if the server is on a private network) and the URL. A blocked request (CORS) looks the same.",
    credentials: false,
  };
}

export function statusFailure(status: number): SyncFailure {
  if (status === 401) return { short: 'Wrong password', message: 'Wrong username or password.', credentials: true };
  if (status === 403) return { short: 'No access', message: "This user doesn't have access to that database.", credentials: true };
  if (status === 404) return { short: 'Database not found', message: "That database doesn't exist on the server.", credentials: true };
  if (status >= 500) return { short: 'Server down', message: `The sync server is having trouble (${status}).`, credentials: false };
  return { short: 'Sync error', message: `The sync server responded with ${status}.`, credentials: false };
}

export function basicAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  return `Basic ${btoa(String.fromCharCode(...bytes))}`;
}

export type ConnectionCheck = { ok: true } | { ok: false; failure: SyncFailure };

/** Asks the server for the database's info with these credentials. */
export async function checkConnection(url: string, username: string, password: string): Promise<ConnectionCheck> {
  try {
    const res = await fetch(url, {
      headers: { Authorization: basicAuthHeader(username, password) },
      // Basic auth only: never send a cookie left over from the old sign-in.
      credentials: 'omit',
    });
    return res.ok ? { ok: true } : { ok: false, failure: statusFailure(res.status) };
  } catch {
    return { ok: false, failure: unreachableFailure() };
  }
}
