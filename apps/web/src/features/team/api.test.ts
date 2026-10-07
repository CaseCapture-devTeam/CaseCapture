// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_BOX_CHARS, TEAM_DEVICE_HEADER } from '@casecapture/shared';
import { setAccessToken } from '@/features/auth/api';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { webcrypto } from 'node:crypto';
import { ensureDeviceLock, setLockStoreForTests } from './device';
import { teamApi } from './api';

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
