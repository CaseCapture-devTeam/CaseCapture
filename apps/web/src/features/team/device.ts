import { TEAM_BOX_CHARS, TEAM_DEVICE_ID_RE, TEAM_DEVICE_KEY_MAX, TEAM_DEVICE_KEY_MIN } from '@casecapture/shared';
import { fromBase64Url, toBase64Url } from '@/features/share/crypto';
import { db } from '@/storage/db';
import type { TeamApi } from './api';
import { isTeamKeyText } from './model';

/**
 * The lock of THIS device, for the colleagues a dentist adds inside the app (no link): every device makes an RSA-OAEP 2048 key pair the first time it needs
 * one. The PRIVATE half is made non-extractable and never leaves the device (it is kept as the `CryptoKey` object itself in the per-user kv, which IndexedDB
 * stores by structured clone: nobody, not even this page's own code, can read its bytes). The PUBLIC half is registered with the server under a short device id.
 * A device that holds a case key locks it ("a box") with another device's public half; only that device can open the box. The server stores boxes and public
 * keys and can open neither: a case key never reaches it in a usable form.
 *
 * Device only: the row starts with `team.`, which `storage/backup.ts isDeviceOnlyKey` keeps out of every `.ccbackup` and the Drive library. Sign-out keeps it
 * (the next sign-in on this device registers the same lock again), but tells the server to forget the device so its boxes go.
 *
 * Where Web Crypto or RSA-OAEP is missing there is simply no lock: every function says "no" (null / false) and the invite links keep working.
 */

export const DEVICE_ROW = 'team.device';

export interface DeviceLock {
  deviceId: string;
  /** SPKI, base64url (392 characters for RSA-2048). */
  publicKey: string;
}

interface DeviceRow extends DeviceLock {
  privateKey: CryptoKey;
  createdAt: number;
}

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;

/** Where the lock is kept. The app uses the open per-user database; tests may hand in another place (for an environment that cannot store a `CryptoKey`). */
export interface LockStore {
  read(): Promise<unknown>;
  /** Keep `row` unless a lock is already there (another tab won): resolves the lock that is kept. */
  keep(row: DeviceRow): Promise<unknown>;
}

const kvStore: LockStore = {
  read: async () => (await db.kv.get(DEVICE_ROW))?.value,
  keep: (row) =>
    db.transaction('rw', db.kv, async () => {
      const there = (await db.kv.get(DEVICE_ROW))?.value;
      if (isRow(there)) return there;
      await db.kv.put({ key: DEVICE_ROW, value: row });
      return row;
    }),
};

let store: LockStore = kvStore;
/** Tests only: keep the lock somewhere else (null: the open database again). */
export function setLockStoreForTests(s: LockStore | null): void {
  store = s ?? kvStore;
  loading = new WeakMap();
  settled = new WeakMap();
  registered = new WeakMap();
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function isRow(v: unknown): v is DeviceRow {
  if (!isObj(v)) return false;
  const k = v.privateKey;
  return (
    typeof v.deviceId === 'string' &&
    TEAM_DEVICE_ID_RE.test(v.deviceId) &&
    typeof v.publicKey === 'string' &&
    v.publicKey.length >= TEAM_DEVICE_KEY_MIN &&
    v.publicKey.length <= TEAM_DEVICE_KEY_MAX &&
    isObj(k) &&
    (k as { type?: unknown }).type === 'private'
  );
}

/* ------------------------------ the lock of the open database ------------------------------ */

// One entry per open database INSTANCE (a new one is made at every sign-in): the lock of one person's device is never read for another.
let loading = new WeakMap<object, Promise<DeviceRow | null>>();
let settled = new WeakMap<object, DeviceRow | null>();

export const supported = (): boolean => typeof globalThis.crypto !== 'undefined' && !!globalThis.crypto.subtle && typeof globalThis.crypto.subtle.generateKey === 'function';

async function readOrMake(make: boolean): Promise<DeviceRow | null> {
  const there = await store.read();
  if (isRow(there)) return there;
  if (!make || !supported()) return null;
  const subtle = globalThis.crypto.subtle;
  // The private half is generated NON-extractable: there is no way to read its bytes afterwards, only to use it on this device.
  const pair = await subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['encrypt', 'decrypt']);
  const publicKey = toBase64Url(new Uint8Array(await subtle.exportKey('spki', pair.publicKey)));
  const id = new Uint8Array(9);
  globalThis.crypto.getRandomValues(id);
  const row: DeviceRow = { deviceId: toBase64Url(id), publicKey, privateKey: pair.privateKey, createdAt: Date.now() };
  const kept = await store.keep(row);
  return isRow(kept) ? kept : null;
}

/**
 * This device's lock: made once, then read back. Resolves null where there is no Web Crypto / RSA-OAEP (and when the device's storage cannot keep a
 * key): then the app simply has no lock. Never throws.
 */
export function ensureDeviceLock(): Promise<DeviceLock | null> {
  const mine = db;
  let p = loading.get(mine);
  if (!p) {
    p = readOrMake(true).then(
      (row) => {
        settled.set(mine, row);
        return row;
      },
      () => {
        // A storage hiccup: try again next time rather than remembering "no lock".
        loading.delete(mine);
        return null;
      },
    );
    loading.set(mine, p);
  }
  return p.then((row) => (row ? { deviceId: row.deviceId, publicKey: row.publicKey } : null));
}

/** The id of this device's lock when it is already known in memory (null before `ensureDeviceLock` / `registerDevice` ran). Synchronous: it is what every team request names in its header. */
export const currentDeviceId = (): string | null => settled.get(db)?.deviceId ?? null;

/** The lock as stored, without making one (what opening a box and signing out need). */
async function existing(): Promise<DeviceRow | null> {
  const mine = db;
  const known = settled.get(mine);
  if (known) return known;
  try {
    const row = await readOrMake(false);
    if (row) settled.set(mine, row);
    return row;
  } catch {
    return null;
  }
}

/**
 * Read this device's lock into memory when one was made before (so the next requests name the device), without making one. The app does it as part of
 * `registerDevice`; a test that switches between people's databases does it after each switch.
 */
export async function loadDeviceLock(): Promise<DeviceLock | null> {
  const row = await existing();
  return row ? { deviceId: row.deviceId, publicKey: row.publicKey } : null;
}

/* ------------------------------ boxes ------------------------------ */

/**
 * The case key (its 43-character text) locked for one device: the 32 key bytes encrypted with that device's public key (RSA-OAEP, SHA-256), as base64url.
 * Exactly {@link TEAM_BOX_CHARS} characters. Throws when the key text or the public key is not valid (the caller leaves that device out).
 */
export async function boxFor(publicKey: string, caseKeyText: string): Promise<string> {
  if (!isTeamKeyText(caseKeyText)) throw new Error('team_key_invalid');
  if (typeof publicKey !== 'string' || publicKey.length < TEAM_DEVICE_KEY_MIN || publicKey.length > TEAM_DEVICE_KEY_MAX) throw new Error('team_device_invalid');
  if (!supported()) throw new Error('web_crypto_missing');
  const subtle = globalThis.crypto.subtle;
  const pub = await subtle.importKey('spki', fromBase64Url(publicKey) as BufferSource, RSA, false, ['encrypt']);
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, pub, fromBase64Url(caseKeyText) as BufferSource));
  const box = toBase64Url(sealed);
  if (box.length !== TEAM_BOX_CHARS) throw new Error('team_box_invalid');
  return box;
}

/**
 * Any small secret (1 to {@link BOX_BYTES_MAX} bytes) locked for one public key, in the same box shape as a case key (RSA-OAEP, SHA-256; exactly {@link TEAM_BOX_CHARS} characters). The link
 * for another app locks its case key, edit token and PIN together this way. Throws when the public key or the size is not valid.
 */
export const BOX_BYTES_MAX = 190;
export async function boxBytesFor(publicKey: string, bytes: Uint8Array): Promise<string> {
  if (bytes.length < 1 || bytes.length > BOX_BYTES_MAX) throw new Error('team_box_size');
  if (typeof publicKey !== 'string' || publicKey.length < TEAM_DEVICE_KEY_MIN || publicKey.length > TEAM_DEVICE_KEY_MAX) throw new Error('team_device_invalid');
  if (!supported()) throw new Error('web_crypto_missing');
  const subtle = globalThis.crypto.subtle;
  const pub = await subtle.importKey('spki', fromBase64Url(publicKey) as BufferSource, RSA, false, ['encrypt']);
  const box = toBase64Url(new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, pub, bytes as BufferSource)));
  if (box.length !== TEAM_BOX_CHARS) throw new Error('team_box_invalid');
  return box;
}

/** The bytes a box made with {@link boxBytesFor} holds when opened with `privateKey`, or null (a box for another key, a damaged one). Never throws. */
export async function openSealedBytes(privateKey: CryptoKey, box: string): Promise<Uint8Array | null> {
  try {
    if (typeof box !== 'string' || box.length !== TEAM_BOX_CHARS || !supported()) return null;
    return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, fromBase64Url(box) as BufferSource));
  } catch {
    return null;
  }
}

/**
 * The case key text a box holds when opened with `privateKey`, or null when it does not open (a box for another key, a damaged one). The one place a box is
 * opened: this device's own key and the account's key (`accountLock.ts`) both come through here. Never throws.
 */
export async function openSealed(privateKey: CryptoKey, box: string): Promise<string | null> {
  try {
    if (typeof box !== 'string' || box.length !== TEAM_BOX_CHARS || !supported()) return null;
    const raw = new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, fromBase64Url(box) as BufferSource));
    const text = toBase64Url(raw);
    return isTeamKeyText(text) ? text : null;
  } catch {
    return null;
  }
}

/** The case key text a box holds, or null when this device cannot open it (a box for another device, a damaged one, no lock here). Never throws. */
export async function openBox(box: string): Promise<string | null> {
  try {
    if (typeof box !== 'string' || box.length !== TEAM_BOX_CHARS) return null;
    const lock = await existing();
    return lock ? await openSealed(lock.privateKey, box) : null;
  } catch {
    return null;
  }
}

/* ------------------------------ the server's side ------------------------------ */

/** A failed registration is tried again at the next start / pulse / reconnect, but not more often than this. */
export const REGISTER_RETRY_MS = 60_000;

interface Registration {
  mark: string;
  ok: boolean;
  at: number;
}
let registered = new WeakMap<object, Registration>();

/**
 * Tell the server this device's public half (once per sign-in / app start: remembered in memory). A failure is remembered for a minute, so a pulse
 * every 20 seconds does not hammer a server that said no. Resolves true when the server has this device now. Never throws.
 */
export async function registerDevice(api: Pick<TeamApi, 'putDevice'>, now: () => number = Date.now): Promise<boolean> {
  const mine = db;
  const lock = await ensureDeviceLock();
  if (!lock) return false;
  const mark = `${lock.deviceId}:${lock.publicKey}`;
  const have = registered.get(mine);
  if (have && have.mark === mark && (have.ok || now() - have.at < REGISTER_RETRY_MS)) return have.ok;
  try {
    await api.putDevice({ deviceId: lock.deviceId, publicKey: lock.publicKey });
    registered.set(mine, { mark, ok: true, at: now() });
    return true;
  } catch {
    registered.set(mine, { mark, ok: false, at: now() });
    return false;
  }
}

/**
 * Sign-out: ask the server to forget this device (its boxes go with it). Best effort and silent: offline or refused, sign-out goes on. The lock itself
 * stays in this person's database, so the next sign-in here registers the same device again.
 */
export async function forgetDevice(api: Pick<TeamApi, 'deleteDevice'>): Promise<void> {
  const mine = db;
  const lock = await existing();
  registered.delete(mine);
  if (!lock) return;
  try {
    await api.deleteDevice(lock.deviceId);
  } catch {
    /* the server forgets a device that is never seen again */
  }
}
