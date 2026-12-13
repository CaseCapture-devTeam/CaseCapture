// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_LINK_AUTHOR_ID } from '@casecapture/shared';
import { createInstance } from 'i18next';
import { getSpecialty } from '@/app/stores';
import { getCase } from '@/features/cases/repo';
import { parseJourney } from '@/features/cases/journey';
import { chipKey } from '@/lib/chipAlias';
import { tombstoneId } from '@/domain/types';
import { db } from '@/storage/db';
import { World, fakeImages, makeLeadCase, NAME_MARKER, keySpellings, type Person } from '../teamHarness';
import { activityFeed, type ActivityRow } from '../activity';
import { teamI18n } from '../i18n';
import { sealJsonText } from '../crypto';
import { DIAGNOSIS_STAGE, makeEntry, mergeJournals, teamView, type JournalEntry } from '../journal';
import { importTeamKey } from '../keys';
import { syncNow } from '../lead/engine';
import { importedPhotoId } from '../lead/apply';
import { plain } from '../page/rich';
import { stampRow } from '../pull';
import { LINK_VIEWER, LinkTeamStore } from './store';

vi.setConfig({ testTimeout: 30000 });

/**
 * The link for another app, end to end on the device side: the link's page (its own store, nothing kept on the device) and the lead's device (the ordinary engine), against the in-memory
 * stand-in of the server, which writes the link's entries under the lead's account like the real routes do. The real server's checks (token, PIN, locking) are in apps/api.
 */

const LINK_ID = 'LINKIDLINKIDLINK';
let w: World;
let lead: Person;
/** The team texts in English (the page's own i18n needs a browser). */
const i18n = createInstance();
beforeEach(async () => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  if (!i18n.isInitialized) await i18n.init({ lng: 'en', resources: { en: { translation: { team: teamI18n.en } } }, interpolation: { escapeValue: false } });
});
afterEach(async () => {
  await w.cleanup();
});

interface Shared {
  caseId: string;
  teamId: string;
  key: string;
  chip1: string;
}

/** The lead shares a case (the patient's name shown, as a link needs). */
async function setup(): Promise<Shared> {
  return w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: true, allowExport: false });
    const team = (await getCase(c.id))!.team!;
    return { caseId: c.id, teamId: teamCaseId, key: team.key, chip1: c.steps['1']![0]!.text };
  });
}

/** The link's store, on the stand-in server; every call it makes is written down as text (to look for a key in it). */
function linkOf(s: Shared): { store: LinkTeamStore; sent: string[] } {
  const raw = w.server.asLink(lead.userId, s.teamId);
  const sent: string[] = [];
  const note = (args: unknown[]) => sent.push(JSON.stringify(args, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v)));
  const api = {
    open: (...a: Parameters<typeof raw.open>) => (note(a), raw.open(...a)),
    getBody: (...a: Parameters<typeof raw.getBody>) => (note(a), raw.getBody(...a)),
    getBlob: (...a: Parameters<typeof raw.getBlob>) => (note(a), raw.getBlob(...a)),
    addBlob: (...a: Parameters<typeof raw.addBlob>) => (note(a), raw.addBlob(...a)),
    appendEntry: (...a: Parameters<typeof raw.appendEntry>) => (note(a), raw.appendEntry(...a)),
  };
  return { store: new LinkTeamStore({ api, caseKey: s.key, linkId: LINK_ID, images: fakeImages, now: () => w.server.clock }), sent };
}

const tick = (chip: string, status: 'done' | 'planned' = 'done') => makeEntry(LINK_VIEWER, { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip), status }, w.server.clock);
const markOf = async (caseId: string, chip: string) => parseJourney((await getCase(caseId))!.journey)?.marks?.[`p:1|${chipKey(chip)}`];

/** The lead's own page of the case, and its Activity feed. */
async function leadFeed(s: Shared): Promise<ActivityRow[]> {
  return w.as(lead, async () => {
    const c = await lead.store.open(s.teamId);
    const view = teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), lead.userId);
    return activityFeed(view, c, lead.userId, i18n.t.bind(i18n));
  });
}

describe('the link opens the case', () => {
  it('as a contributor who owns every stage, with the patient name shown; the link is not one of the people of the case', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    const c = await store.open(LINK_ID);
    expect(c.showPatient).toBe(true);
    expect(c.body.patient.name).toBe(NAME_MARKER);
    expect(c.id).toBe(LINK_ID);
    const view = teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), LINK_VIEWER.userId);
    expect(view.viewerRole).toBe('contributor');
    expect(view.canPropose).toBe(true);
    expect(view.journey.stages.length).toBeGreaterThan(1);
    for (const stage of view.journey.stages) expect(view.canEdit(stage.id)).toBe(true);
    expect(view.members.map((m) => m.userId)).toEqual([lead.userId]);
  });

  it('keeps nothing on the device: no database, no copy of the case', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await w.as(lead, async () => {
      const before = await db.kv.count();
      await store.open(LINK_ID);
      await store.append(LINK_ID, tick(s.chip1));
      expect(await db.kv.count()).toBe(before);
    });
  });
});

describe('what the link does lands in the real case through the lead engine', () => {
  it('a tick: sealed under the lead with via "link", shown at once on the link\'s page, applied by the lead\'s device, listed in Activity as the clinic system link', async () => {
    const s = await setup();
    const { store, sent } = linkOf(s);
    await store.open(LINK_ID);
    await store.append(LINK_ID, tick(s.chip1));

    const row = w.server.peek(s.teamId)!.entries.at(-1)!;
    expect(row).toMatchObject({ authorId: lead.userId, kind: 'step' });
    const stamped = await stampRow({ seq: row.seq, id: row.id, authorId: row.authorId, kind: row.kind, data: row.data, createdAt: row.createdAt }, await importTeamKey(s.key), [
      { userId: lead.userId, name: 'Dr. Lead', specialty: null, role: 'lead', stageGrant: null, joinedAt: 1, removedAt: null },
    ]);
    expect(stamped).toMatchObject({ authorId: TEAM_LINK_AUTHOR_ID, entry: { by: { userId: TEAM_LINK_AUTHOR_ID } } });

    // the link's own page already shows the step done (the entry is in the journal it just wrote)
    const page = await store.open(LINK_ID);
    const view = teamView(page.body, page.specialty, page.members, mergeJournals(page.journals), LINK_VIEWER.userId);
    expect(view.journey.stages.find((st) => st.id === 'p:1')!.steps.find((x) => x.key === chipKey(s.chip1))!.status).toBe('done');

    // the lead's device puts it into the real case
    expect(await markOf(s.caseId, s.chip1)).toBeUndefined();
    await w.as(lead, async () => {
      expect(await syncNow(s.caseId, lead.deps)).toMatchObject({ state: 'idle', applied: true });
    });
    expect(await w.as(lead, () => markOf(s.caseId, s.chip1))).toMatchObject({ s: 'done' });

    const feed = await leadFeed(s);
    const line = feed.find((r) => r.link)!;
    expect(plain(line.text)).toBe(`Clinic system link: ticked ${s.chip1}`);
    expect(line.link).toMatchObject({ undone: false, canUndo: true });

    // privacy: the case key travelled in no request of the link, in any spelling
    for (const spelling of keySpellings(s.key)) expect(sent.join('\n')).not.toContain(spelling);
  });

  it('a plan edit is applied at once: shown as accepted on the link\'s page, put into the real case once, answered by ONE accepted entry of the lead', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const proposalId = 'planedit0001';
    await store.append(LINK_ID, makeEntry(LINK_VIEWER, { type: 'proposal', proposalId, target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['Check the bite'] }, reason: 'Changed from the clinic system' }, w.server.clock));

    const page = await store.open(LINK_ID);
    expect((page.body.steps['1'] ?? []).map((t) => t.text)).toContain('Check the bite');
    const view = teamView(page.body, page.specialty, page.members, mergeJournals(page.journals), LINK_VIEWER.userId);
    expect(view.proposals.find((p) => p.proposalId === proposalId)?.state).toBe('accepted');

    await w.as(lead, async () => {
      expect(await syncNow(s.caseId, lead.deps)).toMatchObject({ state: 'idle', applied: true });
      expect(((await getCase(s.caseId))!.steps['1'] ?? []).filter((t) => t.text === 'Check the bite')).toHaveLength(1);
      // more passes change nothing and write nothing more
      await syncNow(s.caseId, lead.deps);
      await syncNow(s.caseId, lead.deps);
      expect(((await getCase(s.caseId))!.steps['1'] ?? []).filter((t) => t.text === 'Check the bite')).toHaveLength(1);
    });
    const answers = w.server.peek(s.teamId)!.entries.filter((e) => e.kind === 'decision');
    expect(answers).toHaveLength(1);
    expect(answers[0]!.authorId).toBe(lead.userId);
    const feed = await leadFeed(s);
    expect(feed.map((r) => plain(r.text))).toContain('Clinic system link: changed the plan in ' + view.journey.stages.find((st) => st.id === 'p:1')!.title);
    // the lead's automatic answer is not a line of its own
    expect(feed.filter((r) => r.kind === 'decision')).toHaveLength(0);
  });

  it('a picture the link added is brought into the real case by the lead\'s device', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const had = w.server.peek(s.teamId)!.blobs.length;
    await store.addPhoto(LINK_ID, { stageId: 'p:1', stepKey: chipKey(s.chip1), role: 'during', file: new Blob(['JPEG-LINKPHOTO'], { type: 'image/jpeg' }) });
    expect(w.server.peek(s.teamId)!.blobs).toHaveLength(had + 1);
    // it shows on the link's page at once (waiting for the lead's device)
    const page = await store.open(LINK_ID);
    expect(page.photos.some((p) => p.waiting)).toBe(true);
    await w.as(lead, async () => {
      const r = await syncNow(s.caseId, lead.deps);
      expect(r.applied).toBe(true);
      const blobId = w.server.peek(s.teamId)!.blobs.at(-1)!.id;
      expect(await db.photos.get(importedPhotoId(blobId))).toBeTruthy();
    });
  });
});

describe('a picture on a line of the diagnosis', () => {
  const POINT = 'c:deep bite';

  it('is sealed with its point key, shows under that line on the link page at once, and the lead device brings it into the case AND links it to the point', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    await store.addPhoto(LINK_ID, { stageId: DIAGNOSIS_STAGE, pointKey: POINT, role: 'during', file: new Blob(['JPEG-DXPHOTO'], { type: 'image/jpeg' }) });
    const blobId = w.server.peek(s.teamId)!.blobs.at(-1)!.id;
    // the link's page: the picture waits for the lead's device, and is already linked to the line
    const page = await store.open(LINK_ID);
    const waiting = page.photos.find((p) => p.waiting)!;
    expect(waiting).toBeTruthy();
    expect(page.pointPhotos!.points[POINT]!.map((x) => x.id)).toEqual([waiting.id]);
    // it belongs to no step
    expect(waiting.stepKey).toBeUndefined();
    await w.as(lead, async () => {
      expect((await syncNow(s.caseId, lead.deps)).applied).toBe(true);
      expect(await db.photos.get(importedPhotoId(blobId))).toBeTruthy();
      const real = (await getCase(s.caseId))!;
      expect(real.pointPhotos!.points[POINT]!.map((x) => x.id)).toEqual([importedPhotoId(blobId)]);
      // not linked to any step
      expect(Object.values(parseJourney(real.journey)?.photos ?? {}).flat().some((x) => x.id === importedPhotoId(blobId))).toBe(false);
      // a second pass changes nothing
      const again = await syncNow(s.caseId, lead.deps);
      expect(again.applied).toBeFalsy();
      expect((await getCase(s.caseId))!.pointPhotos!.points[POINT]).toHaveLength(1);
    });
  });

  it('is told in the Activity feed as "added a photo to a finding" (no stage), as the clinic system link', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    await store.addPhoto(LINK_ID, { stageId: DIAGNOSIS_STAGE, pointKey: POINT, role: 'during', file: new Blob(['JPEG-DXPHOTO'], { type: 'image/jpeg' }) });
    const feed = await leadFeed(s);
    const row = feed.find((r) => r.kind === 'photos')!;
    expect(row).toBeTruthy();
    expect(plain(row.text)).toBe('Clinic system link: added 1 photo to a finding');
    expect(row.stageId).toBeUndefined();
  });

  it('a picture the lead deleted for good is not brought back and not linked again', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    await store.addPhoto(LINK_ID, { stageId: DIAGNOSIS_STAGE, pointKey: POINT, role: 'during', file: new Blob(['JPEG-DXPHOTO'], { type: 'image/jpeg' }) });
    const blobId = w.server.peek(s.teamId)!.blobs.at(-1)!.id;
    await w.as(lead, async () => {
      const id = importedPhotoId(blobId);
      await db.tombstones.put({ id: tombstoneId('photo', id), kind: 'photo', refId: id, caseId: s.caseId, at: Date.now() });
      await syncNow(s.caseId, lead.deps);
      expect(await db.photos.get(id)).toBeUndefined();
      expect((await getCase(s.caseId))!.pointPhotos?.points[POINT]).toBeUndefined();
    });
  });

  it('an entry with a point key that is not one (a forged or damaged one) is not read at all', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const before = (await store.open(LINK_ID)).photos.length;
    await store.addPhoto(LINK_ID, { stageId: DIAGNOSIS_STAGE, pointKey: 'not-a-point-key', role: 'during', file: new Blob(['x'], { type: 'image/jpeg' }) });
    const page = await store.open(LINK_ID);
    expect(page.photos.length).toBe(before);
    expect(page.pointPhotos).toBeUndefined();
  });
});

describe('Undo', () => {
  it('takes a tick back, marks the line undone on every screen, and does nothing a second time', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const entry = tick(s.chip1);
    await store.append(LINK_ID, entry);
    await w.as(lead, () => syncNow(s.caseId, lead.deps));
    expect(await w.as(lead, () => markOf(s.caseId, s.chip1))).toMatchObject({ s: 'done' });

    await w.as(lead, async () => {
      w.server.advance(5000);
      expect(await lead.store.undoLinkChange!(s.teamId, entry.id)).toBe(true);
    });
    expect(await w.as(lead, () => markOf(s.caseId, s.chip1))).toBeUndefined();
    const feed = await leadFeed(s);
    const line = feed.find((r) => r.link)!;
    expect(plain(line.text)).toBe(`Clinic system link: ticked ${s.chip1} (undone)`);
    expect(line.link).toMatchObject({ undone: true, canUndo: false });

    // a later pass of the engine does not bring the tick back
    await w.as(lead, () => syncNow(s.caseId, lead.deps));
    expect(await w.as(lead, () => markOf(s.caseId, s.chip1))).toBeUndefined();
    // a second Undo writes no second marker
    const markers = () => w.server.peek(s.teamId)!.entries.filter((e) => e.kind === 'decision').length;
    const before = markers();
    await w.as(lead, async () => void (await lead.store.undoLinkChange!(s.teamId, entry.id)));
    expect(markers()).toBe(before);
  });

  it('an Undo that comes before the lead\'s device absorbed the tick keeps the tick out of the case for good', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const entry = tick(s.chip1);
    await store.append(LINK_ID, entry);
    await w.as(lead, async () => {
      w.server.advance(5000);
      // the engine has not run yet: the Undo reads the rows, finds the change and marks it undone
      expect(await lead.store.undoLinkChange!(s.teamId, entry.id)).toBe(true);
      await syncNow(s.caseId, lead.deps);
    });
    expect(await w.as(lead, () => markOf(s.caseId, s.chip1))).toBeUndefined();
  });

  it('takes a plan edit back (the step it added is removed) and only the lead can do it', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const entry = makeEntry(LINK_VIEWER, { type: 'proposal', proposalId: 'planedit0002', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['Extra step'] }, reason: 'Changed from the clinic system' }, w.server.clock);
    await store.append(LINK_ID, entry);
    await w.as(lead, () => syncNow(s.caseId, lead.deps));
    expect(((await w.as(lead, () => getCase(s.caseId)))!.steps['1'] ?? []).map((t) => t.text)).toContain('Extra step');
    await w.as(lead, async () => {
      w.server.advance(5000);
      expect(await lead.store.undoLinkChange!(s.teamId, entry.id)).toBe(true);
    });
    expect(((await w.as(lead, () => getCase(s.caseId)))!.steps['1'] ?? []).map((t) => t.text)).not.toContain('Extra step');
    // the link's own store has no Undo at all
    expect((store as unknown as { undoLinkChange?: unknown }).undoLinkChange).toBeUndefined();
  });

  it('a comment cannot be undone', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    const entry = makeEntry(LINK_VIEWER, { type: 'comment', stageId: 'p:1', text: 'Seen at the front desk' }, w.server.clock);
    await store.append(LINK_ID, entry);
    const feed = await leadFeed(s);
    const line = feed.find((r) => r.link)!;
    expect(plain(line.text)).toContain('Clinic system link: commented on');
    expect(line.link!.canUndo).toBe(false);
    await w.as(lead, async () => expect(await lead.store.undoLinkChange!(s.teamId, entry.id)).toBe(false));
  });
});

describe('only the lead\'s account can be the link', () => {
  it('a colleague who writes via "link" is still just that colleague', async () => {
    const s = await setup();
    const col = w.person('Dr. Colleague', 'perio');
    // the colleague joins the case (a member row the roster shows)
    const key = await importTeamKey(s.key);
    const roster = [
      { userId: lead.userId, name: 'Dr. Lead', specialty: null, role: 'lead' as const, stageGrant: null, joinedAt: 1, removedAt: null },
      { userId: col.userId, name: 'Dr. Colleague', specialty: null, role: 'contributor' as const, stageGrant: null, joinedAt: 2, removedAt: null },
    ];
    const entry = makeEntry({ userId: col.userId, name: col.name }, { type: 'comment', stageId: 'p:1', text: 'Pretending' }, 100);
    const data = await sealJsonText({ ...entry, by: { userId: col.userId, name: col.name }, via: 'link' }, key);
    const stamped = await stampRow({ seq: 1, id: entry.id, authorId: col.userId, kind: 'comment', data, createdAt: 100 }, key, roster);
    expect(stamped?.authorId).toBe(col.userId);
    expect(stamped?.entry.by.userId).toBe(col.userId);
    // and a row of the lead\'s account that does NOT say via "link" is the lead's own
    const mine: JournalEntry = makeEntry({ userId: lead.userId, name: 'Dr. Lead' }, { type: 'comment', stageId: 'p:1', text: 'Mine' }, 100);
    const own = await stampRow({ seq: 2, id: mine.id, authorId: lead.userId, kind: 'comment', data: await sealJsonText({ ...mine, by: { userId: lead.userId, name: 'Dr. Lead' } }, key), createdAt: 100 }, key, roster);
    expect(own?.authorId).toBe(lead.userId);
  });

  it('the link store refuses what a link may not do (a decision, a tooth chart, sharing, inviting, leaving)', async () => {
    const s = await setup();
    const { store } = linkOf(s);
    await store.open(LINK_ID);
    await expect(store.append(LINK_ID, makeEntry(LINK_VIEWER, { type: 'proposal_decision', proposalId: 'x', decision: 'accepted' }, 1))).rejects.toBeTruthy();
    await expect(store.share('x', { showPatient: true, allowExport: true })).rejects.toThrow();
    await expect(store.invite('x', { role: 'viewer', stageIds: [] })).rejects.toThrow();
    await expect(store.leave('x')).rejects.toThrow();
    await expect(store.writeChartEdit('x', {} as never)).rejects.toBeTruthy();
    // and it cannot write as somebody else
    await expect(store.append(LINK_ID, makeEntry({ userId: lead.userId, name: 'Dr. Lead' }, { type: 'comment', stageId: 'p:1', text: 'as the lead' }, 1))).rejects.toThrow();
    void getSpecialty;
  });
});
