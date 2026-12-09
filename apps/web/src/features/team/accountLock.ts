import { TEAM_ACCOUNT_KDF_ITERATIONS, teamAccountLockSchema, type TeamAccountLock } from '@casecapture/shared';
import { fromBase64Url, toBase64Url } from '@/features/share/crypto';
import { isApiError } from '@/features/auth/api';
import { db } from '@/storage/db';
import { teamApi, isOffline, type TeamApi } from './api';
import { nudgeTeam } from './cache';
import { openSealed, openSealedBytes, supported } from './device';

/**
 * The account lock: ONE key pair per account, so the cases shared with a dentist open on ANY device right after they sign in (no other device needed).
 *
 *  - The PRIVATE half is made on a device, locked there with a key made from the dentist's password (PBKDF2-SHA256, 600,000 rounds, a random salt, then
 *    AES-256-GCM) and only that locked form (`wrappedKey`) goes to the server, which cannot open it. The server also keeps the PUBLIC half, listed among the
 *    account's devices under a reserved id, so a key holder locks a case key for the account like for any device (the case's `accountBox`).
 *  - Right after a sign-in the app opens the locked form with the password the dentist has just typed (`ensureAccountLock`), keeps the private half on this
 *    device as a NON-extractable `CryptoKey` (nobody, not even this page's own code, can read its bytes) and opens the account's boxes with it.
 *  - The password is used only to make the lock key, inside these functions: it is never stored, never sent to the server by this file (the one call that sends
 *    it is `checkPassword`, to the route that asks "is this my password?") and never part of an address. The case keys that boxes open are never logged.
 *
 * Device only: the row starts with `team.`, which `storage/backup.ts isDeviceOnlyKey` keeps out of every `.ccbackup` and the Drive library. Sign-out keeps it
 * (the next sign-in finds it again and does nothing). Where Web Crypto or RSA-OAEP is missing there is no account lock: every function says "no" and the
 * invite links keep working. A password that was reset cannot open the old lock: a new one is made and the server drops the old account boxes; the devices
 * that still hold the cases box them again by themselves.
 */

export const ACCOUNT_ROW = 'team.account';

interface AccountRow {
  /** SPKI, base64url. */
  publicKey: string;
  privateKey: CryptoKey;
  at: number;
}

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;
const enc = new TextEncoder();
const IV_BYTES = 12;
const SALT_BYTES = 16;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isRow = (v: unknown): v is AccountRow =>
  isObj(v) &&
  typeof v.publicKey === 'string' &&
  v.publicKey.length > 0 &&
  isObj(v.privateKey) &&
  (v.privateKey as { type?: unknown }).type === 'private';

type Database = typeof db;
const readRow = async (mine: Database): Promise<AccountRow | null> => {
  const there = (await mine.kv.get(ACCOUNT_ROW))?.value;
  return isRow(there) ? there : null;
};
const keepRow = (mine: Database, row: AccountRow): Promise<unknown> => mine.kv.put({ key: ACCOUNT_ROW, value: row });

/** The key a password makes (AES-256-GCM, never extractable). */
async function lockKeyOf(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Overwrite secret bytes once they are no longer needed. */
const wipe = (...parts: Uint8Array[]): void => parts.forEach((p) => p.fill(0));

/** Keep this private half (as a non-extractable key) for the open database. Returns the row that is now kept. */
async function importAndKeep(mine: Database, pkcs8: Uint8Array, publicKey: string): Promise<AccountRow> {
  const privateKey = await globalThis.crypto.subtle.importKey('pkcs8', pkcs8 as BufferSource, RSA, false, ['decrypt']);
  const row: AccountRow = { publicKey, privateKey, at: Date.now() };
  await keepRow(mine, row);
  return row;
}

/**
 * Make a NEW account lock with this password and tell the server: a fresh RSA-OAEP 2048 pair, the private half locked with the password and kept here as a
 * non-extractable key. Resolves true when the server has the new lock and this device holds its private half. Never throws.
 */
export async function createAccountLock(
  password: string,
  api: Pick<TeamApi, 'putAccountLock'> = teamApi,
  mine: Database = db,
): Promise<boolean> {
  let pkcs8: Uint8Array | null = null;
  try {
    if (!supported() || typeof password !== 'string' || !password) return false;
    const subtle = globalThis.crypto.subtle;
    // The pair is extractable ONLY so its private half can be locked once; no extractable copy is kept anywhere afterwards.
    const pair = await subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, [
      'encrypt',
      'decrypt',
    ]);
    const publicKey = toBase64Url(new Uint8Array(await subtle.exportKey('spki', pair.publicKey)));
    pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey));
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const sealed = new Uint8Array(
      await subtle.encrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        await lockKeyOf(password, salt, TEAM_ACCOUNT_KDF_ITERATIONS),
        pkcs8 as BufferSource,
      ),
    );
    const framed = new Uint8Array(IV_BYTES + sealed.length);
    framed.set(iv);
    framed.set(sealed, IV_BYTES);
    const wrappedKey = toBase64Url(framed);
    const lock: TeamAccountLock = { publicKey, wrappedKey, salt: toBase64Url(salt), iterations: TEAM_ACCOUNT_KDF_ITERATIONS };
    if (!teamAccountLockSchema.safeParse(lock).success) return false;
    // Somebody else signed in on this device meanwhile: the lock is not theirs to make.
    if (db !== mine) return false;
    // The server first, then this device: a lock the server holds can always be opened again with the password, a key only here could not.
    await api.putAccountLock(lock);
    await importAndKeep(mine, pkcs8, publicKey);
    return true;
  } catch {
    return false;
  } finally {
    if (pkcs8) wipe(pkcs8);
  }
}

/**
 * Open the account lock the server holds with this password and keep its private half on this device (non-extractable). Resolves false, never throws, when the
 * password does not open it (or the lock is damaged, or this device cannot keep a key): nothing is stored then.
 */
export async function openAccountLock(password: string, lock: TeamAccountLock, mine: Database = db): Promise<boolean> {
  let pkcs8: Uint8Array | null = null;
  try {
    if (!supported() || typeof password !== 'string' || !password || !teamAccountLockSchema.safeParse(lock).success) return false;
    const subtle = globalThis.crypto.subtle;
    const wrapped = fromBase64Url(lock.wrappedKey);
    if (wrapped.length <= IV_BYTES + 16) return false;
    const key = await lockKeyOf(password, fromBase64Url(lock.salt), lock.iterations);
    // A wrong password fails the AES-GCM check: nothing comes out.
    pkcs8 = new Uint8Array(
      await subtle.decrypt(
        { name: 'AES-GCM', iv: wrapped.slice(0, IV_BYTES) as BufferSource },
        key,
        wrapped.slice(IV_BYTES) as BufferSource,
      ),
    );
    const privateKey = await subtle.importKey('pkcs8', pkcs8 as BufferSource, RSA, false, ['decrypt']);
    // The private half must belong to the public half the server shows (a lock that does not fit itself is not opened).
    const probe = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const pub = await subtle.importKey('spki', fromBase64Url(lock.publicKey) as BufferSource, RSA, false, ['encrypt']);
    const back = new Uint8Array(
      await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, await subtle.encrypt({ name: 'RSA-OAEP' }, pub, probe as BufferSource)),
    );
    if (back.length !== probe.length || back.some((b, i) => b !== probe[i])) return false;
    await keepRow(mine, { publicKey: lock.publicKey, privateKey, at: Date.now() });
    return true;
  } catch {
    return false;
  } finally {
    if (pkcs8) wipe(pkcs8);
  }
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * The whole decision, safe to call after every sign-in (`password` is what the dentist has just typed): no Web Crypto → nothing; this device already holds the
 * private half of the lock the server holds → nothing; the server has no lock → make one; the server has one → open it, and when the password does NOT open it
 * (it was reset since) → make a NEW one. A lock that was made or opened tells the screens to list again (`nudgeTeam`). Calls are served one after the other.
 * Resolves whether this device holds the account lock now. Never throws: a failure is simply tried again at the next sign-in.
 */
export function ensureAccountLock(password: string, api: Pick<TeamApi, 'getAccountLock' | 'putAccountLock'> = teamApi): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    try {
      if (!supported()) return false;
      const mine = db;
      const server = await api.getAccountLock();
      const have = await readRow(mine);
      if (have && server && have.publicKey === server.publicKey) return true;
      const ready = server && (await openAccountLock(password, server, mine)) ? true : await createAccountLock(password, api, mine);
      if (ready) nudgeTeam();
      return ready;
    } catch {
      return false;
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

/** The account's private half as kept on this device (never extractable), or null when this device does not hold it. */
export async function accountPrivateKey(): Promise<CryptoKey | null> {
  try {
    return (await readRow(db))?.privateKey ?? null;
  } catch {
    return null;
  }
}

/** The account's public half (SPKI, base64url) as kept on this device, or null when this device does not hold the account lock. What a key is locked for (`boxFor`). Never throws. */
export async function accountPublicKey(): Promise<string | null> {
  try {
    return (await readRow(db))?.publicKey ?? null;
  } catch {
    return null;
  }
}

/** The case key text an account box holds, or null when this device does not hold the account's private half or the box does not open. Never throws. */
export async function openAccountBox(box: string): Promise<string | null> {
  const key = await accountPrivateKey();
  return key ? openSealed(key, box) : null;
}

/** The bytes an account box made with `boxBytes` holds, or null when this device does not hold the account's private half or the box does not open. Never throws. */
export async function openAccountBoxBytes(box: string): Promise<Uint8Array | null> {
  const key = await accountPrivateKey();
  return key ? openSealedBytes(key, box) : null;
}

/* ------------------------------ for the "open it now" prompt ------------------------------ */

/**
 * Where this device stands: `open` (it holds the private half of the server's lock), `password` (the server has a lock this device cannot open without the
 * password), `none` (the server has no lock yet), `unknown` (no Web Crypto, or the server could not be asked).
 */
export type AccountState = 'open' | 'password' | 'none' | 'unknown';

export async function accountState(api: Pick<TeamApi, 'getAccountLock'> = teamApi): Promise<AccountState> {
  try {
    if (!supported()) return 'unknown';
    const server = await api.getAccountLock();
    if (!server) return 'none';
    const have = await readRow(db);
    return have && have.publicKey === server.publicKey ? 'open' : 'password';
  } catch {
    return 'unknown';
  }
}

/** What typing the password in the prompt led to. */
export type UnlockResult = 'opened' | 'wrong' | 'too_many' | 'offline' | 'failed';

/**
 * The dentist typed their password on a device that is already signed in: open the account lock with it, or (the server has none yet) check the password with
 * the server and make one. The password goes only to `checkPassword`, in its body, and only when there is no lock to open it against. Never throws.
 */
export async function unlockWithPassword(
  password: string,
  api: Pick<TeamApi, 'getAccountLock' | 'putAccountLock' | 'checkPassword'> = teamApi,
): Promise<UnlockResult> {
  try {
    if (!supported() || !password) return 'failed';
    const server = await api.getAccountLock();
    if (server) {
      if (!(await openAccountLock(password, server))) return 'wrong';
    } else {
      try {
        await api.checkPassword(password);
      } catch (e) {
        if (isApiError(e) && e.status === 401) return 'wrong';
        if (isApiError(e) && e.status === 429) return 'too_many';
        throw e;
      }
      if (!(await createAccountLock(password, api))) return 'failed';
    }
    nudgeTeam();
    return 'opened';
  } catch (e) {
    return isOffline(e) ? 'offline' : 'failed';
  }
}
