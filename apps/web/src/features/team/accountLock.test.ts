// The account lock talks to Node's own Web Crypto (real PBKDF2 / AES-GCM / RSA-OAEP) and its own IndexedDB, which keeps the non-extractable key.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { TEAM_ACCOUNT_KDF_ITERATIONS, teamAccountLockSchema, type TeamAccountLock } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { generateKey } from '@/features/share/crypto';
import { isDeviceOnlyKey, readLibraryData } from '@/storage/backup';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import {
  ACCOUNT_ROW,
  accountPrivateKey,
  accountState,
  createAccountLock,
  ensureAccountLock,
  openAccountBox,
  openAccountLock,
  unlockWithPassword,
} from './accountLock';
import { useTeamNudge } from './cache';
import { boxFor, setLockStoreForTests } from './device';

vi.setConfig({ testTimeout: 60000 });

const A = 'account-lock-a';
const B = 'account-lock-b';
const C = 'account-lock-c';
const PASSWORD = 'Correct-Horse-9!';

/** The server's side of the account lock, as one account sees it. */
function server(initial: TeamAccountLock | null = null) {
  const state = { lock: initial, puts: [] as TeamAccountLock[], gets: 0, checks: [] as string[], checkAnswer: null as ApiError | null };
  const api = {
    getAccountLock: vi.fn(async () => (state.gets++, state.lock)),
    putAccountLock: vi.fn(async (l: TeamAccountLock) => (state.puts.push(l), (state.lock = l))),
    checkPassword: vi.fn(async (p: string) => {
      state.checks.push(p);
      if (state.checkAnswer) throw state.checkAnswer;
    }),
  };
  return { state, api };
}

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  setLockStoreForTests(null);
  await openUserDb(A);
});
afterEach(async () => {
  closeUserDb();
  for (const id of [A, B, C]) await deleteUserDb(id);
  vi.unstubAllGlobals();
});

const stored = async () => (await db.kv.get(ACCOUNT_ROW))?.value as { publicKey: string; privateKey: CryptoKey; at: number } | undefined;

describe('making the account lock', () => {
  it('keeps the private half NON-extractable, sends only the locked form, and the lock fits its contract', async () => {
    const s = server();
    expect(await createAccountLock(PASSWORD, s.api)).toBe(true);
    expect(s.state.puts).toHaveLength(1);
    const lock = s.state.puts[0]!;
    expect(teamAccountLockSchema.safeParse(lock).success).toBe(true);
    expect(lock.iterations).toBe(TEAM_ACCOUNT_KDF_ITERATIONS);
    expect(lock.salt).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(lock.publicKey).toMatch(/^[A-Za-z0-9_-]{392}$/);
    expect(lock.wrappedKey).toMatch(/^[A-Za-z0-9_-]{1500,2400}$/);
    // The locked form is ciphertext: it is not a PKCS#8 wrapper in the clear (those start "MIIEv"), and the password is nowhere in what was sent.
    expect(lock.wrappedKey.startsWith('MIIE')).toBe(false);
    expect(JSON.stringify(s.state.puts)).not.toContain(PASSWORD);

    const row = (await stored())!;
    expect(row.publicKey).toBe(lock.publicKey);
    expect(row.privateKey.type).toBe('private');
    expect(row.privateKey.extractable).toBe(false);
    await expect(webcrypto.subtle.exportKey('pkcs8', row.privateKey)).rejects.toThrow();
    await expect(webcrypto.subtle.exportKey('jwk', row.privateKey)).rejects.toThrow();
    // Nothing of the private half is stored in a readable form next to it.
    expect(Object.keys(row).sort()).toEqual(['at', 'privateKey', 'publicKey']);
  });

  it('every lock is different (a random salt and a random key each time)', async () => {
    const s = server();
    await createAccountLock(PASSWORD, s.api);
    await createAccountLock(PASSWORD, s.api);
    const [one, two] = s.state.puts;
    expect(one!.salt).not.toBe(two!.salt);
    expect(one!.publicKey).not.toBe(two!.publicKey);
    expect(one!.wrappedKey).not.toBe(two!.wrappedKey);
  });

  it('says false, stores nothing and throws nothing when the server refuses', async () => {
    const api = {
      putAccountLock: vi.fn(async () => {
        throw new ApiError(0, 'offline');
      }),
    };
    expect(await createAccountLock(PASSWORD, api)).toBe(false);
    expect(await stored()).toBeUndefined();
    expect(await createAccountLock('', api)).toBe(false);
  });
});

describe('opening the account lock on another device', () => {
  it('the right password opens it on a brand-new device, and the key it gives opens a box made for the public half', async () => {
    const s = server();
    await createAccountLock(PASSWORD, s.api);
    const lock = s.state.lock!;

    await openUserDb(B);
    expect(await stored()).toBeUndefined();
    expect(await accountPrivateKey()).toBeNull();
    expect(await openAccountLock(PASSWORD, lock)).toBe(true);
    const row = (await stored())!;
    expect(row.publicKey).toBe(lock.publicKey);
    expect(row.privateKey.extractable).toBe(false);
    await expect(webcrypto.subtle.exportKey('pkcs8', row.privateKey)).rejects.toThrow();

    const { keyB64 } = await generateKey();
    const box = await boxFor(lock.publicKey, keyB64);
    expect(await openAccountBox(box)).toBe(keyB64);
    expect(await openAccountBox('A'.repeat(342))).toBeNull();
    expect(await openAccountBox('')).toBeNull();

    // A person who never opened the lock cannot open the box.
    await openUserDb(C);
    expect(await openAccountBox(box)).toBeNull();
  });

  it('a password with Arabic letters and symbols works exactly as typed', async () => {
    const s = server();
    const odd = 'كلمة-مرور ✓ 123';
    await createAccountLock(odd, s.api);
    await openUserDb(B);
    expect(await openAccountLock(odd, s.state.lock!)).toBe(true);
    await openUserDb(C);
    expect(await openAccountLock(odd.normalize('NFD') + ' ', s.state.lock!)).toBe(false);
  });

  it('a wrong password says false, never throws and stores nothing', async () => {
    const s = server();
    await createAccountLock(PASSWORD, s.api);
    await openUserDb(B);
    expect(await openAccountLock('Wrong-Password-1', s.state.lock!)).toBe(false);
    expect(await openAccountLock('', s.state.lock!)).toBe(false);
    expect(await stored()).toBeUndefined();
    expect(await accountPrivateKey()).toBeNull();
  });

  it('a damaged lock does not open and is not stored', async () => {
    const s = server();
    await createAccountLock(PASSWORD, s.api);
    const lock = s.state.lock!;
    await openUserDb(B);
    const flip = (v: string) => v.slice(0, 40) + (v[40] === 'A' ? 'B' : 'A') + v.slice(41);
    expect(await openAccountLock(PASSWORD, { ...lock, wrappedKey: flip(lock.wrappedKey) })).toBe(false);
    expect(
      await openAccountLock(PASSWORD, { ...lock, salt: lock.salt.slice(0, 3) + (lock.salt[3] === 'A' ? 'B' : 'A') + lock.salt.slice(4) }),
    ).toBe(false);
    expect(await openAccountLock(PASSWORD, { ...lock, iterations: 100_000 })).toBe(false);
    expect(await openAccountLock(PASSWORD, { ...lock, publicKey: 'x'.repeat(392) })).toBe(false);
    expect(await openAccountLock(PASSWORD, { nope: 1 } as never)).toBe(false);
    expect(await stored()).toBeUndefined();
  });

  it('a lock whose public half is not the one of its private half is not opened', async () => {
    const s = server();
    await createAccountLock(PASSWORD, s.api);
    const mine = s.state.lock!;
    const other = server();
    await createAccountLock(PASSWORD, other.api);
    await openUserDb(B);
    expect(await openAccountLock(PASSWORD, { ...mine, publicKey: other.state.lock!.publicKey })).toBe(false);
    expect(await stored()).toBeUndefined();
  });
});

describe('ensureAccountLock: the decision after every sign-in', () => {
  it('no lock on the server: makes one; asked again it does nothing more (one lock, one PUT)', async () => {
    const s = server();
    const n0 = useTeamNudge.getState().n;
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(true);
    expect(useTeamNudge.getState().n).toBeGreaterThan(n0);
    expect(s.state.puts).toHaveLength(1);
    const n1 = useTeamNudge.getState().n;
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(true);
    expect(await ensureAccountLock('anything else', s.api)).toBe(true);
    expect(s.state.puts).toHaveLength(1);
    // Nothing to tell the screens when nothing changed.
    expect(useTeamNudge.getState().n).toBe(n1);
  });

  it('two sign-ins at the same moment still make one lock', async () => {
    const s = server();
    const both = await Promise.all([ensureAccountLock(PASSWORD, s.api), ensureAccountLock(PASSWORD, s.api)]);
    expect(both).toEqual([true, true]);
    expect(s.state.puts).toHaveLength(1);
  });

  it('a lock on the server and a new device: opens it with the password, no PUT', async () => {
    const s = server();
    await ensureAccountLock(PASSWORD, s.api);
    await openUserDb(B);
    const n0 = useTeamNudge.getState().n;
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(true);
    expect(s.state.puts).toHaveLength(1);
    expect((await stored())!.publicKey).toBe(s.state.lock!.publicKey);
    expect(useTeamNudge.getState().n).toBeGreaterThan(n0);
  });

  it('a password that was reset since: a NEW lock with a different public half replaces the old one', async () => {
    const s = server();
    await ensureAccountLock(PASSWORD, s.api);
    const old = s.state.lock!;
    await openUserDb(B);
    expect(await ensureAccountLock('The-New-Password-7', s.api)).toBe(true);
    expect(s.state.puts).toHaveLength(2);
    expect(s.state.lock!.publicKey).not.toBe(old.publicKey);
    expect((await stored())!.publicKey).toBe(s.state.lock!.publicKey);
    // The old device finds the new lock at its next sign-in with the new password.
    await openUserDb(A);
    expect(await ensureAccountLock('The-New-Password-7', s.api)).toBe(true);
    expect((await stored())!.publicKey).toBe(s.state.lock!.publicKey);
    expect(s.state.puts).toHaveLength(2);
  });

  it('a lock the server lost: makes a new one even though this device still holds an old private half', async () => {
    const s = server();
    await ensureAccountLock(PASSWORD, s.api);
    const old = s.state.lock!;
    s.state.lock = null;
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(true);
    expect(s.state.lock!.publicKey).not.toBe(old.publicKey);
    expect((await stored())!.publicKey).toBe(s.state.lock!.publicKey);
  });

  it('never throws: an offline server is false and nothing is stored; the next sign-in tries again', async () => {
    const api = {
      getAccountLock: vi.fn(async () => {
        throw new ApiError(0, 'offline');
      }),
      putAccountLock: vi.fn(),
    };
    expect(await ensureAccountLock(PASSWORD, api)).toBe(false);
    expect(api.putAccountLock).not.toHaveBeenCalled();
    expect(await stored()).toBeUndefined();
    const s = server();
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(true);
  });

  it('with no Web Crypto nothing happens: no request, nothing stored, every call says no', async () => {
    vi.stubGlobal('crypto', undefined);
    const s = server();
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(false);
    expect(s.api.getAccountLock).not.toHaveBeenCalled();
    expect(s.api.putAccountLock).not.toHaveBeenCalled();
    expect(await createAccountLock(PASSWORD, s.api)).toBe(false);
    expect(
      await openAccountLock(PASSWORD, {
        publicKey: 'A'.repeat(392),
        wrappedKey: 'B'.repeat(1662),
        salt: 'C'.repeat(22),
        iterations: 600_000,
      }),
    ).toBe(false);
    expect(await openAccountBox('A'.repeat(342))).toBeNull();
    expect(await accountState(s.api)).toBe('unknown');
    expect(await unlockWithPassword(PASSWORD, s.api as never)).toBe('failed');
    expect(await stored()).toBeUndefined();
  });

  it('no RSA-OAEP in the browser: nothing throws and nothing is stored', async () => {
    vi.stubGlobal('crypto', {
      subtle: { ...webcrypto.subtle, generateKey: async () => Promise.reject(new Error('NotSupportedError')) },
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    });
    const s = server();
    expect(await ensureAccountLock(PASSWORD, s.api)).toBe(false);
    expect(s.state.puts).toHaveLength(0);
    expect(await stored()).toBeUndefined();
  });

  it("a person who signs in on a shared browser gets their own lock, never the other person's", async () => {
    const s = server();
    await ensureAccountLock(PASSWORD, s.api);
    await openUserDb(B);
    expect(await accountPrivateKey()).toBeNull();
    const other = server();
    expect(await ensureAccountLock('Someone-Else-1!', other.api)).toBe(true);
    expect((await stored())!.publicKey).toBe(other.state.lock!.publicKey);
    expect(other.state.lock!.publicKey).not.toBe(s.state.lock!.publicKey);
    await openUserDb(A);
    expect((await stored())!.publicKey).toBe(s.state.lock!.publicKey);
  });
});

describe('device only', () => {
  it('nothing of the account lock is in a backup file or the Drive library, and the row is one the backup leaves out', async () => {
    const s = server();
    await ensureAccountLock(PASSWORD, s.api);
    await db.kv.put({ key: 'some.setting', value: 'kept' });
    expect(isDeviceOnlyKey(ACCOUNT_ROW)).toBe(true);
    const saved = await readLibraryData();
    const keys = saved.kv.map((r) => r.key);
    expect(keys).toContain('some.setting');
    expect(keys).not.toContain(ACCOUNT_ROW);
    const text = JSON.stringify(saved);
    expect(text).not.toContain(s.state.lock!.publicKey);
    expect(text).not.toContain(s.state.lock!.wrappedKey);
  });
});

describe('the prompt on an already signed-in device', () => {
  it('says where the device stands: unknown offline, none, password, open', async () => {
    const s = server();
    expect(await accountState(s.api)).toBe('none');
    await createAccountLock(PASSWORD, s.api);
    expect(await accountState(s.api)).toBe('open');
    await openUserDb(B);
    expect(await accountState(s.api)).toBe('password');
    expect(await accountState({ getAccountLock: async () => Promise.reject(new ApiError(0, 'offline')) })).toBe('unknown');
  });

  it('a lock exists: the right password opens it (no password check, no PUT); a wrong one is "wrong" and stores nothing', async () => {
    const s = server();
    await createAccountLock(PASSWORD, s.api);
    await openUserDb(B);
    expect(await unlockWithPassword('Wrong-Password-1', s.api)).toBe('wrong');
    expect(await stored()).toBeUndefined();
    const n0 = useTeamNudge.getState().n;
    expect(await unlockWithPassword(PASSWORD, s.api)).toBe('opened');
    expect(useTeamNudge.getState().n).toBeGreaterThan(n0);
    expect(await accountState(s.api)).toBe('open');
    expect(s.state.checks).toEqual([]);
    expect(s.state.puts).toHaveLength(1);
  });

  it('no lock yet: the password is checked with the server first, then the lock is made', async () => {
    const s = server();
    expect(await unlockWithPassword(PASSWORD, s.api)).toBe('opened');
    expect(s.state.checks).toEqual([PASSWORD]);
    expect(s.state.puts).toHaveLength(1);
    expect(await accountState(s.api)).toBe('open');
  });

  it('no lock yet and the server says it is not the password: "wrong", no lock is made', async () => {
    const s = server();
    s.state.checkAnswer = new ApiError(401, 'invalid_credentials');
    expect(await unlockWithPassword('Nope-Nope-1', s.api)).toBe('wrong');
    expect(s.state.puts).toHaveLength(0);
    expect(await stored()).toBeUndefined();
  });

  it('too many tries, an offline server and a broken one each have their own answer', async () => {
    const s = server();
    s.state.checkAnswer = new ApiError(429, 'rate_limited');
    expect(await unlockWithPassword(PASSWORD, s.api)).toBe('too_many');
    s.state.checkAnswer = new ApiError(0, 'offline');
    expect(await unlockWithPassword(PASSWORD, s.api)).toBe('offline');
    s.state.checkAnswer = new ApiError(500, 'boom');
    expect(await unlockWithPassword(PASSWORD, s.api)).toBe('offline');
    s.state.checkAnswer = new ApiError(404, 'weird');
    expect(await unlockWithPassword(PASSWORD, s.api)).toBe('failed');
    expect(await unlockWithPassword('', s.api)).toBe('failed');
    expect(s.state.puts).toHaveLength(0);
  });
});
