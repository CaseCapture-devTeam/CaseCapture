// The device locks use Node's own Web Crypto (real RSA-OAEP key pairs) and IndexedDB keeps the non-extractable key; pictures are Blobs: Node's, not jsdom's.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_BOX_CHARS, TEAM_BOXES_PER_CALL_MAX, TEAM_ERROR, TEAM_MEMBERS_MAX } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { getCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { fillBoxes } from './boxes';
import { useTeamNudge } from './cache';
import { currentDeviceId } from './device';
import { teamKeyRow } from './keys';
import { syncNow } from './lead/engine';
import { NEEDS_CHECK_MS } from './serverStore';
import { TeamInviteError } from './store';
import { World, carriedAnywhere, keySpellings, makeLeadCase, type Person } from './teamHarness';

vi.setConfig({ testTimeout: 60000 });

let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
});
afterEach(async () => {
  await w.cleanup();
});

/** The lead shares a case from an enrolled device. */
async function shared(): Promise<{ caseId: string; teamId: string; key: string }> {
  const { c, teamId } = await w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const s = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    return { c, teamId: s.teamCaseId };
  });
  await w.enroll(lead);
  const key = (await w.as(lead, () => getCase(c.id)))!.team!.key;
  return { caseId: c.id, teamId, key };
}
const add = async (caseId: string, who: Person, over: { role?: 'viewer' | 'contributor'; stageIds?: string[] } = {}) => {
  const invite = await w.as(lead, () => lead.store.inviteDentist(caseId, { userId: who.userId, name: who.name, role: over.role ?? 'contributor', stageIds: over.stageIds ?? [] }));
  await w.server.as(who.userId).acceptInvite(invite.inviteId);
  return invite;
};
const pass = (caseId: string) => w.as(lead, () => syncNow(caseId, lead.deps));
const listOf = (p: Person) => w.as(p, () => p.store.listShared());
const calls = (p: Person, method: string) => p.calls.filter((c) => c.method === method);
const keyRow = (p: Person, teamId: string) => w.as(p, () => db.kv.get(teamKeyRow(teamId)));

describe('inviting a dentist by name, no link', () => {
  it('a named invitation notifies the colleague; after they accept, the case is unlocked in Shared with me', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    const invite = await add(caseId, col, { stageIds: ['p:1'] });
    expect(invite.inviteId).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(w.server.notices.some((n) => n.type === 'shared_invited' && n.to === col.userId && n.teamCaseId === teamId)).toBe(true);
    // The lead stored one box for the colleague's one device when making the invitation.
    expect(calls(lead, 'createInvite')).toHaveLength(1);
    expect(calls(lead, 'dentistDevices')).toHaveLength(1);
    expect(calls(lead, 'putBoxes')).toHaveLength(1);
    expect(w.server.boxesOf(teamId)).toHaveLength(1);

    const list = await listOf(col);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: teamId, locked: false, role: 'contributor' });
    expect(list[0]!.title).not.toBe('');
    // The colleague accepted in the app (the lead never added them directly).
    expect(calls(lead, 'addMember')).toHaveLength(0);
    expect(await keyRow(col, teamId)).toBeDefined();
    // And the case opens, with the stages the lead gave.
    const open = await w.as(col, () => col.store.open(teamId));
    expect(open.lead.name).toBe('Dr. Lead');
    const people = await w.as(lead, () => lead.store.listMembers(caseId));
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ userId: col.userId, stageIds: ['p:1'], keyReady: true });
  });

  it('opens the case by itself when it is opened directly (no list first)', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    const open = await w.as(col, () => col.store.open(teamId));
    expect(open.id).toBe(teamId);
    expect(await keyRow(col, teamId)).toBeDefined();
  });

  it('a colleague with no registered device is a member at once, sees "almost ready", and is unlocked by the lead\'s next pass', async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col, { role: 'viewer' });
    expect(w.server.boxesOf(teamId)).toHaveLength(0);
    expect(calls(lead, 'putBoxes')).toHaveLength(0);

    // They are on the list, locked: the card says "almost ready".
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: true, role: 'viewer' });
    const people = await w.as(lead, () => lead.store.listMembers(caseId));
    expect(people[0]).toMatchObject({ userId: col.userId, keyReady: false });
    // Opening it says locked, not "gone".
    await expect(w.as(col, () => col.store.open(teamId))).rejects.toMatchObject({ name: 'TeamLocked' });

    // Their device comes online and registers; the lead's next pass locks the key for it.
    await w.enroll(col);
    expect((await listOf(col))[0]!.locked).toBe(true);
    await pass(caseId);
    expect(w.server.boxesOf(teamId)).toHaveLength(1);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });
    expect(await w.as(lead, () => lead.store.listMembers(caseId))).toMatchObject([{ keyReady: true }]);
  });

  it('a box that does not open is ignored: the case stays "almost ready" and nothing is saved', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    // A box for the colleague's device that was not made for its lock (a bug, a bad server).
    await w.server.as(lead.userId).putBoxes(teamId, [{ userId: col.userId, deviceId: col.lock!.deviceId, box: 'Z'.repeat(TEAM_BOX_CHARS) }]);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: true });
    expect(await keyRow(col, teamId)).toBeUndefined();
    await expect(w.as(col, () => col.store.open(teamId))).rejects.toMatchObject({ name: 'TeamLocked' });
  });

  it('tells the screens when a case has just opened by itself, and only then', async () => {
    const { caseId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    const n0 = useTeamNudge.getState().n;
    await listOf(col);
    expect(useTeamNudge.getState().n).toBeGreaterThan(n0);
    const n1 = useTeamNudge.getState().n;
    await listOf(col);
    expect(useTeamNudge.getState().n).toBe(n1);
  });

  it('the colleague\'s SECOND device is unlocked by the lead\'s pass', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    const col2 = w.device(col);
    await w.enroll(col2);
    expect((await listOf(col2))[0]).toMatchObject({ id: teamId, locked: true });
    await pass(caseId);
    expect((await listOf(col2))[0]).toMatchObject({ id: teamId, locked: false });
    expect(w.server.boxesOf(teamId).map((b) => b.deviceId).sort()).toEqual([col.lock!.deviceId, col2.lock!.deviceId].sort());
  });

  it('the colleague\'s SECOND device is unlocked by their FIRST device alone (the lead is not asked)', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    expect((await listOf(col))[0]!.locked).toBe(false);
    const col2 = w.device(col);
    await w.enroll(col2);
    expect((await listOf(col2))[0]!.locked).toBe(true);
    const leadPuts = calls(lead, 'putBoxes').length;
    // The first device looks again (the list is nudged by the pulse; a fresh summary is only looked at after a short while).
    w.server.advance(NEEDS_CHECK_MS + 1);
    await listOf(col);
    expect(calls(col, 'putBoxes')).toHaveLength(1);
    expect(calls(lead, 'putBoxes')).toHaveLength(leadPuts);
    expect((await listOf(col2))[0]).toMatchObject({ id: teamId, locked: false });
    void caseId;
  });

  it('a member\'s device never stores a box for another member: the server refuses and holds nothing new', async () => {
    const { caseId, teamId } = await shared();
    const third = w.person('Dr. Third', 'ortho');
    await w.enroll(col);
    await w.enroll(third);
    await add(caseId, col);
    await add(caseId, third);
    const before = w.server.boxesOf(teamId);
    expect(before).toHaveLength(2);
    // A forged call: the colleague tries to lock a key for the third dentist's device.
    const thirdDevice = w.server.devicesOf(third.userId)[0]!;
    const forged = { userId: third.userId, deviceId: thirdDevice.deviceId, box: 'A'.repeat(TEAM_BOX_CHARS) };
    await expect(w.server.as(col.userId).putBoxes(teamId, [forged])).rejects.toMatchObject({ status: 403, code: TEAM_ERROR.boxForbidden });
    // Even one good box next to a forbidden one stores nothing.
    const mine = { userId: col.userId, deviceId: w.server.devicesOf(col.userId)[0]!.deviceId, box: 'B'.repeat(TEAM_BOX_CHARS) };
    await expect(w.server.as(col.userId).putBoxes(teamId, [mine, forged])).rejects.toMatchObject({ code: TEAM_ERROR.boxForbidden });
    expect(w.server.boxesOf(teamId)).toEqual(before);
    // Someone who is not on the case is not even told it exists.
    const stranger = w.person('Dr. Stranger');
    await expect(w.server.as(stranger.userId).putBoxes(teamId, [forged])).rejects.toMatchObject({ status: 404 });
    // And the colleague's honest device never lists the third dentist's device as waiting.
    const open = await w.server.as(col.userId, () => col.lock!.deviceId).open(teamId, 0);
    expect(open.needsBoxes ?? []).toEqual([]);
    // The lead may store for any member.
    await expect(w.server.as(lead.userId).putBoxes(teamId, [{ ...forged, box: 'C'.repeat(TEAM_BOX_CHARS) }])).resolves.toBe(1);
  });

  it('removing a colleague wipes the key from their device as today, and the server holds no box for them', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    expect((await listOf(col))[0]!.locked).toBe(false);
    expect(w.server.boxesOf(teamId).some((b) => b.userId === col.userId)).toBe(true);
    await w.as(lead, () => lead.store.revoke(caseId, col.userId));
    expect(w.server.boxesOf(teamId).some((b) => b.userId === col.userId)).toBe(false);
    expect(await listOf(col)).toEqual([]);
    expect(await keyRow(col, teamId)).toBeUndefined();
    // Brought back by name: their device is still registered, so the case opens again at once, with a new box.
    await add(caseId, col);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });
    expect(w.server.boxesOf(teamId).some((b) => b.userId === col.userId)).toBe(true);
  });

  it('leaving a case also takes the colleague\'s boxes off the server', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    await listOf(col);
    await w.as(col, () => col.store.leave(teamId));
    expect(w.server.boxesOf(teamId).some((b) => b.userId === col.userId)).toBe(false);
    expect(await keyRow(col, teamId)).toBeUndefined();
  });

  it('stopping the case takes every box off the server', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    await w.as(lead, () => lead.store.stop(caseId));
    expect(w.server.boxesOf(teamId)).toEqual([]);
  });

  it('a new key for a known device drops the boxes that were locked for the old one', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    const dev = w.server.devicesOf(col.userId)[0]!;
    const other = w.server.devicesOf(lead.userId)[0]!;
    await w.server.as(col.userId).putDevice({ deviceId: dev.deviceId, publicKey: other.publicKey });
    expect(w.server.boxesOf(teamId).some((b) => b.userId === col.userId)).toBe(false);
  });

  it('the engine does not loop: three passes with nothing new make no further requests for boxes', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    const col2 = w.device(col);
    await w.enroll(col2);
    const beforeBoxes = calls(lead, 'putBoxes').length;
    await pass(caseId);
    expect(calls(lead, 'putBoxes')).toHaveLength(beforeBoxes + 1);
    const before = lead.calls.length;
    await pass(caseId);
    await pass(caseId);
    await pass(caseId);
    expect(calls(lead, 'putBoxes')).toHaveLength(beforeBoxes + 1);
    // A quiet pass is still one request ("open"), nothing else.
    expect(lead.calls.slice(before).map((c) => c.method)).toEqual(['open', 'open', 'open']);
    expect(w.server.boxesOf(teamId)).toHaveLength(2);
  });

  it('a failed store of boxes is one attempt per pass, never a tight loop', async () => {
    const { caseId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    const col2 = w.device(col);
    await w.enroll(col2);
    let tries = 0;
    const flaky = { ...lead.deps, api: { ...lead.deps.api, putBoxes: async () => (tries++, Promise.reject(new ApiError(0, 'offline'))) } };
    for (let i = 0; i < 3; i++) await w.as(lead, () => syncNow(caseId, flaky));
    expect(tries).toBe(3);
  });

  it('the lead\'s own other device is unlocked too, by the lead\'s first device', async () => {
    const { caseId, teamId } = await shared();
    const lead2 = w.device(lead);
    await w.enroll(lead2);
    await pass(caseId);
    expect((await listOf(lead2))[0]).toMatchObject({ id: teamId, locked: false, role: 'lead' });
  });
});

describe('adding a dentist by name: the words of the failures', () => {
  it('says already on the case, not a dentist, full, offline, or something else', async () => {
    const { caseId } = await shared();
    await w.enroll(col);
    await add(caseId, col);
    await expect(add(caseId, col)).rejects.toMatchObject({ name: 'TeamInviteError', why: 'exists' });
    const ghost = { userId: '1a2b3c4d-0000-4000-8000-999999999999', name: 'Dr. Nobody', role: 'viewer' as const, stageIds: [] };
    await expect(w.as(lead, () => lead.store.inviteDentist(caseId, ghost))).rejects.toMatchObject({ why: 'not_dentist' });
    // The lead cannot add themself.
    await expect(w.as(lead, () => lead.store.inviteDentist(caseId, { ...ghost, userId: lead.userId }))).rejects.toMatchObject({ why: 'not_dentist' });
    w.server.offline.add(lead.userId);
    const other = w.person('Dr. Other');
    await expect(add(caseId, other)).rejects.toMatchObject({ why: 'offline' });
    w.server.offline.delete(lead.userId);
    await expect(add(caseId, other)).resolves.toMatchObject({ inviteId: expect.any(String) });
  });

  it('says the case is full at the member cap', async () => {
    const { caseId, teamId } = await shared();
    const api = w.server.as(lead.userId);
    for (let i = 0; i < TEAM_MEMBERS_MAX; i++) {
      const id = `1a2b3c4d-0000-4000-8000-${String(900_000 + i).padStart(12, '0')}`;
      w.server.addUser(id, `Dr. Filler ${i}`);
      await api.addMember(teamId, { userId: id, role: 'viewer', boxes: [] });
    }
    await expect(add(caseId, col)).rejects.toBeInstanceOf(TeamInviteError);
    await expect(add(caseId, col)).rejects.toMatchObject({ why: 'full' });
  });

  it('a case that is not shared is not found, not a made-up failure', async () => {
    await expect(w.as(lead, () => lead.store.inviteDentist('nope', { userId: col.userId, name: 'x', role: 'viewer', stageIds: [] }))).rejects.toMatchObject({ name: 'TeamNotFound' });
  });
});

describe('boxes of a viewer who is not the lead', () => {
  it('only their own devices get a box: a device of somebody else in the list is skipped', async () => {
    const put = vi.fn(async (_id: string, boxes: unknown[]) => boxes.length);
    const lock = await w.enroll(col);
    const { keyB64 } = await (await import('@/features/share/crypto')).generateKey();
    const needs = [
      { userId: col.userId, deviceId: 'AAAAAAAAAAAA', publicKey: lock.publicKey },
      { userId: lead.userId, deviceId: 'BBBBBBBBBBBB', publicKey: lock.publicKey },
    ];
    await w.as(col, async () => {
      expect(await fillBoxes({ putBoxes: put }, 'AbCd_fGh-JkLmNoP', keyB64, needs, { userId: col.userId, isLead: false })).toBe(1);
    });
    const sent = put.mock.calls[0]![1] as Array<{ userId: string; deviceId: string; box: string }>;
    expect(sent.map((b) => b.userId)).toEqual([col.userId]);
    expect(sent[0]!.box).toMatch(/^[A-Za-z0-9_-]{342}$/);
    // The lead may fill for everybody, but never for the device that is asking, never twice for one device, and never more than one call holds.
    put.mockClear();
    await w.as(col, async () => {
      const own = currentDeviceId()!;
      const many = Array.from({ length: TEAM_BOXES_PER_CALL_MAX + 10 }, (_, i) => ({ userId: lead.userId, deviceId: `D${String(i).padStart(11, '0')}`, publicKey: lock.publicKey }));
      await fillBoxes({ putBoxes: put }, 'AbCd_fGh-JkLmNoP', keyB64, [{ userId: lead.userId, deviceId: own, publicKey: lock.publicKey }, many[0]!, ...many], { userId: lead.userId, isLead: true });
    });
    const big = put.mock.calls[0]![1] as Array<{ deviceId: string }>;
    expect(big).toHaveLength(TEAM_BOXES_PER_CALL_MAX);
    expect(new Set(big.map((b) => b.deviceId)).size).toBe(TEAM_BOXES_PER_CALL_MAX);
    expect(big.some((b) => b.deviceId === col.lock!.deviceId)).toBe(false);
  });

  it('a lock that is not valid is left out and nothing throws; a refused store is not retried', async () => {
    const put = vi.fn(async () => {
      throw new ApiError(500, 'boom');
    });
    const lock = await w.enroll(col);
    const { keyB64 } = await (await import('@/features/share/crypto')).generateKey();
    await w.as(col, async () => {
      expect(await fillBoxes({ putBoxes: put }, 'AbCd_fGh-JkLmNoP', keyB64, [{ userId: col.userId, deviceId: 'AAAAAAAAAAAA', publicKey: 'x'.repeat(392) }], { userId: col.userId, isLead: false })).toBe(0);
      expect(put).not.toHaveBeenCalled();
      expect(await fillBoxes({ putBoxes: put }, 'AbCd_fGh-JkLmNoP', keyB64, [{ userId: col.userId, deviceId: 'AAAAAAAAAAAA', publicKey: lock.publicKey }], { userId: col.userId, isLead: false })).toBe(0);
      expect(put).toHaveBeenCalledTimes(1);
      expect(await fillBoxes({ putBoxes: put }, 'AbCd_fGh-JkLmNoP', keyB64, undefined, { userId: col.userId, isLead: false })).toBe(0);
      expect(await fillBoxes({ putBoxes: put }, 'AbCd_fGh-JkLmNoP', keyB64, [], { userId: col.userId, isLead: false })).toBe(0);
    });
  });
});

describe('privacy of the whole in-app flow', () => {
  it('no request of the lead or the colleague carries the case key (in any spelling) or anything of a private key; every box is 342 base64url characters', async () => {
    const { caseId, teamId, key } = await shared();
    await w.enroll(col);
    const col2 = w.device(col);
    await w.enroll(col2);
    const sleeper = w.person('Dr. Sleeper');
    await add(caseId, col, { stageIds: ['p:1'] });
    await add(caseId, sleeper);
    await listOf(col);
    await w.as(col, () => col.store.open(teamId));
    await pass(caseId);
    w.server.advance(NEEDS_CHECK_MS + 1);
    await listOf(col);
    await listOf(col2);
    await w.as(col2, () => col2.store.open(teamId));
    await w.enroll(sleeper);
    await pass(caseId);
    await listOf(sleeper);

    const all = [...lead.calls, ...col.calls, ...col2.calls, ...sleeper.calls];
    expect(all.length).toBeGreaterThan(10);
    for (const spelling of keySpellings(key)) expect(carriedAnywhere(all, spelling), spelling.slice(0, 8)).toBe(false);
    // Nothing that looks like a private key (a PKCS#8 wrapper starts "MIIEv"; a public key, which is allowed, starts "MIIBIj").
    expect(carriedAnywhere(all, 'MIIEv')).toBe(false);
    expect(all.some((c) => /"d":|privateKey|BEGIN PRIVATE/.test(c.text))).toBe(false);
    expect(carriedAnywhere(all, 'MIIBIj')).toBe(true);
    // The boxes that left the devices are exactly 342 base64url characters, and what the server holds is the same.
    const sent = all.filter((c) => c.method === 'addMember' || c.method === 'putBoxes').flatMap((c) => {
      const body = c.args[1] as { boxes?: Array<{ box: string }> } | Array<{ box: string }>;
      return Array.isArray(body) ? body : (body.boxes ?? []);
    });
    expect(sent.length).toBeGreaterThanOrEqual(3);
    for (const b of sent) expect(b.box).toMatch(/^[A-Za-z0-9_-]{342}$/);
    for (const b of w.server.boxesOf(teamId)) {
      expect(b.box).toHaveLength(TEAM_BOX_CHARS);
      expect(keySpellings(key)).not.toContain(b.box);
    }
    // No box is in any address: the calls name only ids.
    expect(all.every((c) => !c.text.split('\n')[0]!.includes('http'))).toBe(true);
    // Every request of a device with a lock names it in the header, and only the id travels.
    const named = col.calls.filter((c) => c.text.includes('X-Team-Device: '));
    expect(named.length).toBeGreaterThan(3);
    expect(carriedAnywhere(col.calls, `X-Team-Device: ${col.lock!.deviceId}`)).toBe(true);
  });
});
