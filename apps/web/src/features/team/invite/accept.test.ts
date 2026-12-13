// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/storage/db';
import { World, makeLeadCase, type Person } from '../teamHarness';
import { INVITE_STASH_KEY, INVITE_STASH_MAX_AGE_MS, clearInviteStash, isTeamKeyText, keyFromHash, readInviteStash, stashInvite, teamKeyText, unlockLink } from '../keys';
import { acceptStashedInvite } from './acceptCore';

vi.setConfig({ testTimeout: 30000 });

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

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const ID = 'AAAAAAAAAAAAAAAA';

async function invited(role: 'contributor' | 'viewer' = 'viewer'): Promise<{ teamId: string; inviteId: string; key: string; caseId: string }> {
  return w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    const inv = await lead.store.invite(c.id, { role, stageIds: role === 'contributor' ? ['p:1'] : [] });
    const m = /\/j\/([A-Za-z0-9_-]{16})#k=(.{43})$/.exec(inv.url)!;
    return { teamId: teamCaseId, inviteId: m[1]!, key: m[2]!, caseId: c.id };
  });
}

describe('the invite stash', () => {
  it('survives a reload (it lives in localStorage), and keeps only what is well-formed', () => {
    expect(stashInvite(ID, KEY, 1000)).toBe(true);
    expect(JSON.parse(localStorage.getItem(INVITE_STASH_KEY)!)).toEqual({ inviteId: ID, key: KEY, at: 1000 });
    expect(readInviteStash(2000)).toEqual({ inviteId: ID, key: KEY, at: 1000 });
    expect(stashInvite('short', KEY)).toBe(false);
    expect(stashInvite(ID, 'nope')).toBe(false);
    expect(readInviteStash(2000)).not.toBeNull();
  });

  it('is forgotten after a day (and an expired or damaged one is removed, never accepted)', () => {
    stashInvite(ID, KEY, 1000);
    expect(readInviteStash(1000 + INVITE_STASH_MAX_AGE_MS)).not.toBeNull();
    expect(readInviteStash(1000 + INVITE_STASH_MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(INVITE_STASH_KEY)).toBeNull();
    localStorage.setItem(INVITE_STASH_KEY, '{not json');
    expect(readInviteStash()).toBeNull();
    expect(localStorage.getItem(INVITE_STASH_KEY)).toBeNull();
    localStorage.setItem(INVITE_STASH_KEY, JSON.stringify({ inviteId: ID, key: 'x', at: Date.now() }));
    expect(readInviteStash()).toBeNull();
    stashInvite(ID, KEY, 5000);
    expect(readInviteStash(1000)).toBeNull(); // from the future: a wrong clock never keeps it alive
    clearInviteStash();
    expect(localStorage.getItem(INVITE_STASH_KEY)).toBeNull();
  });

  it('knows a key from a fragment and builds the unlock link', () => {
    expect(isTeamKeyText(KEY)).toBe(true);
    expect(isTeamKeyText(KEY + 'A')).toBe(false);
    expect(isTeamKeyText('!'.repeat(43))).toBe(false);
    expect(keyFromHash(`#k=${KEY}`)).toBe(KEY);
    expect(keyFromHash(`#${KEY}`)).toBeNull();
    expect(keyFromHash('#k=short')).toBeNull();
    expect(unlockLink('https://app.example/', ID, KEY)).toBe(`https://app.example/cases/shared/${ID}#k=${KEY}`);
  });
});

describe('accepting the stashed invitation', () => {
  it('joins, keeps the key on this device, clears the stash and says which case to open', async () => {
    const { teamId, inviteId, key } = await invited('contributor');
    stashInvite(inviteId, key);
    const out = await w.as(col, async () => {
      const r = await acceptStashedInvite({ api: w.server.as(col.userId) });
      expect(await teamKeyText(teamId)).toBe(key);
      return r;
    });
    expect(out).toEqual({ kind: 'joined', teamCaseId: teamId, role: 'contributor', already: false });
    expect(readInviteStash()).toBeNull();
    expect(w.server.notices.find((n) => n.type === 'shared_joined')).toMatchObject({ to: lead.userId, fromName: 'Dr. Colleague' });
    // The key never went to the server.
    expect(col.calls).toEqual([]);
  });

  it('with nothing in the stash nothing happens (and nothing is asked of the server)', async () => {
    const api = w.server.as(col.userId);
    const spy = vi.spyOn(api, 'acceptInvite');
    expect(await acceptStashedInvite({ api })).toEqual({ kind: 'none' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('a used-up link still unlocks the case for the member it admitted, on another device', async () => {
    const { teamId, inviteId, key } = await invited();
    stashInvite(inviteId, key);
    await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }));
    // The link works once: a stranger is refused.
    const stranger = w.person('Dr. Stranger');
    stashInvite(inviteId, key);
    const refused = await w.as(stranger, () => acceptStashedInvite({ api: w.server.as(stranger.userId) }));
    expect(refused).toEqual({ kind: 'failed', why: 'gone' });
    expect(readInviteStash()).toBeNull();
    // The member opens the same link on a second device.
    const phone = w.device(col);
    stashInvite(inviteId, key);
    const again = await w.as(phone, async () => {
      const r = await acceptStashedInvite({ api: w.server.as(phone.userId) });
      expect(await teamKeyText(teamId)).toBe(key);
      return r;
    });
    expect(again).toMatchObject({ kind: 'joined', teamCaseId: teamId, already: true });
  });

  it('an invitation that is gone, or a team with no room, clears the stash; offline and unexpected errors keep it for later', async () => {
    const { inviteId, key, caseId } = await invited();
    await w.as(lead, () => lead.store.revokeInvite(caseId, inviteId));
    stashInvite(inviteId, key);
    expect(await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }))).toEqual({ kind: 'failed', why: 'gone' });
    expect(readInviteStash()).toBeNull();

    stashInvite(inviteId, key);
    w.server.offline.add(col.userId);
    expect(await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }))).toEqual({ kind: 'failed', why: 'offline' });
    expect(readInviteStash()).not.toBeNull();
    w.server.offline.delete(col.userId);

    const broken = { ...w.server.as(col.userId), acceptInvite: async () => Promise.reject(new Error('boom')) };
    expect(await w.as(col, () => acceptStashedInvite({ api: broken }))).toEqual({ kind: 'failed', why: 'error' });
    expect(readInviteStash()).not.toBeNull();
  });

  it('an invite made for one named colleague is refused to everybody else', async () => {
    const { caseId } = await invited();
    const other = w.person('Dr. Other');
    const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'viewer', stageIds: [], forUser: { userId: col.userId, name: 'Dr. Colleague' } }));
    const m = /\/j\/([A-Za-z0-9_-]{16})#k=(.{43})$/.exec(inv.url)!;
    stashInvite(m[1]!, m[2]!);
    expect(await w.as(other, () => acceptStashedInvite({ api: w.server.as(other.userId) }))).toEqual({ kind: 'failed', why: 'gone' });
    stashInvite(m[1]!, m[2]!);
    expect(await w.as(col, () => acceptStashedInvite({ api: w.server.as(col.userId) }))).toMatchObject({ kind: 'joined' });
    void db;
  });
});
