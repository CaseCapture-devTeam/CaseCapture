// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_BOX_CHARS, TEAM_DEVICE_HEADER } from '@casecapture/shared';
import { setAccessToken } from '@/features/auth/api';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { webcrypto } from 'node:crypto';
import { ensureDeviceLock, setLockStoreForTests } from './device';
import { DEVICE_WAIT_MS, resetDeviceWaitForTests, teamApi } from './api';

/** The real client against a stand-in `fetch`: the paths, the bodies and the device header the server contract names. */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}
let seen: Seen[];
let answer: () => Response;
const ID = 'AbCd_fGh-JkLmNoP';
const USER = '1a2b3c4d-0000-4000-8000-000000000001';
const BOX = 'A'.repeat(TEAM_BOX_CHARS);

beforeEach(async () => {
  seen = [];
  answer = () => json(200, {});
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, method: String(init.method), headers: { ...(init.headers as Record<string, string>) }, body: typeof init.body === 'string' ? init.body : undefined });
      return answer();
    }),
  );
  setAccessToken('pass');
  setLockStoreForTests(null);
  await openUserDb('api-test');
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb('api-test');
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('the device calls', () => {
  it('PUT /v1/me/team-device with the id and the public key', async () => {
    const body = { deviceId: 'AAAAAAAAAAAA', publicKey: 'k'.repeat(392) };
    answer = () => json(200, { deviceId: body.deviceId });
    await teamApi.putDevice(body);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: '/v1/me/team-device', method: 'PUT' });
    expect(JSON.parse(seen[0]!.body!)).toEqual(body);
  });

  it('DELETE /v1/me/team-device/:id (an id that is not 12 URL-safe characters never reaches a path)', async () => {
    answer = () => new Response(null, { status: 204 });
    await teamApi.deleteDevice('AAAAAAAAAAAA');
    expect(seen[0]).toMatchObject({ url: '/v1/me/team-device/AAAAAAAAAAAA', method: 'DELETE' });
    await expect(teamApi.deleteDevice('../../admin')).rejects.toMatchObject({ status: 422 });
    expect(seen).toHaveLength(1);
  });

  it('GET /v1/dentists/:id/team-devices, keeping only well-formed devices', async () => {
    const good = { deviceId: 'AAAAAAAAAAAA', publicKey: 'k'.repeat(392) };
    answer = () => json(200, { devices: [good, { deviceId: 'short', publicKey: 'k'.repeat(392) }, { deviceId: 'BBBBBBBBBBBB', publicKey: 'k' }, 'x', null, { ...good, deviceId: 'CCCCCCCCCCCC', extra: 1 }] });
    expect(await teamApi.dentistDevices(USER)).toEqual([good]);
    expect(seen[0]).toMatchObject({ url: `/v1/dentists/${USER}/team-devices`, method: 'GET' });
    await expect(teamApi.dentistDevices('a/b')).rejects.toMatchObject({ status: 404 });
  });
});

describe('the member and box calls', () => {
  it('POST /v1/team-cases/:id/members with the role, the grant and the boxes', async () => {
    const body = { userId: USER, role: 'contributor' as const, stageGrant: 'g'.repeat(60), boxes: [{ userId: USER, deviceId: 'AAAAAAAAAAAA', box: BOX }] };
    const member = { userId: USER, name: 'Dr. X', specialty: null, role: 'contributor', stageGrant: null, joinedAt: 1, removedAt: null };
    answer = () => json(201, { member });
    expect(await teamApi.addMember(ID, body)).toEqual(member);
    expect(seen[0]).toMatchObject({ url: `/v1/team-cases/${ID}/members`, method: 'POST' });
    expect(JSON.parse(seen[0]!.body!)).toEqual(body);
  });

  it('PUT /v1/team-cases/:id/boxes and resolves how many were stored', async () => {
    const boxes = [{ userId: USER, deviceId: 'AAAAAAAAAAAA', box: BOX }];
    answer = () => json(200, { stored: 1 });
    expect(await teamApi.putBoxes(ID, boxes)).toBe(1);
    expect(seen[0]).toMatchObject({ url: `/v1/team-cases/${ID}/boxes`, method: 'PUT' });
    expect(JSON.parse(seen[0]!.body!)).toEqual({ boxes });
    await expect(teamApi.putBoxes('nope', boxes)).rejects.toMatchObject({ status: 404 });
  });

  it('a refusal comes back as the usual error with its code', async () => {
    answer = () => json(409, { error: { code: 'team_member_exists', message: 'x', fields: [] } });
    await expect(teamApi.addMember(ID, { userId: USER, role: 'viewer', boxes: [] })).rejects.toMatchObject({ status: 409, code: 'team_member_exists' });
  });
});

describe('the device header', () => {
  it('is sent on every team-case request once this device has a lock, and not before', async () => {
    answer = () => json(200, { led: [], joined: [] });
    await teamApi.list();
    expect(seen[0]!.headers[TEAM_DEVICE_HEADER]).toBeUndefined();
    const lock = (await ensureDeviceLock())!;
    await teamApi.list();
    await teamApi.open(ID, 0).catch(() => undefined);
    await teamApi.putBody(ID, new Uint8Array(40), 3).catch(() => undefined);
    await teamApi.getBody(ID, 2).catch(() => undefined);
    await teamApi.appendEntry(ID, { id: 'AAAAAAAAAAAA', kind: 'comment', data: 'd'.repeat(50) }).catch(() => undefined);
    await teamApi.removeMember(ID, 'me').catch(() => undefined);
    expect(seen).toHaveLength(7);
    for (const s of seen.slice(1)) expect(s.headers[TEAM_DEVICE_HEADER], s.url).toBe(lock.deviceId);
    // The other headers of those calls are still there.
    expect(seen[3]!.headers['If-Match']).toBe('"3"');
    expect(seen[4]!.headers['If-None-Match']).toBe('"2"');
  });

  it('is only an id: neither the public key nor a case key travels in a header or an address', async () => {
    const lock = (await ensureDeviceLock())!;
    answer = () => json(200, { led: [], joined: [] });
    await teamApi.list();
    for (const s of seen) {
      expect(JSON.stringify(s.headers)).not.toContain(lock.publicKey);
      expect(s.url).not.toContain('#');
      expect(s.url).not.toContain('k=');
    }
  });
});

describe('the account lock calls', () => {
  const lock = { publicKey: 'k'.repeat(392), wrappedKey: 'w'.repeat(1662), salt: 's'.repeat(22), iterations: 600_000 };

  it('GET /v1/me/team-account answers the lock, or null when there is none', async () => {
    answer = () => json(200, { lock });
    expect(await teamApi.getAccountLock()).toEqual(lock);
    expect(seen[0]).toMatchObject({ url: '/v1/me/team-account', method: 'GET' });
    expect(seen[0]!.body).toBeUndefined();
    answer = () => json(200, { lock: null });
    expect(await teamApi.getAccountLock()).toBeNull();
  });

  it('PUT /v1/me/team-account sends the lock as the body and resolves the lock the server holds', async () => {
    answer = () => json(200, { lock });
    expect(await teamApi.putAccountLock(lock)).toEqual(lock);
    expect(seen[0]).toMatchObject({ url: '/v1/me/team-account', method: 'PUT' });
    expect(JSON.parse(seen[0]!.body!)).toEqual(lock);
  });

  it('an answer that is not a lock is a failed call, never "no lock" (so a broken server cannot make a device replace the lock)', async () => {
    for (const bad of [{}, { lock: { ...lock, extra: 1 } }, { lock: { ...lock, salt: 'x' } }, 'text', null]) {
      answer = () => json(200, bad);
      await expect(teamApi.getAccountLock()).rejects.toMatchObject({ status: 502 });
    }
    answer = () => json(200, { lock: null });
    await expect(teamApi.putAccountLock(lock)).rejects.toMatchObject({ status: 502 });
  });

  it('a refused lock (422, 403, 429) comes back as the usual error', async () => {
    for (const [status, code] of [[422, 'validation_failed'], [403, 'forbidden'], [429, 'rate_limited']] as const) {
      answer = () => json(status, { error: { code, message: 'x', fields: [] } });
      await expect(teamApi.putAccountLock(lock)).rejects.toMatchObject({ status, code });
    }
  });

  it('POST /v1/me/password-check carries the password in the body only; 401 and 429 come back with their codes', async () => {
    answer = () => new Response(null, { status: 204 });
    await expect(teamApi.checkPassword('My Secret?&=/#1')).resolves.toBeUndefined();
    expect(seen[0]).toMatchObject({ url: '/v1/me/password-check', method: 'POST' });
    expect(JSON.parse(seen[0]!.body!)).toEqual({ password: 'My Secret?&=/#1' });
    expect(JSON.stringify(seen[0]!.headers)).not.toContain('Secret');
    answer = () => json(401, { error: { code: 'invalid_credentials', message: 'x', fields: [] } });
    await expect(teamApi.checkPassword('nope')).rejects.toMatchObject({ status: 401, code: 'invalid_credentials' });
    answer = () => json(429, { error: { code: 'rate_limited', message: 'x', fields: [] } });
    await expect(teamApi.checkPassword('nope')).rejects.toMatchObject({ status: 429 });
  });

  it('the whole sign-in step through the real client: the password is in no address, header or body, and only the password check ever carries it', async () => {
    const { ensureAccountLock, unlockWithPassword } = await import('./accountLock');
    const PASSWORD = 'Plain-Password-For-The-Wire-1';
    let held: unknown = null;
    answer = () => {
      const last = seen.at(-1)!;
      if (last.url === '/v1/me/team-account' && last.method === 'PUT') {
        held = JSON.parse(last.body!);
        return json(200, { lock: held });
      }
      if (last.url === '/v1/me/team-account') return json(200, { lock: held });
      return new Response(null, { status: 204 });
    };
    expect(await ensureAccountLock(PASSWORD)).toBe(true);
    // A device that is signed in and has no lock yet: the prompt checks the password with the server first.
    held = null;
    await openUserDb('api-test-2');
    expect(await unlockWithPassword(PASSWORD)).toBe('opened');
    await openUserDb('api-test-3');
    expect(await unlockWithPassword(PASSWORD)).toBe('opened');
    const wire = seen.filter((s) => s.url.startsWith('/v1/'));
    expect(wire.length).toBeGreaterThan(4);
    for (const s of wire) {
      expect(s.url).not.toContain(PASSWORD);
      expect(s.url).not.toContain('?');
      expect(JSON.stringify(s.headers)).not.toContain(PASSWORD);
      if (s.url !== '/v1/me/password-check') expect(s.body ?? '').not.toContain(PASSWORD);
    }
    const checks = wire.filter((s) => s.url === '/v1/me/password-check');
    expect(checks).toHaveLength(1);
    expect(JSON.parse(checks[0]!.body!)).toEqual({ password: PASSWORD });
    // The private half travels only as ciphertext: no PKCS#8 header in any body.
    for (const s of wire) expect(s.body ?? '').not.toMatch(/MIIE[vuw]|AQEFAASC/);
    await deleteUserDb('api-test-2');
    await deleteUserDb('api-test-3');
  });
});

describe('the round-7 calls (the team as a network)', () => {
  const SID = '00000000-0000-4000-8000-000000000007';

  it('POST /team-cases/:id/turn names only account ids, and resolves how many were told', async () => {
    answer = () => json(200, { notified: 2 });
    expect(await teamApi.turn(ID, [USER, 'x'.padStart(36, 'y')])).toBe(2);
    expect(seen[0]).toMatchObject({ url: `/v1/team-cases/${ID}/turn`, method: 'POST' });
    expect(JSON.parse(seen[0]!.body!)).toEqual({ userIds: [USER, 'x'.padStart(36, 'y')] });
    answer = () => json(200, {});
    expect(await teamApi.turn(ID, [USER])).toBe(0);
    await expect(teamApi.turn('../x', [USER])).rejects.toMatchObject({ status: 404 });
  });

  it('POST /team-cases/:id/suggestions with an account or an e-mail, resolving the suggestion id', async () => {
    answer = () => json(201, { id: SID });
    expect(await teamApi.suggest(ID, { userId: USER })).toBe(SID);
    expect(await teamApi.suggest(ID, { email: 'a@b.co' })).toBe(SID);
    expect(seen.map((s) => [s.url, s.method])).toEqual([[`/v1/team-cases/${ID}/suggestions`, 'POST'], [`/v1/team-cases/${ID}/suggestions`, 'POST']]);
    expect(JSON.parse(seen[0]!.body!)).toEqual({ userId: USER });
    expect(JSON.parse(seen[1]!.body!)).toEqual({ email: 'a@b.co' });
    answer = () => json(201, {});
    await expect(teamApi.suggest(ID, { userId: USER })).rejects.toMatchObject({ status: 502 });
  });

  it('keeps the error code of a refused suggestion (409 exists, 429 full)', async () => {
    answer = () => json(409, { error: { code: 'team_suggestion_exists', message: 'x' } });
    await expect(teamApi.suggest(ID, { userId: USER })).rejects.toMatchObject({ status: 409, code: 'team_suggestion_exists' });
    answer = () => json(429, { error: { code: 'team_suggestions_full', message: 'x' } });
    await expect(teamApi.suggest(ID, { userId: USER })).rejects.toMatchObject({ status: 429, code: 'team_suggestions_full' });
  });

  it('POST …/suggestions/:sid/decline and DELETE …/email-invites/:iid (a path never takes anything but a UUID)', async () => {
    answer = () => json(200, { ok: true });
    await teamApi.declineSuggestion(ID, SID);
    await teamApi.revokeEmailInvite(ID, SID);
    expect(seen.map((s) => [s.url, s.method])).toEqual([
      [`/v1/team-cases/${ID}/suggestions/${SID}/decline`, 'POST'],
      [`/v1/team-cases/${ID}/email-invites/${SID}`, 'DELETE'],
    ]);
    await expect(teamApi.declineSuggestion(ID, '../x')).rejects.toMatchObject({ status: 404 });
    await expect(teamApi.revokeEmailInvite(ID, 'abc')).rejects.toMatchObject({ status: 404 });
    expect(seen).toHaveLength(2);
  });

  it('POST …/email-invites carries the address, the role and the SEALED stages, and nothing else', async () => {
    answer = () => json(200, { sent: true });
    await teamApi.inviteByEmail(ID, { email: 'a@b.co', role: 'contributor', stageGrant: 'Q0NTMa'.padEnd(60, 'A'), suggestionId: SID });
    expect(seen[0]).toMatchObject({ url: `/v1/team-cases/${ID}/email-invites`, method: 'POST' });
    expect(Object.keys(JSON.parse(seen[0]!.body!)).sort()).toEqual(['email', 'role', 'stageGrant', 'suggestionId']);
  });

  it('an entry may carry its mentions and stage beside the ciphertext', async () => {
    answer = () => json(201, { seq: 1 });
    await teamApi.appendEntry(ID, { id: 'AAAAAAAAAAAA', kind: 'comment', data: 'x'.repeat(60), mentions: [USER], stageId: 'p:1' });
    expect(JSON.parse(seen[0]!.body!)).toMatchObject({ mentions: [USER], stageId: 'p:1' });
  });
});

describe('the first list of a session', () => {
  const listBody = { led: [], joined: [], hasTrash: false };

  it('names this device when its lock is stored but not yet read into memory (so the answer carries the box at once)', async () => {
    const lock = (await ensureDeviceLock())!;
    // a new start of the app: the lock is in storage, memory knows nothing yet
    setLockStoreForTests(null);
    resetDeviceWaitForTests();
    answer = () => json(200, listBody);
    await teamApi.list();
    expect(seen[0]!.headers[TEAM_DEVICE_HEADER]).toBe(lock.deviceId);
    // later lists carry it as before, and do not read storage again
    await teamApi.list();
    expect(seen[1]!.headers[TEAM_DEVICE_HEADER]).toBe(lock.deviceId);
  });

  it('goes out without the device when this device has no lock at all (it never makes one)', async () => {
    resetDeviceWaitForTests();
    answer = () => json(200, listBody);
    await teamApi.list();
    expect(seen[0]!.headers[TEAM_DEVICE_HEADER]).toBeUndefined();
  });

  it('never waits longer than the limit when storage hangs', async () => {
    setLockStoreForTests({ read: () => new Promise(() => undefined), keep: async (row) => row });
    resetDeviceWaitForTests();
    answer = () => json(200, listBody);
    const t0 = Date.now();
    await teamApi.list();
    const took = Date.now() - t0;
    expect(seen).toHaveLength(1);
    expect(took).toBeGreaterThanOrEqual(DEVICE_WAIT_MS - 100);
    expect(took).toBeLessThan(DEVICE_WAIT_MS + 1500);
  });

  it('a storage that throws does not stop the list', async () => {
    setLockStoreForTests({ read: async () => Promise.reject(new Error('broken')), keep: async (row) => row });
    resetDeviceWaitForTests();
    answer = () => json(200, listBody);
    await expect(teamApi.list()).resolves.toBeDefined();
    expect(seen).toHaveLength(1);
  });
});
