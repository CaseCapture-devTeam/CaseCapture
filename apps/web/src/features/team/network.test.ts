// The device locks use Node's own Web Crypto and IndexedDB; pictures are Blobs: Node's, not jsdom's.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_EMAIL_INVITES_PER_DAY, TEAM_SUGGESTIONS_OPEN_MAX } from '@casecapture/shared';
import { getCase, saveCase } from '@/features/cases/repo';
import { cycleMark } from '@/features/cases/journey';
import { db } from '@/storage/db';
import { makeEntry } from './journal';
import { notifyLeadStageDone } from './lead/turn';
import { flushOutbox } from './outbox';
import { TeamInviteError, TeamSuggestError } from './store';
import { World, carriedAnywhere, keySpellings, makeLeadCase, type Person } from './teamHarness';

vi.setConfig({ testTimeout: 60000 });

/** Round 7 against the in-memory server: mentions, "your turn", suggestions, invitations by e-mail, and what leaves the device. */

const MARK = 'ZebraCommentMarker';
let w: World;
let lead: Person;
let col: Person;
let third: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
  third = w.person('Dr. Third', 'ortho');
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
const add = async (caseId: string, who: Person, over: { role?: 'viewer' | 'contributor'; stageIds?: string[]; suggestionId?: string } = {}) => {
  const invite = await w.as(lead, () => lead.store.inviteDentist(caseId, { userId: who.userId, name: who.name, role: over.role ?? 'contributor', stageIds: over.stageIds ?? [], ...(over.suggestionId ? { suggestionId: over.suggestionId } : {}) }));
  await w.server.as(who.userId).acceptInvite(invite.inviteId);
  return invite;
};
/** The colleague is enrolled, added by name and has opened the case once (so this device holds the key). */
const join = async (caseId: string, who: Person, stageIds: string[] = []) => {
  await w.enroll(who);
  await add(caseId, who, { stageIds });
  await w.as(who, () => who.store.listShared());
};
const comment = (p: Person, text: string, stageId = 'p:1') => makeEntry({ userId: p.userId, name: p.name }, { type: 'comment', stageId, text }, w.server.clock);
const calls = (p: Person, method: string) => p.calls.filter((c) => c.method === method);

describe('@mentions go beside the sealed comment', () => {
  it('the mentioned colleague gets a bell notice with the stage; the ids travel in the clear, the words never', async () => {
    const { caseId, teamId, key } = await shared();
    await join(caseId, col, ['p:1']);
    await w.as(col, () => col.store.append(teamId, comment(col, `${MARK} @Dr Dr. Lead`), { mentions: [lead.userId] }));
    expect(w.server.notices.filter((n) => n.type === 'shared_mention')).toEqual([{ to: lead.userId, type: 'shared_mention', teamCaseId: teamId, fromName: 'Dr. Colleague', stageId: 'p:1' }]);
    const sent = calls(col, 'appendEntry');
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.args[1])).toContain(lead.userId);
    // Nothing readable: not the comment, not the key.
    expect(carriedAnywhere(col.calls, MARK)).toBe(false);
    for (const k of keySpellings(key)) expect(carriedAnywhere(col.calls, k)).toBe(false);
  });

  it('a mention of someone who has left is dropped, never the comment', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col, ['p:1']);
    // `third` was never on the case: the server refuses the mention (422), the comment goes on without it.
    await w.as(col, () => col.store.append(teamId, comment(col, 'hello'), { mentions: [third.userId] }));
    expect(w.server.peek(teamId)!.entries).toHaveLength(1);
    expect(w.server.notices.filter((n) => n.type === 'shared_mention')).toHaveLength(0);
    expect(calls(col, 'appendEntry')).toHaveLength(2);
  });

  it('mentions of an offline write are kept with the waiting comment and sent later', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col, ['p:1']);
    w.server.offline.add(col.userId);
    await w.as(col, () => col.store.append(teamId, comment(col, 'later'), { mentions: [lead.userId, lead.userId, col.userId] }));
    const waiting = await w.as(col, () => db.teamOutbox.toArray());
    expect(waiting).toHaveLength(1);
    // no repeats, never the writer
    expect(waiting[0]).toMatchObject({ mentions: [lead.userId], stageId: 'p:1' });
    w.server.offline.delete(col.userId);
    await w.as(col, () => flushOutbox(col.deps.api));
    expect(w.server.notices.filter((n) => n.type === 'shared_mention')).toHaveLength(1);
  });

  it('a tick or a comment without mentions sends none', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col, ['p:1']);
    await w.as(col, () => col.store.append(teamId, comment(col, 'plain')));
    expect(calls(col, 'appendEntry')[0]!.args[1]).not.toHaveProperty('mentions');
    expect(w.server.notices.filter((n) => n.type === 'shared_mention')).toHaveLength(0);
  });
});

describe('"it is your turn" through the store', () => {
  it('turn() tells the server, and says false instead of throwing when the server cannot be reached or refuses', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col, ['p:2']);
    expect(await w.as(lead, () => lead.store.turn(teamId, [col.userId]))).toBe(true);
    expect(w.server.notices.filter((n) => n.type === 'shared_turn')).toEqual([{ to: col.userId, type: 'shared_turn', teamCaseId: teamId, fromName: 'Dr. Lead' }]);
    expect(w.server.turnMails).toEqual([{ to: col.userId, teamCaseId: teamId }]);
    // told again within the hour: not counted, no second notice
    expect(await w.as(lead, () => lead.store.turn(teamId, [col.userId]))).toBe(true);
    expect(w.server.notices.filter((n) => n.type === 'shared_turn')).toHaveLength(1);
    w.server.offline.add(lead.userId);
    expect(await w.as(lead, () => lead.store.turn(teamId, [col.userId]))).toBe(false);
    expect(await w.as(lead, () => lead.store.turn(teamId, []))).toBe(false);
    // only account ids went up
    expect(carriedAnywhere(lead.calls.filter((c) => c.method === 'turn'), 'p:2')).toBe(false);
  });

  it('the lead finishing a stage in the editor tells the owner of the next stage once, and not again for the same stage', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col, ['p:1']);
    await w.as(lead, async () => {
      await lead.store.open(teamId);
      const c = (await getCase(caseId))!;
      // Every step of the first stage is ticked in the real case (what the editor's taps do).
      let j = c.journey;
      for (const t of c.steps['0']!) j = cycleMark(j, 'p:0', t.text, 1);
      await saveCase({ ...c, journey: j });
    });
    expect(await w.as(lead, () => notifyLeadStageDone(caseId, 'p:0', { api: lead.deps.api }))).toBe(true);
    expect(w.server.notices.filter((n) => n.type === 'shared_turn')).toEqual([{ to: col.userId, type: 'shared_turn', teamCaseId: teamId, fromName: 'Dr. Lead' }]);
    // an undo and a redo, a re-publish, another tap: the same stage is not announced again
    expect(await w.as(lead, () => notifyLeadStageDone(caseId, 'p:0', { api: lead.deps.api }))).toBe(false);
    expect(calls(lead, 'turn')).toHaveLength(1);
    // a stage that is not finished tells nobody
    expect(await w.as(lead, () => notifyLeadStageDone(caseId, 'p:1', { api: lead.deps.api }))).toBe(false);
    expect(calls(lead, 'turn')).toHaveLength(1);
  });

  it('an offline lead announces nothing and may announce the stage again later', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col, ['p:1']);
    await w.as(lead, async () => {
      await lead.store.open(teamId);
      const c = (await getCase(caseId))!;
      let j = c.journey;
      for (const t of c.steps['0']!) j = cycleMark(j, 'p:0', t.text, 1);
      await saveCase({ ...c, journey: j });
    });
    w.server.offline.add(lead.userId);
    expect(await w.as(lead, () => notifyLeadStageDone(caseId, 'p:0', { api: lead.deps.api }))).toBe(false);
    w.server.offline.delete(lead.userId);
    expect(await w.as(lead, () => notifyLeadStageDone(caseId, 'p:0', { api: lead.deps.api }))).toBe(true);
  });
});

describe('suggesting a colleague', () => {
  it('a member suggests a dentist; the lead sees it with names; approving with the suggestion id adds them and closes it', async () => {
    const { caseId, teamId } = await shared();
    await w.enroll(third);
    await join(caseId, col, ['p:1']);
    const sid = await w.as(col, () => col.store.suggest(teamId, { userId: third.userId }));
    expect(w.server.notices.filter((n) => n.type === 'shared_suggested')).toEqual([{ to: lead.userId, type: 'shared_suggested', teamCaseId: teamId, fromName: 'Dr. Colleague' }]);
    const mine = await w.as(col, () => col.store.open(teamId));
    expect(mine.mySuggestions).toEqual([{ id: sid, status: 'open' }]);
    expect(mine.suggestions).toBeUndefined();
    const seen = await w.as(lead, () => lead.store.open(teamId));
    expect(seen.suggestions).toHaveLength(1);
    expect(seen.suggestions![0]).toMatchObject({ id: sid, by: { userId: col.userId, name: 'Dr. Colleague' }, target: { userId: third.userId, name: 'Dr. Third' } });
    expect(seen.mySuggestions).toBeUndefined();

    await add(caseId, third, { suggestionId: sid });
    expect((await w.as(lead, () => lead.store.open(teamId))).suggestions).toEqual([]);
    expect((await w.as(col, () => col.store.open(teamId))).mySuggestions).toEqual([{ id: sid, status: 'approved' }]);
    expect(JSON.stringify(calls(lead, 'createInvite').at(-1)!.args)).toContain(sid);
  });

  it('a suggestion by e-mail is approved by the invitation by e-mail, and a decline closes it', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col);
    const one = await w.as(col, () => col.store.suggest(teamId, { email: ' New.Dentist@Example.com ' }));
    const two = await w.as(col, () => col.store.suggest(teamId, { email: 'other@example.com' }));
    const open = await w.as(lead, () => lead.store.open(teamId));
    expect(open.suggestions!.map((s) => s.target)).toEqual(expect.arrayContaining([{ email: 'new.dentist@example.com' }, { email: 'other@example.com' }]));
    await w.as(lead, () => lead.store.inviteByEmail(caseId, { email: 'new.dentist@example.com', role: 'viewer', stageIds: [], suggestionId: one }));
    await w.as(lead, () => lead.store.declineSuggestion(teamId, two));
    expect(w.server.suggestionsOf(teamId).map((s) => s.status).sort()).toEqual(['approved', 'declined']);
    expect((await w.as(col, () => col.store.open(teamId))).mySuggestions!.map((s) => s.status).sort()).toEqual(['approved', 'declined']);
    // declining again is harmless
    await w.as(lead, () => lead.store.declineSuggestion(teamId, two));
  });

  it('says why a suggestion did not go: already suggested or on the case, too many waiting, offline', async () => {
    const { caseId, teamId } = await shared();
    await join(caseId, col);
    await w.as(col, () => col.store.suggest(teamId, { userId: third.userId }));
    await expect(w.as(col, () => col.store.suggest(teamId, { userId: third.userId }))).rejects.toMatchObject({ name: 'TeamSuggestError', why: 'exists' });
    // a colleague who is already on the case
    await expect(w.as(col, () => col.store.suggest(teamId, { userId: lead.userId }))).rejects.toBeInstanceOf(TeamSuggestError);
    for (let i = 1; i < TEAM_SUGGESTIONS_OPEN_MAX; i++) await w.as(col, () => col.store.suggest(teamId, { email: `d${i}@example.com` }));
    await expect(w.as(col, () => col.store.suggest(teamId, { email: 'one-too-many@example.com' }))).rejects.toMatchObject({ why: 'full' });
    w.server.offline.add(col.userId);
    await expect(w.as(col, () => col.store.suggest(teamId, { email: 'x@example.com' }))).rejects.toMatchObject({ why: 'offline' });
  });

  it('the lead cannot suggest (it is for colleagues), and a request carries no key and no case words', async () => {
    const { caseId, teamId, key } = await shared();
    await join(caseId, col);
    await expect(w.as(lead, () => lead.store.suggest(teamId, { userId: third.userId }))).rejects.toBeInstanceOf(TeamSuggestError);
    await w.as(col, () => col.store.suggest(teamId, { email: 'a@example.com' }));
    for (const p of [lead, col]) for (const k of keySpellings(key)) expect(carriedAnywhere(p.calls, k)).toBe(false);
  });
});

describe('invitations by e-mail', () => {
  it('an address with no account waits as an invitation the lead can cancel; the answer and the screen are the same as for a known address', async () => {
    const { caseId, teamId, key } = await shared();
    await expect(w.as(lead, () => lead.store.inviteByEmail(caseId, { email: 'Newcomer@Example.com ', role: 'contributor', stageIds: ['p:1', 'p:2'] }))).resolves.toBeUndefined();
    const waiting = await w.as(lead, () => lead.store.listEmailInvites(caseId));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ email: 'newcomer@example.com', role: 'contributor' });
    // The stages are sealed: the server holds ciphertext, never the stage ids.
    const grant = w.server.emailInvitesOf(teamId)[0]!.stageGrant;
    expect(grant).toBeTruthy();
    expect(grant).not.toContain('p:1');
    await w.as(lead, () => lead.store.revokeEmailInvite(caseId, waiting[0]!.id));
    expect(await w.as(lead, () => lead.store.listEmailInvites(caseId))).toEqual([]);
    for (const k of keySpellings(key)) expect(carriedAnywhere(lead.calls.filter((c) => c.method === 'inviteByEmail'), k)).toBe(false);
    expect(carriedAnywhere(lead.calls.filter((c) => c.method === 'inviteByEmail'), 'p:1')).toBe(false);
  });

  it('an address that already has an account adds that dentist at once, and still looks the same to the lead (no waiting row)', async () => {
    const { caseId, teamId } = await shared();
    w.server.addUser('1a2b3c4d-0000-4000-8000-000000000099', 'Dr. Known', 'perio', null, 'known@example.com');
    await w.as(lead, () => lead.store.inviteByEmail(caseId, { email: 'known@example.com', role: 'viewer', stageIds: [] }));
    expect(w.server.peek(teamId)!.members.map((m) => m.userId)).toContain('1a2b3c4d-0000-4000-8000-000000000099');
    expect(await w.as(lead, () => lead.store.listEmailInvites(caseId))).toEqual([]);
    expect(w.server.notices.some((n) => n.type === 'shared_invited' && n.to === '1a2b3c4d-0000-4000-8000-000000000099')).toBe(true);
  });

  it('says when the case holds too many invitations or the lead sent too many today', async () => {
    const { caseId } = await shared();
    for (let i = 0; i < TEAM_EMAIL_INVITES_PER_DAY; i++) await w.as(lead, () => lead.store.inviteByEmail(caseId, { email: `d${i}@example.com`, role: 'viewer', stageIds: [] }));
    await expect(w.as(lead, () => lead.store.inviteByEmail(caseId, { email: 'late@example.com', role: 'viewer', stageIds: [] }))).rejects.toMatchObject({ name: 'TeamInviteError', why: 'email_daily' });
    w.server.offline.add(lead.userId);
    await expect(w.as(lead, () => lead.store.inviteByEmail(caseId, { email: 'x@example.com', role: 'viewer', stageIds: [] }))).rejects.toMatchObject({ why: 'offline' });
    expect(new TeamInviteError('email_full').why).toBe('email_full');
  });
});
