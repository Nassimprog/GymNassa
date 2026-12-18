// Pure auth logic (crypto, storage, network) with no Svelte runes — kept
// separate from auth.svelte.ts's reactive `Auth` class so it can be
// exercised directly in a plain TypeScript/Node test, the same split
// queries.ts/progress.ts and cardio.ts already use elsewhere in the app.

export const PBKDF2_ITERATIONS = 100_000; // spec minimum
export const SALT_BYTES = 16;

const AUTH_STORAGE_KEY = 'gymnassa:auth';

export interface StoredAuth {
  username: string;
  saltB64: string;
  iterations: number;
  derivedKeyB64: string;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

export function readStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAuth) : null;
  } catch {
    return null;
  }
}

export function writeStoredAuth(auth: StoredAuth): void {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
}

export async function setupOfflineUnlock(username: string, password: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  writeStoredAuth({
    username,
    saltB64: toBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    derivedKeyB64: toBase64(key),
  });
}

/** Verifies a password offline against previously-stored PBKDF2 material. Null means no material (or wrong user) to check against. */
export async function verifyOffline(username: string, password: string): Promise<boolean | null> {
  const stored = readStoredAuth();
  if (!stored || stored.username !== username) return null;
  const candidate = await deriveKey(password, fromBase64(stored.saltB64), stored.iterations);
  return timingSafeEqual(candidate, fromBase64(stored.derivedKeyB64));
}
