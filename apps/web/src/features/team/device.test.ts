// jsdom has no crypto.subtle and mixes up the byte-array classes Web Crypto checks; this file talks to Node's own Web Crypto and its own IndexedDB.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { TEAM_BOX_CHARS, TEAM_DEVICE_ID_RE } from '@casecapture/shared';
import { generateKey } from '@/features/share/crypto';
import { readLibraryData, isDeviceOnlyKey } from '@/storage/backup';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { DEVICE_ROW, REGISTER_RETRY_MS, boxFor, currentDeviceId, ensureDeviceLock, forgetDevice, openBox, registerDevice, setLockStoreForTests } from './device';
import { saveTeamKey, teamKeyRow } from './keys';

vi.setConfig({ testTimeout: 30000 });

const A = 'device-test-a';
const B = 'device-test-b';

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  setLockStoreForTests(null);
  await openUserDb(A);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(A);
  await deleteUserDb(B);
  setLockStoreForTests(null);
  vi.unstubAllGlobals();
});

describe('the lock of this device', () => {
  it('is made once, kept in the per-user database and reused', async () => {
    expect(currentDeviceId()).toBeNull();
    const first = await ensureDeviceLock();
    expect(first).not.toBeNull();
    expect(first!.deviceId).toMatch(TEAM_DEVICE_ID_RE);
    expect(first!.publicKey).toMatch(/^[A-Za-z0-9_-]{392}$/);
    expect(currentDeviceId()).toBe(first!.deviceId);
    expect(await ensureDeviceLock()).toEqual(first);
    // A fresh start of the app (nothing in memory) reads the same lock back from the database.
    setLockStoreForTests(null);
    expect(currentDeviceId()).toBeNull();
    expect(await ensureDeviceLock()).toEqual(first);
    const row = (await db.kv.get(DEVICE_ROW))!.value as { deviceId: string; publicKey: string; privateKey: CryptoKey; createdAt: number };
    expect(row.deviceId).toBe(first!.deviceId);
    expect(row.createdAt).toBeGreaterThan(0);
  });

  it('two people on one browser have their own locks, and sign-out then sign-in brings the same one back', async () => {
    const a = await ensureDeviceLock();
    await openUserDb(B);
    expect(currentDeviceId()).toBeNull();
    const b = await ensureDeviceLock();
    expect(b!.deviceId).not.toBe(a!.deviceId);
    await openUserDb(A);
    expect(await ensureDeviceLock()).toEqual(a);
  });

  it('keeps the private half non-extractable: its bytes can never be read, not even by this page', async () => {
    await ensureDeviceLock();
    const { privateKey, publicKey } = (await db.kv.get(DEVICE_ROW))!.value as { privateKey: CryptoKey; publicKey: string };
    expect(privateKey.type).toBe('private');
    expect(privateKey.extractable).toBe(false);
    await expect(webcrypto.subtle.exportKey('pkcs8', privateKey)).rejects.toThrow();
    await expect(webcrypto.subtle.exportKey('jwk', privateKey)).rejects.toThrow();
    // Only the public half is written anywhere else: it is 392 characters of SPKI, nothing of the private key is in it.
    expect(publicKey).toHaveLength(392);
  });

  it('is device only: nothing of it is in a backup file or the Drive library, and sign-out does not take it away', async () => {
    const lock = await ensureDeviceLock();
    await saveTeamKey('AbCd_fGh-JkLmNoP', (await generateKey()).keyB64);
    await db.kv.put({ key: 'some.setting', value: 'kept' });
    expect(isDeviceOnlyKey(DEVICE_ROW)).toBe(true);
    expect(isDeviceOnlyKey(teamKeyRow('AbCd_fGh-JkLmNoP'))).toBe(true);
    const saved = await readLibraryData();
    const keys = saved.kv.map((r) => r.key);
    expect(keys).toContain('some.setting');
    expect(keys).not.toContain(DEVICE_ROW);
    expect(JSON.stringify(saved)).not.toContain(lock!.publicKey);
    expect(JSON.stringify(saved)).not.toContain(lock!.deviceId);
  });

  it('there is simply no lock where Web Crypto is missing: nothing throws, and the other calls say no', async () => {
    vi.stubGlobal('crypto', undefined);
    setLockStoreForTests(null);
    expect(await ensureDeviceLock()).toBeNull();
    expect(currentDeviceId()).toBeNull();
    const putDevice = vi.fn();
    expect(await registerDevice({ putDevice })).toBe(false);
    expect(putDevice).not.toHaveBeenCalled();
    expect(await openBox('A'.repeat(TEAM_BOX_CHARS))).toBeNull();
    const deleteDevice = vi.fn();
    await forgetDevice({ deleteDevice });
    expect(deleteDevice).not.toHaveBeenCalled();
  });

  it('there is simply no lock where the browser has no RSA-OAEP: nothing throws', async () => {
    const subtle = webcrypto.subtle;
    vi.stubGlobal('crypto', { subtle: { ...subtle, generateKey: async () => Promise.reject(new Error('NotSupportedError')) }, getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
    setLockStoreForTests(null);
    expect(await ensureDeviceLock()).toBeNull();
  });

  it('uses a store handed in for a place that cannot keep a CryptoKey (tests only)', async () => {
    let held: unknown;
    setLockStoreForTests({
      read: async () => held,
      keep: async (row) => (held ??= row),
    });
    const lock = await ensureDeviceLock();
    expect(lock).not.toBeNull();
    expect(await db.kv.get(DEVICE_ROW)).toBeUndefined();
    expect(await ensureDeviceLock()).toEqual(lock);
  });
});

describe('boxes', () => {
  it('locks a case key for a device and the same device opens it (the 43-character text comes back)', async () => {
    const lock = (await ensureDeviceLock())!;
    const { keyB64 } = await generateKey();
    const box = await boxFor(lock.publicKey, keyB64);
    expect(box).toHaveLength(TEAM_BOX_CHARS);
    expect(box).toMatch(/^[A-Za-z0-9_-]{342}$/);
    expect(await openBox(box)).toBe(keyB64);
    expect((await openBox(box))!).toHaveLength(43);
    // A second box of the same key is a different text (RSA-OAEP is randomised) that opens to the same key.
    const again = await boxFor(lock.publicKey, keyB64);
    expect(again).not.toBe(box);
    expect(await openBox(again)).toBe(keyB64);
  });

  it('a box made for another device does not open, a damaged box does not open, nothing throws', async () => {
    const mine = (await ensureDeviceLock())!;
    await openUserDb(B);
    const other = (await ensureDeviceLock())!;
    const { keyB64 } = await generateKey();
    const forOther = await boxFor(other.publicKey, keyB64);
    await openUserDb(A);
    expect(mine.publicKey).not.toBe(other.publicKey);
    expect(await openBox(forOther)).toBeNull();
    const forMe = await boxFor(mine.publicKey, keyB64);
    const damaged = forMe.slice(0, 10) + (forMe[10] === 'A' ? 'B' : 'A') + forMe.slice(11);
    expect(damaged).not.toBe(forMe);
    expect(await openBox(damaged)).toBeNull();
    expect(await openBox('')).toBeNull();
    expect(await openBox('not a box!'.padEnd(TEAM_BOX_CHARS, '!'))).toBeNull();
    expect(await openBox('A'.repeat(TEAM_BOX_CHARS))).toBeNull();
    expect(await openBox(null as never)).toBeNull();
  });

  it('refuses to lock a key that is not a case key or for a key that is not a lock', async () => {
    const lock = (await ensureDeviceLock())!;
    await expect(boxFor(lock.publicKey, 'short')).rejects.toThrow();
    await expect(boxFor('x'.repeat(392), (await generateKey()).keyB64)).rejects.toThrow();
    await expect(boxFor('x', (await generateKey()).keyB64)).rejects.toThrow();
  });

  it('a device with no lock yet cannot open anything (and opening never makes one)', async () => {
    const lock = (await ensureDeviceLock())!;
    const box = await boxFor(lock.publicKey, (await generateKey()).keyB64);
    await openUserDb(B);
    expect(await openBox(box)).toBeNull();
    expect(await db.kv.get(DEVICE_ROW)).toBeUndefined();
  });
});

describe('telling the server', () => {
  it('registers once per start, and says the same thing again only after a start', async () => {
    const putDevice = vi.fn(async () => undefined);
    expect(await registerDevice({ putDevice })).toBe(true);
    expect(await registerDevice({ putDevice })).toBe(true);
    expect(putDevice).toHaveBeenCalledTimes(1);
    const lock = (await ensureDeviceLock())!;
    expect(putDevice).toHaveBeenCalledWith({ deviceId: lock.deviceId, publicKey: lock.publicKey });
    // A new start: nothing in memory.
    setLockStoreForTests(null);
    expect(await registerDevice({ putDevice })).toBe(true);
    expect(putDevice).toHaveBeenCalledTimes(2);
  });

  it('a refusal is remembered for a minute, then tried again; it never throws', async () => {
    let t = 1_000;
    const putDevice = vi.fn<() => Promise<void>>(async () => {
      throw new Error('offline');
    });
    expect(await registerDevice({ putDevice }, () => t)).toBe(false);
    expect(await registerDevice({ putDevice }, () => t + 1000)).toBe(false);
    expect(putDevice).toHaveBeenCalledTimes(1);
    t += REGISTER_RETRY_MS + 1;
    putDevice.mockImplementation(async () => undefined);
    expect(await registerDevice({ putDevice }, () => t)).toBe(true);
    expect(putDevice).toHaveBeenCalledTimes(2);
  });

  it('forgets the device on the server at sign-out, keeps the lock itself, and registers it again at the next start', async () => {
    const putDevice = vi.fn(async () => undefined);
    const deleteDevice = vi.fn(async () => undefined);
    await registerDevice({ putDevice });
    const lock = (await ensureDeviceLock())!;
    await forgetDevice({ deleteDevice });
    expect(deleteDevice).toHaveBeenCalledWith(lock.deviceId);
    expect(await ensureDeviceLock()).toEqual(lock);
    expect(await registerDevice({ putDevice })).toBe(true);
    expect(putDevice).toHaveBeenCalledTimes(2);
  });

  it('a sign-out with no network still goes on', async () => {
    await ensureDeviceLock();
    await expect(
      forgetDevice({
        deleteDevice: async () => {
          throw new Error('offline');
        },
      }),
    ).resolves.toBeUndefined();
  });

  it('a person who never had a lock makes none at sign-out', async () => {
    const deleteDevice = vi.fn();
    await forgetDevice({ deleteDevice });
    expect(deleteDevice).not.toHaveBeenCalled();
    expect(await db.kv.get(DEVICE_ROW)).toBeUndefined();
  });
});
