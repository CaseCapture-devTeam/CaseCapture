import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase } from '@/features/cases/repo';
import { deriveJourney, parseJourney } from '@/features/cases/journey';
import { chipKey } from '@/lib/chipAlias';
import { sharedWorld } from '../uiWorld';
import { setLanguage } from '../testKit';
import { NAME_MARKER, fakeImages, type World } from '../teamHarness';
import { makeEntry } from '../journal';
import type { SharedCase, SharedPhoto } from '../store';
import { buildLinkPage, caseNow, changedAtOf, dataUrlToBlob } from './buildPage';
import { LINK_VIEWER, LinkTeamStore, pendingPointPhotos } from './store';

vi.setConfig({ testTimeout: 30000 });

/** The page inside the frame, built from a real shared case: what it shows now, which buttons it has, and the time it prints. */

const LINK_ID = 'LINKIDLINKIDLINK';
let w: World;
let store: LinkTeamStore;
let leadStore: { undoLinkChange?: (teamId: string, entryId: string) => Promise<boolean> };
let teamId = '';
let chip1 = '';
let openCase: () => Promise<SharedCase>;
let lead: Awaited<ReturnType<typeof sharedWorld>>['lead'];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  const world = await sharedWorld({ as: 'lead', showPatient: true });
  w = world.w;
  lead = world.lead;
  teamId = world.teamCaseId;
  chip1 = world.c.steps['1']![0]!.text;
  const key = (await getCase(world.c.id))!.team!.key;
  store = new LinkTeamStore({ api: w.server.asLink(lead.userId, teamId), caseKey: key, linkId: LINK_ID, images: fakeImages, now: () => w.server.clock });
  leadStore = lead.store as never;
  openCase = () => store.open(LINK_ID);
});
afterEach(async () => {
  await w.cleanup();
});

const tick = (status: 'done' | 'planned', at: number) => makeEntry(LINK_VIEWER, { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status, ...(status === 'done' ? { doneAt: at } : {}) }, at);
const markOfNow = (c: ReturnType<typeof caseNow>) => parseJourney(c.journey)?.marks?.[`p:1|${chipKey(chip1)}`];

describe('caseNow: the case as it stands now', () => {
  it('is the shared copy when nobody added anything, and does not change the copy it was given', async () => {
    const shared = await openCase();
    const before = JSON.stringify(shared.body);
    const now = caseNow(shared);
    expect(markOfNow(now)).toBeUndefined();
    expect(JSON.stringify(shared.body)).toBe(before);
    expect(now.patient.name).toBe(NAME_MARKER);
  });

  it('puts the link\'s tick on the step, and the latest word wins (a tick, then back to planned, then a tick again)', async () => {
    await openCase();
    await store.append(LINK_ID, tick('done', w.server.clock + 10));
    expect(markOfNow(caseNow(await openCase()))).toMatchObject({ s: 'done' });
    await store.append(LINK_ID, tick('planned', w.server.clock + 20));
    expect(markOfNow(caseNow(await openCase()))).toBeUndefined();
    const third = w.server.clock + 30;
    await store.append(LINK_ID, tick('done', third));
    expect(markOfNow(caseNow(await openCase()))).toMatchObject({ s: 'done', at: third });
  });

  it('leaves out a tick the lead took back with Undo', async () => {
    await openCase();
    const entry = tick('done', w.server.clock + 10);
    await store.append(LINK_ID, entry);
    expect(markOfNow(caseNow(await openCase()))).toMatchObject({ s: 'done' });
    await w.as(lead, async () => {
      w.server.advance(5000);
      expect(await leadStore.undoLinkChange!(teamId, entry.id)).toBe(true);
    });
    expect(markOfNow(caseNow(await openCase()))).toBeUndefined();
  });

  it('shows a picture that waits for the lead\'s device on its step', async () => {
    await openCase();
    await store.addPhoto(LINK_ID, { stageId: 'p:1', stepKey: chipKey(chip1), role: 'during', file: new Blob(['JPEG-X'], { type: 'image/jpeg' }) });
    const shared = await openCase();
    const waiting = shared.photos.find((p) => p.waiting)!;
    const photos = parseJourney(caseNow(shared).journey)?.photos?.[`p:1|${chipKey(chip1)}`] ?? [];
    expect(photos.map((x) => x.id)).toContain(waiting.id);
    expect(photos.find((x) => x.id === waiting.id)!.r).toBe('d');
  });
});

describe('changedAtOf: never 1 January 1970', () => {
  const shared = (updatedAt: number, ats: number[]) => ({ body: { updatedAt }, journals: [ats.map((at) => ({ at }))] }) as unknown as Pick<SharedCase, 'body' | 'journals'>;
  it('is the latest real time of the case or of its journal, and null when none is known', () => {
    expect(changedAtOf(shared(1_700_000_000_000, []))).toBe(1_700_000_000_000);
    expect(changedAtOf(shared(1_700_000_000_000, [1_700_000_500_000, 5]))).toBe(1_700_000_500_000);
    expect(changedAtOf(shared(0, [1_700_000_500_000]))).toBe(1_700_000_500_000);
    expect(changedAtOf(shared(0, []))).toBeNull();
    expect(changedAtOf(shared(0, [0, 0]))).toBeNull();
    expect(changedAtOf(shared(Number.NaN, []))).toBeNull();
    expect(changedAtOf(shared(-5, []))).toBeNull();
  });

  it('a real shared case has a real time', async () => {
    const shared2 = await openCase();
    const at = changedAtOf(shared2);
    expect(at === null || at > 1_000_000_000_000).toBe(true);
  });
});

describe('dataUrlToBlob', () => {
  it('turns a data URL into the same bytes, and a bad one into an empty picture', async () => {
    const blob = dataUrlToBlob(`data:image/jpeg;base64,${Buffer.from('hello pic').toString('base64')}`);
    expect(blob.type).toBe('image/jpeg');
    expect(blob.size).toBe(9);
    expect(dataUrlToBlob('nonsense').size).toBe(0);
    expect(dataUrlToBlob('data:text/plain,hi%20there').size).toBe(8);
  });
});

describe('pendingPointPhotos', () => {
  const photo = (id: string, blobId: string): SharedPhoto => ({ id, blobId, w: 1, h: 1, category: 'steps', thumb: '' });
  const entry = (id: string, blobId: string, pointKey?: string) => makeEntry(LINK_VIEWER, { type: 'photo_added', stageId: 'dx', blobId, ...(pointKey ? { pointKey } : {}), r: 'd', w: 1, h: 1 }, 5, id);

  it('adds the link\'s waiting pictures to the points they name, only those that are really on the page, once', () => {
    const photos = [photo('tpAAAAAAAAAA', 'AAAAAAAAAAAAAAAA')];
    const journals = [[entry('e1', 'AAAAAAAAAAAAAAAA', 'c:deep bite'), entry('e2', 'BBBBBBBBBBBBBBBB', 'c:crowding'), entry('e3', 'AAAAAAAAAAAAAAAA')]];
    const out = pendingPointPhotos(undefined, journals, new Set(), photos);
    expect(out?.points).toEqual({ 'c:deep bite': [{ id: 'tpAAAAAAAAAA' }] });
    // a second look does not double it
    expect(pendingPointPhotos(out, journals, new Set(), photos)?.points['c:deep bite']).toHaveLength(1);
    // an entry the team's rules turned down adds nothing
    expect(pendingPointPhotos(undefined, journals, new Set(['e1']), photos)).toBeUndefined();
    expect(pendingPointPhotos(undefined, [], new Set(), photos)).toBeUndefined();
  });
});

describe('buildLinkPage', () => {
  it('builds the shared case page with the patient\'s name and the buttons, and says exactly which buttons there are', async () => {
    const shared = await openCase();
    const { html, map } = await buildLinkPage({ shared, lang: 'en', full: () => null });
    expect(html).toContain(NAME_MARKER);
    expect(html).toContain('data-ed="tick"');
    // every step of the case has its tick, and the page knows them under their STORED keys
    const journey = deriveJourney(caseNow(shared), shared.specialty);
    const keys = journey.stages.flatMap((s) => s.steps.map((x) => `${s.id}|${x.key}`));
    expect(keys.length).toBeGreaterThan(0);
    expect([...map.steps].sort()).toEqual(keys.sort());
    expect(html.split('data-ed="tick"').length - 1).toBe(keys.length);
    // plan lines: the ids of the case's own rows
    expect([...map.planIds]).toEqual(shared.body.plan.filter((r) => r.label.trim()).map((r) => r.id));
    // it is a whole page of its own that runs a script only for the buttons
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain("type:'cc-edit',v:1");
    expect(html).not.toContain('href="/register');
  });

  it('shows the journey even before the first tick (that is where the buttons are), and one more step done after a tick', async () => {
    const pressed = (html: string) => html.split('aria-pressed="true"').length - 1;
    const first = await buildLinkPage({ shared: await openCase(), lang: 'en', full: () => null });
    expect(first.html).toContain('aria-pressed="false"');
    expect(first.html).toContain(`data-stage="p:1" data-step="${chipKey(chip1)}" data-to="done" aria-pressed="false"`);
    await store.append(LINK_ID, tick('done', w.server.clock + 10));
    const second = await buildLinkPage({ shared: await openCase(), lang: 'en', full: () => null });
    expect(pressed(second.html)).toBe(pressed(first.html) + 1);
    expect(second.html).toContain(`data-stage="p:1" data-step="${chipKey(chip1)}" data-to="planned" aria-pressed="true"`);
  });

  it('is in Arabic when asked: right-to-left and the buttons\' names in Arabic', async () => {
    const { html } = await buildLinkPage({ shared: await openCase(), lang: 'ar', full: () => null });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('aria-label="علّم كمنجز: ');
  });

  it('puts the place to scroll back to into the page', async () => {
    const { html } = await buildLinkPage({ shared: await openCase(), lang: 'en', full: () => null, restore: { top: 420, left: 0 } });
    expect(html).toContain('window.__ccRestore={top:420,left:0};');
  });
});
