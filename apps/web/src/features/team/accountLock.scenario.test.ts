// Real RSA-OAEP / PBKDF2 key pairs (Node's Web Crypto), IndexedDB keeping the non-extractable keys, and Node's own Blob.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_ACCOUNT_DEVICE_ID, TEAM_BOX_CHARS, TEAM_DEVICES_MAX, type TeamAccountLock } from '@casecapture/shared';
import { getCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { accountPrivateKey } from './accountLock';
import { acceptStashedInvite } from './invite/acceptCore';
import { stashInvite, teamKeyRow } from './keys';
import { syncNow } from './lead/engine';
import { World, makeLeadCase, type Person } from './teamHarness';

vi.setConfig({ testTimeout: 90000 });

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
const add = async (caseId: string, who: Person, role: 'viewer' | 'contributor' = 'contributor') => {
  const invite = await w.as(lead, () => lead.store.inviteDentist(caseId, { userId: who.userId, name: who.name, role, stageIds: [] }));
  await w.server.as(who.userId).acceptInvite(invite.inviteId);
  return invite;
};
const pass = (caseId: string) => w.as(lead, () => syncNow(caseId, lead.deps));
const listOf = (p: Person) => w.as(p, () => p.store.listShared());
const calls = (p: Person, method: string) => p.calls.filter((c) => c.method === method);
const keyRow = (p: Person, teamId: string) => w.as(p, () => db.kv.get(teamKeyRow(teamId)));
const accountBoxes = (teamId: string, who?: Person) =>
  w.server.boxesOf(teamId).filter((b) => b.deviceId === TEAM_ACCOUNT_DEVICE_ID && (!who || b.userId === who.userId));

describe('the case opens on a brand-new device with only the account and the password', () => {
  it('the colleague had an account lock when invited: a new device opens the case right after sign-in, with no other device online and no link', async () => {
    const { caseId, teamId } = await shared();
    // The colleague signed in once somewhere (that device is never heard from again).
    expect(await w.signIn(col)).toBe(true);
    expect(w.server.accountOf(col.userId)).not.toBeNull();
    await add(caseId, col);
    const people = await w.as(lead, () => lead.store.listMembers(caseId));
    expect(people[0]).toMatchObject({ userId: col.userId, keyReady: true });
    // The lead's box is for the account row alone (the colleague registered no device at all).
    const sent = calls(lead, 'putBoxes');
    expect((sent[0]!.args[1] as Array<{ deviceId: string }>).map((b) => b.deviceId)).toEqual([TEAM_ACCOUNT_DEVICE_ID]);
    expect(accountBoxes(teamId, col)).toHaveLength(1);

    // A brand-new device of the colleague: before the password the case waits ...
    const fresh = w.device(col);
    expect((await listOf(fresh))[0]).toMatchObject({ id: teamId, locked: true });
    // ... and right after the sign-in it is open, and it opens.
    expect(await w.signIn(fresh)).toBe(true);
    const list = await listOf(fresh);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: teamId, locked: false, role: 'contributor' });
    expect(list[0]!.title).not.toBe('');
    expect(await keyRow(fresh, teamId)).toBeDefined();
    const open = await w.as(fresh, () => fresh.store.open(teamId));
    expect(open.lead.name).toBe('Dr. Lead');
    // No link was opened, no other device of the colleague was asked, and the new device made no lock of its own.
    expect(calls(fresh, 'acceptInvite')).toHaveLength(0);
    expect(calls(fresh, 'putBoxes')).toHaveLength(0);
    expect(w.server.devicesOf(col.userId)).toEqual([]);
    expect(fresh.lock).toBeUndefined();
  });

  it('opening the case straight from its page (no list first) works the same', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    const fresh = w.device(col);
    await w.signIn(fresh);
    expect((await w.as(fresh, () => fresh.store.open(teamId))).id).toBe(teamId);
  });

  it("the colleague had NO account lock when invited: after their first sign-in the lead's next pass boxes for it, and every later device opens at once", async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col);
    const people = await w.as(lead, () => lead.store.listMembers(caseId));
    expect(people[0]).toMatchObject({ userId: col.userId, keyReady: false });
    expect(w.server.boxesOf(teamId)).toHaveLength(0);
    expect((await listOf(col))[0]).toMatchObject({ locked: true });

    // The colleague signs in (an account lock is made); the case is still waiting for a box.
    await w.signIn(col);
    expect((await listOf(col))[0]).toMatchObject({ locked: true });
    // The lead's next pass finds the account row among the devices that wait and boxes it.
    await pass(caseId);
    expect(accountBoxes(teamId, col)).toHaveLength(1);
    expect(calls(lead, 'putBoxes')).toHaveLength(1);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });

    // From now on a new device needs nothing but the password, and the lead is not asked again.
    const second = w.device(col);
    await w.signIn(second);
    expect((await listOf(second))[0]).toMatchObject({ id: teamId, locked: false });
    const third = w.device(col);
    await w.signIn(third);
    expect((await listOf(third))[0]).toMatchObject({ id: teamId, locked: false });
    expect(calls(lead, 'putBoxes')).toHaveLength(1);
  });

  it('a colleague who joined by LINK: their device boxes for their own account, and a second device then opens with only the password', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await w.signIn(col);
    const invite = await w.as(lead, () => lead.store.invite(caseId, { role: 'contributor', stageIds: [] }));
    stashInvite(invite.inviteId, invite.url.split('#k=')[1]!);
    await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
    expect(accountBoxes(teamId, col)).toHaveLength(0);
    // Opening the case on this device (it holds the key from the link) hands the key to the account.
    await w.as(col, () => col.store.open(teamId));
    expect(accountBoxes(teamId, col)).toHaveLength(1);

    const second = w.device(col);
    expect((await listOf(second))[0]).toMatchObject({ id: teamId, locked: true });
    await w.signIn(second);
    expect((await listOf(second))[0]).toMatchObject({ id: teamId, locked: false });
    // Neither the lead nor the first device did anything for the second device.
    expect(calls(second, 'acceptInvite')).toHaveLength(0);
    expect(calls(lead, 'putBoxes')).toHaveLength(0);
  });

  it("the lead's own second device opens a case the lead shared, with only the password", async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(lead);
    // The lead's pass (their first device holds the key) boxes the key for the account.
    await pass(caseId);
    expect(accountBoxes(teamId, lead)).toHaveLength(1);
    const lead2 = w.device(lead);
    await w.signIn(lead2);
    expect((await listOf(lead2))[0]).toMatchObject({ id: teamId, locked: false, role: 'lead' });
  });

  it('a colleague with a device lock AND an account lock gets a box for each, the account row first', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await w.signIn(col);
    await add(caseId, col);
    const boxes = calls(lead, 'putBoxes')[0]!.args[1] as Array<{ deviceId: string; box: string }>;
    expect(boxes.map((b) => b.deviceId)).toEqual([TEAM_ACCOUNT_DEVICE_ID, col.lock!.deviceId]);
    for (const b of boxes) expect(b.box).toMatch(/^[A-Za-z0-9_-]{342}$/);
    expect(w.server.boxesOf(teamId)).toHaveLength(2);
    expect(calls(lead, 'dentistDevices')).toHaveLength(1);
  });

  it('a case that has no account box yet stays "almost ready" and nothing is stored', async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col);
    const fresh = w.device(col);
    await w.signIn(fresh);
    expect((await listOf(fresh))[0]).toMatchObject({ id: teamId, locked: true });
    expect(await keyRow(fresh, teamId)).toBeUndefined();
    await expect(w.as(fresh, () => fresh.store.open(teamId))).rejects.toMatchObject({ name: 'TeamLocked' });
  });

  it('an account box that does not open is ignored: the case stays "almost ready"', async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col);
    await w.signIn(col);
    await w.server
      .as(lead.userId)
      .putBoxes(teamId, [{ userId: col.userId, deviceId: TEAM_ACCOUNT_DEVICE_ID, box: 'Z'.repeat(TEAM_BOX_CHARS) }]);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: true });
    expect(await keyRow(col, teamId)).toBeUndefined();
  });
});

describe('a password that was reset', () => {
  it('makes a new lock; the case is "almost ready" on the new device until a key holder\'s pass, then it opens', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    const oldLock = w.server.accountOf(col.userId)!;
    const second = w.device(col);
    await w.signIn(second);
    expect((await listOf(second))[0]).toMatchObject({ locked: false });

    // The colleague resets their password by e-mail and signs in on yet another device with the new one.
    w.server.setPassword(col.userId, 'The-New-Password-7');
    const third = w.device(col);
    expect(await w.signIn(third, 'The-New-Password-7')).toBe(true);
    const newLock = w.server.accountOf(col.userId)!;
    expect(newLock.publicKey).not.toBe(oldLock.publicKey);
    // The old account boxes are gone; the new device waits.
    expect(accountBoxes(teamId, col)).toHaveLength(0);
    expect((await listOf(third))[0]).toMatchObject({ id: teamId, locked: true });
    // The device that still holds the case (or the lead) boxes it for the new lock by itself.
    await pass(caseId);
    expect(accountBoxes(teamId, col)).toHaveLength(1);
    expect((await listOf(third))[0]).toMatchObject({ id: teamId, locked: false });
  });

  it('a device that holds the case boxes it for the new lock without the lead (a member only fills their own)', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(col);
    await w.signIn(col);
    await add(caseId, col);
    await listOf(col);
    w.server.setPassword(col.userId, 'The-New-Password-7');
    const third = w.device(col);
    await w.signIn(third, 'The-New-Password-7');
    expect(accountBoxes(teamId, col)).toHaveLength(0);
    // The colleague's first device looks at the case again (its key is kept, its lock is registered).
    await w.as(col, () => col.store.open(teamId));
    expect(accountBoxes(teamId, col)).toHaveLength(1);
    expect(calls(lead, 'putBoxes')).toHaveLength(1);
    expect((await listOf(third))[0]).toMatchObject({ locked: false });
  });

  it('the same password typed again on the old device changes nothing', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    const before = w.server.accountOf(col.userId)!;
    await w.signIn(col);
    expect(w.server.accountOf(col.userId)).toEqual(before);
    expect(accountBoxes(teamId, col)).toHaveLength(1);
  });
});

describe('removal', () => {
  it('removing the colleague leaves no account box on the server and wipes the key on their device', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    expect((await listOf(col))[0]).toMatchObject({ locked: false });
    expect(accountBoxes(teamId, col)).toHaveLength(1);
    await w.as(lead, () => lead.store.revoke(caseId, col.userId));
    expect(w.server.boxesOf(teamId).some((b) => b.userId === col.userId)).toBe(false);
    expect(await listOf(col)).toEqual([]);
    expect(await keyRow(col, teamId)).toBeUndefined();
    // Brought back by name: the account lock is still there, so the case opens at once with a new box.
    w.server.advance(1);
    await add(caseId, col);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });
  });

  it('leaving, and the lead stopping the case, take the account boxes too', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    await listOf(col);
    await w.as(col, () => col.store.leave(teamId));
    expect(accountBoxes(teamId)).toHaveLength(0);
    w.server.advance(1);
    await add(caseId, col);
    expect(accountBoxes(teamId)).toHaveLength(1);
    await w.as(lead, () => lead.store.stop(caseId));
    expect(w.server.boxesOf(teamId)).toEqual([]);
  });
});

describe('the contract of the server (the stand-in is a faithful copy)', () => {
  const lock = (publicKey: string): TeamAccountLock => ({
    publicKey,
    wrappedKey: 'B'.repeat(1662),
    salt: 'C'.repeat(22),
    iterations: 600_000,
  });
  const key = (c: string) => c.repeat(392);

  it('the reserved id cannot be used on the device routes (422), a made-up lock body is refused, and nothing was stored', async () => {
    const api = w.server.as(col.userId);
    await expect(api.putDevice({ deviceId: TEAM_ACCOUNT_DEVICE_ID, publicKey: key('A') })).rejects.toMatchObject({ status: 422 });
    await expect(api.deleteDevice(TEAM_ACCOUNT_DEVICE_ID)).rejects.toMatchObject({ status: 422 });
    await expect(api.putAccountLock({ ...lock(key('A')), iterations: 10 })).rejects.toMatchObject({ status: 422 });
    expect(await api.getAccountLock()).toBeNull();
    expect(await api.dentistDevices(col.userId)).toEqual([]);
  });

  it("the account row is listed FIRST among a dentist's devices, is never evicted by the 8-device cap, and the list holds 8 entries at most", async () => {
    const mine = w.server.as(col.userId);
    await mine.putAccountLock(lock(key('A')));
    for (let i = 0; i < TEAM_DEVICES_MAX + 2; i++) {
      w.server.advance(10);
      await mine.putDevice({ deviceId: `DEVICE${String(i).padStart(6, '0')}`, publicKey: key(String.fromCharCode(66 + i)) });
    }
    const listed = await w.server.as(lead.userId).dentistDevices(col.userId);
    expect(listed).toHaveLength(TEAM_DEVICES_MAX);
    expect(listed[0]).toEqual({ deviceId: TEAM_ACCOUNT_DEVICE_ID, publicKey: key('A') });
    // The two stalest devices went; the account row did not.
    expect(w.server.devicesOf(col.userId)).toHaveLength(TEAM_DEVICES_MAX);
    expect(w.server.devicesOf(col.userId).some((d) => d.deviceId === 'DEVICE000000')).toBe(false);
    expect((await mine.getAccountLock())!.publicKey).toBe(key('A'));
  });

  it('the same public half sent again (locked under a new password) keeps the boxes; a different one drops them', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    const api = w.server.as(col.userId);
    const mine = w.server.accountOf(col.userId)!;
    await api.putAccountLock({ ...mine, wrappedKey: 'D'.repeat(1662), salt: 'E'.repeat(22) });
    expect(accountBoxes(teamId, col)).toHaveLength(1);
    expect(w.server.accountOf(col.userId)!.wrappedKey).toBe('D'.repeat(1662));
    await api.putAccountLock(lock(key('Q')));
    expect(accountBoxes(teamId, col)).toHaveLength(0);
    expect((await api.dentistDevices(col.userId)).length).toBe(0);
    expect(await w.server.as(lead.userId).dentistDevices(col.userId)).toEqual([{ deviceId: TEAM_ACCOUNT_DEVICE_ID, publicKey: key('Q') }]);
  });

  it('every case DTO carries accountBox with or without the device header; needsBoxes lists the reserved row under the usual rules', async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col);
    await w.signIn(col);
    // No box for the account yet: it is listed to the lead (who may fill anyone's) and to the colleague's own key holder, never to another member.
    const asLead = await w.server.as(lead.userId, () => lead.lock!.deviceId).open(teamId, 0);
    expect(asLead.needsBoxes).toContainEqual({
      userId: col.userId,
      deviceId: TEAM_ACCOUNT_DEVICE_ID,
      publicKey: w.server.accountOf(col.userId)!.publicKey,
    });
    const third = w.person('Dr. Third');
    await w.signIn(third);
    await add(caseId, third);
    await pass(caseId);
    const asThird = await w.server.as(third.userId, () => 'AAAAAAAAAAAA').open(teamId, 0);
    expect((asThird.needsBoxes ?? []).every((n) => n.userId === third.userId)).toBe(true);
    // After the lead's pass the colleague's DTOs carry the box in the list and in the open answer, header or not.
    expect(accountBoxes(teamId, col)).toHaveLength(1);
    const box = accountBoxes(teamId, col)[0]!.box;
    const withNone = await w.server.as(col.userId, () => null).list();
    expect(withNone.joined[0]!.accountBox).toBe(box);
    expect(withNone.joined[0]!.box).toBeUndefined();
    expect((await w.server.as(col.userId, () => null).open(teamId, 0)).case.accountBox).toBe(box);
    expect((await w.server.as(col.userId, () => 'AAAAAAAAAAAA').open(teamId, 0)).case.accountBox).toBe(box);
    // Nobody else sees it.
    expect((await w.server.as(third.userId, () => null).open(teamId, 0)).case.accountBox).not.toBe(box);
    expect((await w.server.as(lead.userId, () => null).list()).led[0]!.accountBox).toBeUndefined();
  });

  it("a new account lock or a different key moves everyone's pulse fingerprint; the same lock sent again does not", async () => {
    const { caseId } = await shared();
    await add(caseId, col);
    const lf = w.server.fingerprint(lead.userId);
    const cf = w.server.fingerprint(col.userId);
    await w.signIn(col);
    expect(w.server.fingerprint(lead.userId)).not.toBe(lf);
    expect(w.server.fingerprint(col.userId)).not.toBe(cf);
    const lf2 = w.server.fingerprint(lead.userId);
    await w.server.as(col.userId).putAccountLock({ ...w.server.accountOf(col.userId)!, salt: 'E'.repeat(22) });
    expect(w.server.fingerprint(lead.userId)).toBe(lf2);
    // A device that is new to the server moves it too.
    await w.enroll(col);
    expect(w.server.fingerprint(lead.userId)).not.toBe(lf2);
  });

  it('the password check: 204 for the password, 401 for another, 429 after 5 tries in 10 minutes, and it is only about the caller', async () => {
    const api = w.server.as(col.userId);
    await expect(api.checkPassword(col.password)).resolves.toBeUndefined();
    await expect(api.checkPassword('not-it')).rejects.toMatchObject({ status: 401, code: 'invalid_credentials' });
    await expect(api.checkPassword(lead.password)).rejects.toMatchObject({ status: 401 });
    await expect(api.checkPassword('')).rejects.toMatchObject({ status: 422 });
    await expect(api.checkPassword(col.password)).resolves.toBeUndefined();
    await expect(api.checkPassword(col.password)).rejects.toMatchObject({ status: 429 });
    // The lead's own tries are counted apart.
    await expect(w.server.as(lead.userId).checkPassword(lead.password)).resolves.toBeUndefined();
    w.server.advance(10 * 60_000 + 1);
    await expect(api.checkPassword(col.password)).resolves.toBeUndefined();
  });

  it('the password check refuses an empty or over-long password (422, and it still counts as a try); the lock may be put 10 times an hour, refused bodies included', async () => {
    const api = w.server.as(col.userId);
    await expect(api.checkPassword('x'.repeat(201))).rejects.toMatchObject({ status: 422 });
    await expect(api.checkPassword('x'.repeat(200))).rejects.toMatchObject({ status: 401 });
    const mine = w.server.as(lead.userId);
    for (let i = 0; i < 10; i++)
      await mine.putAccountLock(i % 2 ? lock(key('A')) : { ...lock(key('A')), iterations: 5 }).catch(() => undefined);
    await expect(mine.putAccountLock(lock(key('A')))).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
    w.server.advance(60 * 60_000 + 1);
    await expect(mine.putAccountLock(lock(key('A')))).resolves.toMatchObject({ publicKey: key('A') });
  });

  it('the reserved id sent as the device header is ignored, as if there were no header', async () => {
    const { caseId, teamId } = await shared();
    await w.signIn(col);
    await add(caseId, col);
    const reserved = w.server.as(col.userId, () => TEAM_ACCOUNT_DEVICE_ID);
    const opened = await reserved.open(teamId, 0);
    expect(opened.case.box).toBeUndefined();
    expect(opened.needsBoxes).toBeUndefined();
    expect(opened.case.accountBox).toBeDefined();
    expect((await reserved.list()).joined[0]!.accountBox).toBeDefined();
  });

  it('a person who is not an account is refused', async () => {
    const stranger = w.server.as('nobody');
    await expect(stranger.getAccountLock()).rejects.toMatchObject({ status: 401 });
    await expect(stranger.checkPassword('x')).rejects.toMatchObject({ status: 401 });
  });
});

describe('the account lock on this device', () => {
  it('a second sign-in changes nothing and keeps the same non-extractable key', async () => {
    await w.signIn(col);
    const first = await w.as(col, () => accountPrivateKey());
    expect(first).not.toBeNull();
    const puts = calls(col, 'putAccountLock').length;
    await w.signIn(col);
    expect(calls(col, 'putAccountLock')).toHaveLength(puts);
    const again = await w.as(col, () => accountPrivateKey());
    expect(again!.extractable).toBe(false);
  });
});
