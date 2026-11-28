// The first open of a case a dentist was invited to: the lock is registered at app start, a late lock wakes the lead, and the case opens by itself.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase } from '@/features/cases/repo';
import { loadDeviceLock } from './device';
import { syncNow } from './lead/engine';
import { registerThisDevice } from './lifecycle';
import { World, makeLeadCase, type Person } from './teamHarness';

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

async function shared(): Promise<{ caseId: string; teamId: string }> {
  const { c, teamId } = await w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const s = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    return { c, teamId: s.teamCaseId };
  });
  await w.enroll(lead);
  void (await w.as(lead, () => getCase(c.id)));
  return { caseId: c.id, teamId };
}
const add = async (caseId: string, who: Person) => {
  const invite = await w.as(lead, () => lead.store.inviteDentist(caseId, { userId: who.userId, name: who.name, role: 'contributor', stageIds: [] }));
  await w.server.as(who.userId).acceptInvite(invite.inviteId);
  return invite;
};
const pass = (caseId: string) => w.as(lead, () => syncNow(caseId, lead.deps));
const listOf = (p: Person) => w.as(p, () => p.store.listShared());
/** What the app does at its start for a signed-in dentist (no engine, no switch): the lock goes to the server. */
const appStart = (p: Person) => w.as(p, async () => (await registerThisDevice(p.deps.api), (p.lock = (await loadDeviceLock()) ?? undefined)));

describe('a colleague whose app has started once (even with the team switch off)', () => {
  it('registers a lock without the engine, so the invite carries the key and the case is open at once', async () => {
    const { caseId, teamId } = await shared();
    await appStart(col);
    expect(w.server.devicesOf(col.userId)).toHaveLength(1);
    await add(caseId, col);
    const people = await w.as(lead, () => lead.store.listMembers(caseId));
    expect(people[0]).toMatchObject({ userId: col.userId, keyReady: true });
    expect(w.server.boxesOf(teamId)).toHaveLength(1);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });
    // nobody had to be woken: the case was not theirs when the lock arrived
    expect(w.server.woken).toEqual([]);
  });

  it('a second start does not register again, and a refusal does not stop the start', async () => {
    await appStart(col);
    const puts = col.calls.filter((c) => c.method === 'putDevice').length;
    await appStart(col);
    expect(col.calls.filter((c) => c.method === 'putDevice')).toHaveLength(puts);
    const other = w.person('Dr. Other');
    const failing = { putDevice: () => Promise.reject(new Error('offline')) };
    await expect(w.as(other, () => registerThisDevice(failing))).resolves.toBeUndefined();
  });
});

describe('a colleague who had never opened the app when the invitation was sent', () => {
  it('sees the waiting screen, their first start wakes the lead, and the lead\'s open app delivers the key', async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col);
    const people = await w.as(lead, () => lead.store.listMembers(caseId));
    expect(people[0]).toMatchObject({ userId: col.userId, keyReady: false });
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: true });

    // The colleague opens the app for the first time: the lock is registered and the server wakes the lead of the case.
    await appStart(col);
    expect(w.server.woken).toEqual([lead.userId]);
    expect((await listOf(col))[0]!.locked).toBe(true);

    // The lead's app (open) takes the pass the wake asked for: the key is locked for the new device.
    await pass(caseId);
    expect(w.server.boxesOf(teamId)).toHaveLength(1);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });
    expect(await w.as(lead, () => lead.store.listMembers(caseId))).toMatchObject([{ keyReady: true }]);
  });

  it('with the lead\'s app closed the colleague keeps waiting, and the case opens as soon as the lead\'s app is back', async () => {
    const { caseId, teamId } = await shared();
    await add(caseId, col);
    await appStart(col);
    for (let i = 0; i < 3; i++) expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: true });
    expect(w.server.boxesOf(teamId)).toHaveLength(0);
    // "Deliver now" on the lead's side is the same pass.
    await pass(caseId);
    expect((await listOf(col))[0]).toMatchObject({ id: teamId, locked: false });
  });

  it('a lock that was already known wakes nobody, and a case the colleague left wakes nobody', async () => {
    const { caseId } = await shared();
    await appStart(col);
    await add(caseId, col);
    w.server.woken.length = 0;
    await w.as(col, () => registerThisDevice(col.deps.api));
    expect(w.server.woken).toEqual([]);
    await w.as(lead, () => lead.store.revoke(caseId, col.userId));
    const second = w.device(col);
    await appStart(second);
    expect(w.server.woken).toEqual([]);
  });
});
