import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey, readLibraryData } from '@/storage/backup';
import { getSpecialty } from '@/app/stores';
import { deriveJourney } from '@/features/cases/journey';
import { applyDecision, makeEntry, mergeJournals, teamView, type Author, type JournalEntry, type ProposalView } from './journal';
import { SampleTeamStore, TEAM_KV_PREFIX, TeamNotFound, coverOf, summarize, type KvLike, type SharedPhoto } from './store';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `team-store-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const NOW = 1_800_000_000_000;
const viewer = (): Author => ({ userId, name: 'Dr. Viewer' });
const store = (kv?: KvLike) => new SampleTeamStore(viewer(), { now: () => NOW, ...(kv ? { kv } : {}) });
const comment = (text: string, stageId = 'p:2') => makeEntry(viewer(), { type: 'comment', stageId, text }, NOW + 1000);

describe('the sample store: two made-up shared cases', () => {
  it('lists two cases, named as samples, with the viewer as contributor in one and lead in the other', async () => {
    const list = await store().listShared();
    expect(list.map((s) => s.id)).toEqual(['sample-1', 'sample-2']);
    expect(list.every((s) => s.sample && s.title.startsWith('Sample case (demo)') && !!s.titleAr?.startsWith('حالة تجريبية'))).toBe(true);
    expect(list.map((s) => s.role)).toEqual(['contributor', 'lead']);
    expect(list[0]!.lead.name).toBe('Dr. Sara Adel');
    expect(list[1]!.lead).toEqual(viewer());
  });
  it('each has three members, including Dr. Sara Adel (endo) and Dr. Omar Nabil (perio)', async () => {
    for (const id of ['sample-1', 'sample-2']) {
      const c = await store().open(id);
      expect(c.members).toHaveLength(3);
      expect(c.members.find((m) => m.name === 'Dr. Sara Adel')).toMatchObject({ specialty: 'endo' });
      expect(c.members.find((m) => m.name === 'Dr. Omar Nabil')).toMatchObject({ specialty: 'perio' });
      expect(c.members.some((m) => m.userId === userId)).toBe(true);
    }
  });
  it('has no patient identity and no photos', async () => {
    for (const id of ['sample-1', 'sample-2']) {
      const c = await store().open(id);
      expect(c.body.patient).toEqual({ name: '', age: '', dob: '', gender: '', cc: '', fileNo: '' });
      expect(c.body.beforeIds).toEqual([]);
      expect(c.body.heroId).toBeNull();
    }
  });
  it('renders as a real journey: the stages exist and the seeded journal lands on them', async () => {
    const c = await store().open('sample-1');
    const v = teamView(c.body, getSpecialty('endo'), c.members, mergeJournals(c.journals), userId);
    expect(v.journey.stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2', 'x:sample-perio']);
    expect(v.journey.stages[0]!.steps.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(v.journey.stages[3]!.steps.map((s) => s.status)).toEqual(['done', 'planned']);
    expect(v.commentCount).toBe(3);
    expect(v.openProposals).toBe(1);
    expect(v.proposals.map((p) => p.state)).toEqual(['accepted', 'open']);
    expect(v.rejected).toEqual([]);
    expect(v.canEdit('p:2') && !v.canEdit('p:0')).toBe(true);
    const v2 = teamView((await store().open('sample-2')).body, getSpecialty('perio'), (await store().open('sample-2')).members, mergeJournals((await store().open('sample-2')).journals), userId);
    expect(v2.viewerRole).toBe('lead');
    expect(v2.openProposals).toBe(2);
    expect(v2.rejected).toEqual([]);
  });
  it('the accepted seeded suggestion is already in the case body (the lead applied it)', async () => {
    const c = await store().open('sample-1');
    expect(c.body.steps['2']!.map((t) => t.text)).toContain('Core build-up');
    const again = applyDecision(c.body, getSpecialty('endo'), { proposalId: 'smpprop0001', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['Core build-up'] }, state: 'accepted' });
    expect(again).toEqual(c.body);
  });
  it('summarises a case for the list', async () => {
    const c = await store().open('sample-1');
    const s = summarize(c, userId);
    expect(s).toMatchObject({ id: 'sample-1', specialtyId: 'endo', role: 'contributor', commentCount: 3, openProposals: 1, stepsDone: 5, stepsTotal: 12 });
    expect(s.lastActivity).toBeLessThanOrEqual(NOW);
    expect(deriveJourney(c.body, getSpecialty('endo')).stepsTotal).toBe(s.stepsTotal);
  });
  it('an unknown case is not found', async () => {
    await expect(store().open('nope')).rejects.toBeInstanceOf(TeamNotFound);
    await expect(store().append('nope', comment('x'))).rejects.toBeInstanceOf(TeamNotFound);
  });
});

describe('the viewer\'s own entries', () => {
  it('are kept in memory and in the per-user kv under team.sample.<id>, and come back in a new store', async () => {
    const a = store();
    const entry = comment('From me');
    await a.append('sample-1', entry);
    expect((await a.open('sample-1')).journals.flat()).toContainEqual(entry);
    expect((await db.kv.get(`${TEAM_KV_PREFIX}sample-1`))?.value).toMatchObject({ v: 1, entries: [entry] });
    const b = store();
    expect((await b.open('sample-1')).journals.flat()).toContainEqual(entry);
    expect((await b.listShared())[0]!.commentCount).toBe(4);
  });
  it('are kept per user: another dentist does not see them', async () => {
    await store().append('sample-1', comment('Mine'));
    const other = new SampleTeamStore({ userId: 'someone-else', name: 'Dr. Else' }, { now: () => NOW });
    expect((await other.open('sample-1')).journals.flat().some((e) => e.by.userId === userId)).toBe(false);
    // ...and their own database does not hold the row either
    closeUserDb();
    await openUserDb(`${userId}-other`);
    expect(await db.kv.get(`${TEAM_KV_PREFIX}sample-1`)).toBeUndefined();
    closeUserDb();
    await deleteUserDb(`${userId}-other`);
    await openUserDb(userId);
  });
  it('never go into a backup or the Drive library', async () => {
    await store().append('sample-1', comment('Mine'));
    expect(isDeviceOnlyKey(`${TEAM_KV_PREFIX}sample-1`)).toBe(true);
    expect(isDeviceOnlyKey(`${TEAM_KV_PREFIX}own.case-1`)).toBe(true);
    expect((await readLibraryData()).kv.map((r) => r.key)).not.toContain(`${TEAM_KV_PREFIX}sample-1`);
  });
  it('a member writes only their own journal', async () => {
    const other = makeEntry({ userId: 'sample-sara', name: 'Dr. Sara Adel' }, { type: 'comment', stageId: 'p:0', text: 'forged' }, NOW);
    await expect(store().append('sample-1', other)).rejects.toThrow();
  });
  it('a failed save is reported and leaves nothing behind', async () => {
    const kv: KvLike = { get: async () => undefined, set: async () => Promise.reject(new Error('disk full')) };
    const s = store(kv);
    await expect(s.append('sample-1', comment('lost'))).rejects.toThrow('disk full');
    expect((await s.open('sample-1')).journals.flat().some((e) => e.type === 'comment' && e.text === 'lost')).toBe(false);
  });
  it('a damaged or foreign row is read as "nothing yet"', async () => {
    const forged: JournalEntry = makeEntry({ userId: 'sample-sara', name: 'Dr. Sara Adel' }, { type: 'comment', stageId: 'p:0', text: 'forged' }, NOW);
    await db.kv.put({ key: `${TEAM_KV_PREFIX}sample-1`, value: { v: 1, entries: [forged, { type: 'from-the-future' }, null], body: 'not a body' } });
    const c = await store().open('sample-1');
    expect(c.journals.flat().some((e) => e.type === 'comment' && e.text === 'forged')).toBe(false);
    expect(typeof c.body).toBe('object');
    await db.kv.put({ key: `${TEAM_KV_PREFIX}sample-2`, value: 'garbage' });
    expect(await store().listShared()).toHaveLength(2);
  });
});

const SUGGESTION: ProposalView = {
  proposalId: 'smpprop0004',
  at: 1,
  by: { userId: 'sample-sara', name: 'Dr. Sara Adel' },
  target: { kind: 'new_stage', specialty: 'prostho', title: 'Prosthodontics' },
  change: { add: ['Crown 16'] },
  reason: 'The tooth needs a crown',
  state: 'open',
};

describe('the lead\'s own device', () => {
  it('applies an accepted suggestion to its own stored case, and keeps it', async () => {
    const s = store();
    const c = await s.open('sample-2');
    const expected = applyDecision(c.body, getSpecialty('perio'), { ...SUGGESTION, state: 'accepted' }, NOW);
    await s.applyAccepted('sample-2', SUGGESTION);
    const after = (await store().open('sample-2')).body;
    expect(after.journey?.added?.map((a) => a.title)).toEqual(['Endodontics', 'Prosthodontics']);
    expect(after).toEqual(expected);
  });
  it('only the lead may change the case', async () => {
    const s = store();
    await expect(s.applyAccepted('sample-1', SUGGESTION)).rejects.toThrow();
  });
  it('a store without a server answers the new methods trivially, and keeps what the sample showed before', async () => {
    const s = store();
    expect(await s.share('c1', { showPatient: false, allowExport: true })).toEqual({ teamCaseId: 'c1' });
    await expect(s.stop('c1')).resolves.toBeUndefined();
    await expect(s.setOptions('c1', { allowExport: false })).resolves.toBeUndefined();
    expect(await s.listInvites('c1')).toEqual([]);
    await expect(s.revokeInvite('c1', 'sample')).resolves.toBeUndefined();
    await expect(s.leave('sample-1')).resolves.toBeUndefined();
    await expect(s.photo('sample-1', 'p1')).rejects.toBeInstanceOf(TeamNotFound);
    await expect(s.addPhoto('sample-1', { stageId: 'p:0', role: 'during', file: new Blob(['x']) })).resolves.toBeUndefined();
    const c = await s.open('sample-1');
    expect(c).toMatchObject({ photos: [], allowExport: true, showPatient: false, endsAt: null });
    expect(c.specialty).toBe(getSpecialty(c.body.specialty));
    for (const summary of await s.listShared()) expect(summary).toMatchObject({ locked: false, endsAt: null, unread: 0 });
  });
});

describe('invitations and colleagues (preview)', () => {
  it('the invite is a link that is not ready, and the teaser knows only the sample', async () => {
    const s = store();
    const invite = await s.invite('any', { role: 'viewer', stageIds: [] });
    expect(invite).toMatchObject({ inviteId: 'sample', ready: false });
    expect(invite.url.endsWith('/j/sample')).toBe(true);
    expect(await s.previewInvite('sample')).toMatchObject({ leadName: 'Dr. Yousef', photoCount: 6 });
    expect(await s.previewInvite('anything-else')).toBeNull();
  });
  it('lists a made-up team for one of the dentist\'s own cases, and Remove is remembered on this device', async () => {
    const s = store();
    expect((await s.listMembers('own-case')).map((m) => m.name)).toEqual(['Dr. Sara Adel', 'Dr. Omar Nabil']);
    await s.revoke('own-case', 'sample-omar');
    expect((await store().listMembers('own-case')).map((m) => m.name)).toEqual(['Dr. Sara Adel']);
    expect((await db.kv.get(`${TEAM_KV_PREFIX}own.own-case`))?.value).toEqual({ v: 1, removed: ['sample-omar'] });
  });
  it('the lead of a shared case removes a colleague through the journal; others cannot', async () => {
    const s = store();
    expect((await s.listMembers('sample-2')).map((m) => m.name)).toEqual(['Dr. Sara Adel', 'Dr. Omar Nabil']);
    await s.revoke('sample-2', 'sample-omar');
    expect((await store().listMembers('sample-2')).map((m) => m.name)).toEqual(['Dr. Sara Adel']);
    await expect(s.revoke('sample-1', 'sample-omar')).rejects.toThrow();
  });
});

describe('the picture of a card', () => {
  const thumb = (k: string) => `data:image/jpeg;base64,${k}AAAA`;
  const photo = (id: string, over: Partial<SharedPhoto> = {}): SharedPhoto => ({ id, blobId: `blob-${id}`, w: 100, h: 80, category: 'face', thumb: thumb(id), ...over });
  const withPhotos = async (photos: SharedPhoto[]) => ({ ...(await store().open('sample-1')), photos });

  it('is the photo flagged as the cover, even when it is not the first', async () => {
    const c = await withPhotos([photo('first'), photo('second', { cover: true }), photo('third')]);
    expect(summarize(c, userId).cover).toBe(thumb('second'));
    expect(summarize(c, userId).photoCount).toBe(3);
  });
  it('else the first photo that is not in "Don\'t use"', async () => {
    const c = await withPhotos([photo('hidden', { category: 'unused' }), photo('shown'), photo('later')]);
    expect(summarize(c, userId).cover).toBe(thumb('shown'));
  });
  it('is left out when there are no photos, or only photos in "Don\'t use"', async () => {
    const none = summarize(await withPhotos([]), userId);
    expect(none.photoCount).toBe(0);
    expect('cover' in none).toBe(false);
    const hidden = summarize(await withPhotos([photo('a', { category: 'unused' }), photo('b', { category: 'unused' })]), userId);
    expect(hidden.photoCount).toBe(2);
    expect('cover' in hidden).toBe(false);
  });
  it('refuses a preview that is not a plain image data URL (an address, a script, a made-up type), and moves on to the next', async () => {
    const bad = ['https://evil.example/x.png', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', '', `data:image/jpeg;base64,${'A'.repeat(40_001)}`];
    for (const b of bad) expect(coverOf([photo('x', { thumb: b, cover: true })])).toBeUndefined();
    expect(coverOf([photo('x', { thumb: bad[0]!, cover: true }), photo('y')])).toBe(thumb('y'));
  });
  it('the made-up sample cases have no pictures, so they show none', async () => {
    for (const s of await store().listShared()) {
      expect(s.photoCount).toBe(0);
      expect(s.cover).toBeUndefined();
    }
  });
});
