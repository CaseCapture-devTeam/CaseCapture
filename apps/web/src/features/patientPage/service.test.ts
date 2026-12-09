import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { webcrypto } from 'node:crypto';
import { getSpecialty, useEditor } from '@/app/stores';
import { ApiError, api, setAccessToken } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import type { ChargeResponse } from '@casecapture/shared';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cycleMark, setOwner, writeJourney } from '@/features/cases/journey';
import { getCase, saveCase } from '@/features/cases/repo';
import { putCaseRow } from '@/features/team/cache';
import { sealJsonText } from '@/features/team/crypto';
import { forgetImportedKeys, importTeamKey } from '@/features/team/keys';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { decryptHtml, importKey } from '@/features/share/crypto';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { bindHealth } from '@/features/photos/health/signal';
import { PatientPageError } from './api';
import { contentFor, loadPageWording, savedChoices } from './build';
import { NO_SAY } from './content';
import { sha256Hex } from './sha256';
import { copyOf } from './testKit';
import { pageBrand } from './settings';
import { PatientPageChargeError, commitPatientPage, createOrUpdate, isLive, needsUpdate, patientPageUrl, pageEndsAt, stop, updateFromSaved } from './service';

vi.setConfig({ testTimeout: 30000 });

const track = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('./settings', () => ({ pageBrand: () => ({ clinic: 'Smile Clinic', doctor: 'Hassan', logo: null, whatsapp: '+201001234567', madeWith: true }) }));

const NAME = 'Mona Hassan Ali';
const TYPED = 'Typed finding only the dentist wrote';
const ID1 = 'AAAAAAAAAAAAAAAA';
const ID2 = 'BBBBBBBBBBBBBBBB';

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
  /** The JSON text of a request that sends JSON (the chat-preview record). */
  text?: string;
}
let sent: Sent[] = [];
/** The chat-preview records the pages sent (`PUT /patient-pages/<id>/preview`): kept apart so the older tests count only uploads, stops and charges. */
let previews: Sent[] = [];
/** The look-ups "which page does this case have?" (`GET /patient-pages/case/<ref>`): kept apart so the older tests count only uploads, stops and charges. */
let lookups: Sent[] = [];
/** What the stand-in server says to a look-up: by default the case has no page. */
let caseAnswer: (req: Sent) => Response;
let userId = '';
let n = 0;
/** What the stand-in server answers next: a function of the request, or a status. */
let answer: (req: Sent) => Response;

const readBytes = (b: Blob) =>
  new Promise<Uint8Array>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
const dto = (id: string) => ({ id, createdAt: 1, updatedAt: 2, endsAt: 3, size: 4, openCount: 0, lastOpenedAt: null, alive: true });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** What the stand-in server answers to a patient page charge. */
const chargeAnswer = (over: Partial<ChargeResponse> = {}): ChargeResponse => ({ source: 'free_page', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, licence: 'fresh', freePagesLeft: 1, ...over });
let charge: MockInstance<typeof api.charge>;
const applyLicence = vi.fn(async () => undefined);
const tracked = () => (track.mock.calls as unknown as unknown[][]).map((x) => x[0]);

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  charge = vi.spyOn(api, 'charge').mockImplementation(async () => chargeAnswer());
  applyLicence.mockClear();
  useSession.setState({ applyLicence, refresh: vi.fn(async () => undefined) } as never);
  userId = `pp-service-${++n}`;
  await openUserDb(userId);
  sent = [];
  previews = [];
  lookups = [];
  caseAnswer = () => json({ error: { code: 'page_none', message: 'none' } }, 404);
  track.mockClear();
  setAccessToken('pass');
  let created = 0;
  answer = (req) => (req.method === 'POST' ? json({ page: dto(created++ ? ID2 : ID1) }, 201) : req.method === 'PUT' ? json({ page: dto(ID1) }) : json({ ok: true }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body instanceof Blob ? await readBytes(init.body) : null;
      const req: Sent = { method: init.method ?? 'GET', url: String(url), headers: { ...(init.headers as Record<string, string>) }, body };
      if (req.method === 'GET' && req.url.includes('/patient-pages/case/')) {
        lookups.push(req);
        return caseAnswer(req);
      }
      if (/\/patient-pages\/(engine\/status|[^/]+\/engine)$/.test(req.url)) return json({ ok: true, pro: false, free: 3, pageIds: [] });
      // the card a chat app shows for the page: kept apart (see the last describe of this file)
      if (/\/patient-pages\/[^/]+\/preview$/.test(req.url)) {
        previews.push({ ...req, text: typeof init.body === 'string' ? init.body : undefined });
        return json({ ok: true, hasImage: false });
      }
      sent.push(req);
      return answer(req);
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setAccessToken(null);
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

function aCase(): CaseRecord {
  const { c, photos } = fixtureCase('ortho', { photoCount: 2 });
  c.patient.name = NAME;
  c.patient.cc = 'My front teeth stick out';
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }, { text: TYPED, hl: false }] };
  c.plan = [{ id: 'a', label: 'Appliance', values: ['Roth'] }];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [], '2': [] };
  photos.forEach((p) => (p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' })));
  return c;
}
const base = (over: object = {}) => ({ photoIds: [], showName: false, say: NO_SAY, photos: [], ...over });
const has = (haystack: Uint8Array, needle: string) => Buffer.from(haystack).includes(Buffer.from(needle, 'utf8'));
const open = async (c: CaseRecord) => {
  await saveCase(c);
  useEditor.setState({ c: structuredClone(c), photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
};

describe('creating a page', () => {
  it('a device that cannot open its pictures builds nothing: no charge, no upload, a health check is asked for; with the pictures back it goes through', async () => {
    const c = aCase();
    await open(c);
    const photos = [{ id: 'ph1', caseId: c.id, blob: new Blob(['x'], { type: 'image/jpeg' }), thumb: new Blob(['y'], { type: 'image/jpeg' }) }] as unknown as PhotoRecord[];
    const asked: string[] = [];
    let stuck = true;
    bindHealth({ check: (r) => void asked.push(r), stuck: () => stuck });
    try {
      await expect(createOrUpdate(useEditor.getState().c!, base({ photos, photoIds: photos.map((p) => p.id) }))).rejects.toBeInstanceOf(PicturesUnreadableError);
      expect(charge).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
      expect(asked).toContain('guard');
      expect(useEditor.getState().c!.patientPageCharge).toBeUndefined();
      stuck = false;
      await createOrUpdate(useEditor.getState().c!, base());
      expect(sent.filter((r) => r.method === 'POST')).toHaveLength(1);
    } finally {
      bindHealth(null);
    }
  });

  it('uploads ONLY unreadable bytes: no page text, no chip, no name, no key', async () => {
    const c = aCase();
    await open(c);
    const r = await createOrUpdate(useEditor.getState().c!, base({ showName: true, say: { en: { 'f:mouth breather': 'My own words here' }, ar: {} } }));
    const posts = sent.filter((s) => s.method === 'POST');
    expect(posts).toHaveLength(1);
    const post = posts[0]!;
    expect(post.url).toContain('/patient-pages');
    expect(post.headers['Content-Type'] ?? post.headers['content-type']).toBe('application/octet-stream');
    const body = post.body!;
    // "CCS1" and then random-looking bytes
    expect([...body.slice(0, 4)]).toEqual([0x43, 0x43, 0x53, 0x31]);
    expect(body.length).toBeGreaterThan(1000);
    for (const secret of ['<html', 'Mouth breather', 'breathe through your mouth', TYPED, 'My own words here', NAME, 'Mona', 'Smile Clinic', 'Hassan', 'wa.me', 'Roth', 'front teeth', c.id, c.syncId ?? 'no-sync-id', 'Appliance', 'journey']) {
      expect(has(body, secret), secret).toBe(false);
    }
    // the key never travels: not in the address, not in a header
    for (const req of sent) {
      expect(req.url).not.toContain(r.page.key);
      expect(JSON.stringify(req.headers)).not.toContain(r.page.key);
      expect(req.url).not.toContain('#');
    }
    // the control: with the key the same bytes DO open into the page the patient will read
    const html = await decryptHtml(body, await importKey(r.page.key));
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(copyOf(html, 'en')).toContain('My own words here');
    // the Arabic copy is a copy of its own: the English wording is not on it
    expect(copyOf(html, 'ar')).not.toContain('My own words here');
    expect(copyOf(html, 'en')).toContain('Hello <bdi translate="no">Mona</bdi>');
  });

  it("never carries the patient's phone number: not in the bytes that are uploaded, not in the page they open into, not in any request", async () => {
    const c = aCase();
    c.patient.phone = '+201012345678';
    await open(c);
    const r = await createOrUpdate(useEditor.getState().c!, base({ showName: true }));
    const post = sent.find((s) => s.method === 'POST')!;
    for (const digits of ['201012345678', '01012345678', '1012345678', '+20101']) expect(has(post.body!, digits), digits).toBe(false);
    for (const req of sent) {
      expect(req.url).not.toContain('1012345678');
      expect(JSON.stringify(req.headers)).not.toContain('1012345678');
    }
    const html = await decryptHtml(post.body!, await importKey(r.page.key));
    expect(html).toContain('Hello <bdi translate="no">Mona</bdi>'); // the control: this IS the page, and it names the patient
    expect(html).not.toMatch(/1012345678|\+20101/);
    // it stays on the case itself (the device and the dentist's own Drive backup, like the name)
    expect((await getCase(c.id))!.patient.phone).toBe('+201012345678');
  });

  it('keeps the page on the case (open in the editor and saved), without making an undo step', async () => {
    const c = aCase();
    await open(c);
    const r = await createOrUpdate(useEditor.getState().c!, base());
    const live = useEditor.getState().c!;
    // `lang` and `say` are written for an older app version; this one reads `sayBy`
    expect(live.patientPage).toMatchObject({ id: ID1, key: r.page.key, lang: 'en', showName: false, photoIds: [], say: {}, sayBy: { en: {}, ar: {} } });
    expect(live.patientPage!.key).toHaveLength(43);
    expect(live.patientPage!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect((await getCase(c.id))!.patientPage).toEqual(live.patientPage);
    expect(useEditor.getState().past).toHaveLength(0);
    expect(track).toHaveBeenCalledWith('patient_page_create', 'ortho');
    expect(patientPageUrl('https://app.test/', ID1, r.page.key)).toBe(`https://app.test/p/${ID1}#${r.page.key}`);
  });

  it('an undo can never lose the page, and never switches a page that was switched off back on', async () => {
    await open(aCase());
    useEditor.getState().update((d) => void (d.casetype = 'Edited once'));
    await createOrUpdate(useEditor.getState().c!, base());
    useEditor.getState().undo();
    expect(useEditor.getState().c!.casetype).not.toBe('Edited once');
    expect(useEditor.getState().c!.patientPage?.id).toBe(ID1);
    useEditor.getState().redo();
    expect(useEditor.getState().c!.patientPage?.id).toBe(ID1);
    await stop(useEditor.getState().c!);
    useEditor.getState().undo();
    // The page stays on the case (its link is kept) and stays switched off.
    expect(useEditor.getState().c!.patientPage).toMatchObject({ id: ID1, stoppedAt: expect.any(Number) });
  });

  it('saves on a case that is not open in the editor', async () => {
    const c = aCase();
    await saveCase(c);
    await createOrUpdate(c, base());
    expect((await getCase(c.id))!.patientPage?.id).toBe(ID1);
  });

  it('says nothing about the specialty or the text in the usage count', async () => {
    await open(aCase());
    await createOrUpdate(useEditor.getState().c!, base());
    expect(track.mock.calls).toEqual([
      ['patient_page_free', 'ortho'],
      ['patient_page_create', 'ortho'],
    ]);
  });
});

describe('updating a page', () => {
  it('uploads a fresh encrypted copy over the SAME page with the SAME key', async () => {
    await open(aCase());
    const first = await createOrUpdate(useEditor.getState().c!, base());
    const firstBytes = sent.find((s) => s.method === 'POST')!.body!;
    const c2 = useEditor.getState().c!;
    writeJourney(c2, cycleMark(c2.journey, 'p:0', 'Extractions', 1));
    useEditor.getState().update((d) => void (d.journey = c2.journey));
    const second = await createOrUpdate(useEditor.getState().c!, base());
    const puts = sent.filter((s) => s.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]!.url).toContain(`/patient-pages/${ID1}`);
    expect(second.linkChanged).toBe(false);
    expect(second.page.id).toBe(first.page.id);
    expect(second.page.key).toBe(first.page.key);
    expect(second.page.createdAt).toBe(first.page.createdAt);
    expect(second.page.hash).not.toBe(first.page.hash);
    // a new iv every time: the same key never gives the same bytes
    expect(Buffer.from(puts[0]!.body!.slice(4, 16)).equals(Buffer.from(firstBytes.slice(4, 16)))).toBe(false);
    const html = await decryptHtml(puts[0]!.body!, await importKey(first.page.key));
    expect(html).toContain('1 of 2 steps done');
    expect(has(puts[0]!.body!, '<html')).toBe(false);
    expect(track).toHaveBeenLastCalledWith('patient_page_update', 'ortho');
  });

  it('makes a NEW page with a new link when the old one is gone, and says so', async () => {
    await open(aCase());
    const first = await createOrUpdate(useEditor.getState().c!, base());
    answer = (req) => (req.method === 'PUT' ? json({ error: { code: 'page_gone', message: 'gone' } }, 404) : json({ page: dto(ID2) }, 201));
    const second = await createOrUpdate(useEditor.getState().c!, base());
    expect(sent.map((s) => s.method)).toEqual(['POST', 'PUT', 'POST']);
    expect(second.linkChanged).toBe(true);
    expect(second.page.id).toBe(ID2);
    expect(second.page.key).not.toBe(first.page.key);
    expect(useEditor.getState().c!.patientPage!.id).toBe(ID2);
  });

  it('keeps everything when the limit is reached or the server cannot be reached', async () => {
    await open(aCase());
    answer = () => json({ error: { code: 'patient_page_limit', message: 'limit' } }, 429);
    await expect(createOrUpdate(useEditor.getState().c!, base())).rejects.toMatchObject({ reason: 'limit' });
    await expect(createOrUpdate(useEditor.getState().c!, base())).rejects.toBeInstanceOf(PatientPageError);
    answer = () => json({ error: { code: 'page_too_large', message: 'big' } }, 413);
    await expect(createOrUpdate(useEditor.getState().c!, base())).rejects.toMatchObject({ reason: 'too_large' });
    expect(useEditor.getState().c!.patientPage).toBeUndefined();
  });

  it('updateFromSaved sends again with the settings the page already has', async () => {
    await open(aCase());
    await createOrUpdate(useEditor.getState().c!, base({ say: { en: { 'f:mouth breather': 'Mine' }, ar: { 'f:mouth breather': 'لي' } } }));
    const again = await updateFromSaved(useEditor.getState().c!);
    expect(again.page).toMatchObject({ lang: 'en', say: { 'f:mouth breather': 'Mine' }, sayBy: { en: { 'f:mouth breather': 'Mine' }, ar: { 'f:mouth breather': 'لي' } } });
    const html = await decryptHtml(sent.at(-1)!.body!, await importKey(again.page.key));
    expect(copyOf(html, 'en')).toContain('Mine');
    expect(copyOf(html, 'ar')).toContain('لي');
    expect(sent.at(-1)!.method).toBe('PUT');
  });
});

describe('the page that keeps itself up to date', () => {
  it('is on for every page, old and new, and the switch is stored only when it is off', async () => {
    await open(aCase());
    const r = await createOrUpdate(useEditor.getState().c!, base());
    expect(r.page.auto).toBeUndefined();
    await commitPatientPage(useEditor.getState().c!.id, { ...r.page, auto: false });
    expect(useEditor.getState().c!.patientPage!.auto).toBe(false);
    // "Update the page" (and the update of a page that sends itself) keep the choice
    const again = await createOrUpdate(useEditor.getState().c!, base());
    expect(again.page.auto).toBe(false);
    expect((await getCase(useEditor.getState().c!.id))!.patientPage!.auto).toBe(false);
    // switched on again: nothing is stored
    await commitPatientPage(useEditor.getState().c!.id, { ...again.page, auto: undefined } as never);
    const on = await createOrUpdate(useEditor.getState().c!, base());
    expect(on.page.auto).toBeUndefined();
  });

  it('updates the same page under the same link and the same key, and costs nothing', async () => {
    await open(aCase());
    const first = await createOrUpdate(useEditor.getState().c!, base());
    charge.mockClear();
    const out = await updateFromSaved(useEditor.getState().c!, { onlyUpdate: true });
    expect(out.linkChanged).toBe(false);
    expect(out.page.id).toBe(first.page.id);
    expect(out.page.key).toBe(first.page.key);
    expect(sent.at(-1)!.method).toBe('PUT');
    expect(charge).not.toHaveBeenCalled();
  });

  it('never makes a page: a case with none is refused before anything is built, charged or uploaded', async () => {
    const c = aCase();
    c.patientPage = { id: ID1, key: 'A'.repeat(43), lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'x' };
    await open(c);
    const live = { ...useEditor.getState().c! };
    delete live.patientPage;
    await expect(createOrUpdate(live, { ...base(), onlyUpdate: true })).rejects.toMatchObject({ reason: 'gone' });
    expect(sent).toEqual([]);
    expect(charge).not.toHaveBeenCalled();
  });

  it('never gives the patient a NEW link behind the dentist’s back: a page the server no longer has is left as it is', async () => {
    await open(aCase());
    const first = await createOrUpdate(useEditor.getState().c!, base());
    sent.length = 0;
    answer = (req) => (req.method === 'PUT' ? json({ error: { code: 'page_gone', message: 'gone' } }, 404) : json({ page: dto(ID2) }, 201));
    await expect(updateFromSaved(useEditor.getState().c!, { onlyUpdate: true })).rejects.toMatchObject({ reason: 'gone' });
    expect(sent.map((s) => s.method)).toEqual(['PUT']);
    expect(useEditor.getState().c!.patientPage!.id).toBe(first.page.id);
    expect(useEditor.getState().c!.patientPage!.key).toBe(first.page.key);
  });

  it('two uploads of one case never overlap (the page’s turn is shared with the automatic update)', async () => {
    await open(aCase());
    await createOrUpdate(useEditor.getState().c!, base());
    let running = 0;
    let most = 0;
    // The stand-in server takes a moment over every upload, so two uploads that overlapped would show.
    const fetchSpy = globalThis.fetch as unknown as MockInstance;
    const inner = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (init.method === 'PUT') {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 40));
        running--;
      }
      return inner(url, init);
    });
    answer = (req) => (req.method === 'PUT' ? json({ page: dto(ID1) }) : json({ ok: true }));
    await Promise.all([createOrUpdate(useEditor.getState().c!, base()), updateFromSaved(useEditor.getState().c!, { onlyUpdate: true })]);
    expect(sent.filter((s) => s.method === 'PUT')).toHaveLength(2);
    expect(most).toBe(1);
  });
});

describe('the specialists switch', () => {
  const withOwner = () => {
    const c = aCase();
    c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Khaled'));
    return c;
  };
  const putHtml = async () => decryptHtml(sent.filter((s) => s.method === 'POST' || s.method === 'PUT').at(-1)!.body!, await importKey(useEditor.getState().c!.patientPage!.key));

  it('is stored on the case only when it is on, and the names are on the page only then', async () => {
    await open(withOwner());
    const off = await createOrUpdate(useEditor.getState().c!, base());
    expect('specialists' in off.page).toBe(false);
    expect(await putHtml()).not.toContain('Khaled');
    const on = await createOrUpdate(useEditor.getState().c!, base({ showSpecialists: true }));
    expect(on.page.specialists).toBe(true);
    expect(await putHtml()).toContain('Khaled');
    expect(on.page.hash).not.toBe(off.page.hash);
    const off2 = await createOrUpdate(useEditor.getState().c!, base({ showSpecialists: false }));
    expect('specialists' in off2.page).toBe(false);
  });

  it('is kept by "Update the page" and by the check for changes', async () => {
    await open(withOwner());
    await createOrUpdate(useEditor.getState().c!, base({ showSpecialists: true }));
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    const again = await updateFromSaved(useEditor.getState().c!);
    expect(again.page.specialists).toBe(true);
    expect(await putHtml()).toContain('Khaled');
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
  });

  it('counts as off for a page saved before the switch existed: its next update takes the names away', async () => {
    await open(withOwner());
    // a page made when the names were always shown: its fingerprint is that of the content with the owner in it
    const first = await createOrUpdate(useEditor.getState().c!, base({ showSpecialists: true }));
    const { specialists: _old, ...oldPage } = first.page;
    void _old;
    useEditor.getState().update((d) => void (d.patientPage = oldPage));
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(true);
    const again = await updateFromSaved(useEditor.getState().c!);
    expect('specialists' in again.page).toBe(false);
    expect(await putHtml()).not.toContain('Khaled');
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
  });
});

describe('the treatment team switch', () => {
  const TEAM = 'CCCCCCCCCCCCCCCC';
  const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
  const person = (id: string, name: string, role: 'lead' | 'contributor' | 'viewer', stageGrant: string | null = null) => ({ userId: id, name, specialty: null, role, stageGrant, joinedAt: 1, removedAt: null });
  const shared = async () => {
    forgetImportedKeys();
    const c = aCase();
    c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
    c.team = { id: TEAM, key: KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
    await open(c);
    const k = await importTeamKey(KEY);
    const roster = [person('u-lead', 'Hassan Ali', 'lead'), person('u-mona', 'Mona Fathy', 'contributor', await sealJsonText({ stageIds: ['p:1'] }, k))];
    await putCaseRow({ id: TEAM, role: 'lead', roster });
    return roster;
  };
  const putHtml = async () => decryptHtml(sent.filter((s) => s.method === 'POST' || s.method === 'PUT').at(-1)!.body!, await importKey(useEditor.getState().c!.patientPage!.key));

  it('is stored only when it is on; the team is on the page only then, and the fingerprint tells them apart', async () => {
    await shared();
    const off = await createOrUpdate(useEditor.getState().c!, base());
    expect('team' in off.page).toBe(false);
    expect(await putHtml()).not.toContain('Mona Fathy');
    const on = await createOrUpdate(useEditor.getState().c!, base({ showTeam: true }));
    expect(on.page.team).toBe(true);
    const html = await putHtml();
    expect(html).toContain('Your treatment team');
    expect(html).toContain('Dr Mona Fathy');
    expect(html).not.toContain('<script');
    expect(on.page.hash).not.toBe(off.page.hash);
  });

  it('is kept by "Update the page", and a colleague who joins (or changes) makes the page "not sent yet"', async () => {
    const roster = await shared();
    await createOrUpdate(useEditor.getState().c!, base({ showTeam: true }));
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    const again = await updateFromSaved(useEditor.getState().c!);
    expect(again.page.team).toBe(true);
    expect(await putHtml()).toContain('Dr Mona Fathy');
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    // a new colleague on the case: the page the patient reads is out of date
    await putCaseRow({ id: TEAM, role: 'lead', roster: [...roster, person('u-omar', 'Omar Khaled', 'viewer')] });
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(true);
    const third = await updateFromSaved(useEditor.getState().c!);
    expect(await putHtml()).toContain('Dr Omar Khaled');
    expect(third.page.team).toBe(true);
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
  });

  it('a page made without it is not changed by a team joining the case', async () => {
    const roster = await shared();
    await createOrUpdate(useEditor.getState().c!, base());
    await putCaseRow({ id: TEAM, role: 'lead', roster: [...roster, person('u-omar', 'Omar Khaled', 'viewer')] });
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
  });

  it('with no roster on this device the page is simply made without a team section (never an error)', async () => {
    await shared();
    await putCaseRow({ id: TEAM, role: 'lead' });
    const r = await createOrUpdate(useEditor.getState().c!, base({ showTeam: true }));
    expect(r.page.team).toBe(true);
    expect(await putHtml()).not.toContain('Your treatment team');
  });
});

describe('the plan rows that left the page', () => {
  it("forgets the dentist's wording of a plan row on the next save, and keeps every other wording", async () => {
    await open(aCase());
    const say = { 'pg:appliance': 'The braces', 'p:appliance|roth': 'Roth braces', 'f:mouth breather': 'My own words here', 't:p:0': 'Start', 's:p:0|extractions': 'Take teeth out' };
    const r = await createOrUpdate(useEditor.getState().c!, base({ say: { en: say, ar: say } }));
    const kept = { 'f:mouth breather': 'My own words here', 't:p:0': 'Start', 's:p:0|extractions': 'Take teeth out' };
    expect(r.page.say).toEqual(kept);
    expect(r.page.sayBy).toEqual({ en: kept, ar: kept });
    expect(useEditor.getState().c!.patientPage!.say).toEqual(r.page.say);
  });

  it('tidies the words of each language on their own: empty edits go, and a line reworded in one language is not reworded in the other', async () => {
    await open(aCase());
    const r = await createOrUpdate(useEditor.getState().c!, base({ say: { en: { 'f:mouth breather': '  Breathes   by mouth ', 't:p:0': '   ' }, ar: { 'f:mouth breather': 'يتنفس من الفم' } } }));
    expect(r.page.sayBy).toEqual({ en: { 'f:mouth breather': 'Breathes by mouth' }, ar: { 'f:mouth breather': 'يتنفس من الفم' } });
    expect(r.page.say).toEqual({ 'f:mouth breather': 'Breathes by mouth' });
  });
});

describe('a page made before the patient could switch the language', () => {
  /** The fingerprint the old model gave a page: one language's content, hashed like this. */
  const oldHashOf = async (c: CaseRecord, lang: 'en' | 'ar', say: Record<string, string>) => {
    const both = contentFor(c, getSpecialty(c.specialty), await loadPageWording(c), { photoIds: [], showName: false, say: lang === 'en' ? { en: say, ar: {} } : { en: {}, ar: say } }, [], pageBrand());
    const one = both[lang];
    return sha256Hex(JSON.stringify({ ...one, clinic: { ...one.clinic, logo: one.clinic.logo ? one.clinic.logo.length : 0 } }));
  };
  const asOldRecord = (c: CaseRecord, lang: 'en' | 'ar', say: Record<string, string>, hash: string) => {
    const { sayBy: _gone, ...rest } = c.patientPage!;
    void _gone;
    return { ...rest, lang, say, hash };
  };

  it('shows "changed" once (its fingerprint was of one language), and not again after the update', async () => {
    const c = aCase();
    await open(c);
    const first = await createOrUpdate(useEditor.getState().c!, base());
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    const oldHash = await oldHashOf(useEditor.getState().c!, 'ar', {});
    expect(oldHash).not.toBe(first.page.hash);
    useEditor.getState().update((d) => void (d.patientPage = asOldRecord(d, 'ar', {}, oldHash)));
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(true);
    // checking again does not change anything: it is still "changed" until the dentist updates
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(true);
    const again = await updateFromSaved(useEditor.getState().c!);
    expect(again.page.hash).toBe(first.page.hash);
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    // and the record is the new shape from then on
    expect(again.page).toMatchObject({ lang: 'en', sayBy: { en: {}, ar: {} } });
  });

  it('puts the old wording into the language the page was written in, and keeps it there', async () => {
    const c = aCase();
    await open(c);
    await createOrUpdate(useEditor.getState().c!, base());
    const arabic = { 'f:mouth breather': 'تنفس من الفم' };
    const oldHash = await oldHashOf(useEditor.getState().c!, 'ar', arabic);
    useEditor.getState().update((d) => void (d.patientPage = asOldRecord(d, 'ar', arabic, oldHash)));
    // the old record is up to date as far as it knew, but its page is one language: the new page says more
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(true);
    const again = await updateFromSaved(useEditor.getState().c!);
    expect(again.page.sayBy).toEqual({ en: {}, ar: arabic });
    expect(again.page.say).toEqual({});
    const html = await decryptHtml(sent.at(-1)!.body!, await importKey(again.page.key));
    expect(copyOf(html, 'ar')).toContain('تنفس من الفم');
    expect(copyOf(html, 'en')).not.toContain('تنفس من الفم');
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    // an English old page keeps its wording in English
    const enOld = { 'f:mouth breather': 'Old English words' };
    const enHash = await oldHashOf(useEditor.getState().c!, 'en', enOld);
    useEditor.getState().update((d) => void (d.patientPage = asOldRecord(d, 'en', enOld, enHash)));
    const second = await updateFromSaved(useEditor.getState().c!);
    expect(second.page.sayBy).toEqual({ en: enOld, ar: {} });
    expect(second.page.say).toEqual(enOld);
  });

  it('reads the saved choices of a page the same way the dialog does', () => {
    const page = { id: ID1, key: 'k'.repeat(43), lang: 'ar' as const, photoIds: ['p1'], showName: true, say: { 'f:x': 'س' }, createdAt: 1, updatedAt: 2, hash: '' };
    expect(savedChoices(page)).toEqual({ photoIds: ['p1'], showName: true, say: { en: {}, ar: { 'f:x': 'س' } } });
    expect(savedChoices({ ...page, sayBy: { en: { 'f:x': 'x' } }, teeth: false, specialists: true, team: true })).toEqual({ photoIds: ['p1'], showName: true, say: { en: { 'f:x': 'x' }, ar: {} }, teeth: false, showSpecialists: true, showTeam: true });
  });
});

describe('knowing that something changed', () => {
  it('is false right after sending, true after a step is done, false after sending again', async () => {
    await open(aCase());
    await createOrUpdate(useEditor.getState().c!, base());
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, 'p:0', 'Extractions', 5)));
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(true);
    await createOrUpdate(useEditor.getState().c!, base());
    expect(await needsUpdate(useEditor.getState().c!, [])).toBe(false);
  });

  it('is false for a case with no page', async () => {
    expect(await needsUpdate(aCase(), [])).toBe(false);
  });

  it('knows when a page works until, and whether it is still live', () => {
    const page = { updatedAt: Date.UTC(2026, 0, 1) };
    expect(pageEndsAt(page)).toBe(Date.UTC(2026, 3, 1));
    expect(isLive(page, Date.UTC(2026, 2, 31))).toBe(true);
    expect(isLive(page, Date.UTC(2026, 3, 2))).toBe(false);
    expect(isLive(undefined)).toBe(false);
  });
});

describe('stopping a page', () => {
  it('asks the server to stop it, then keeps the page (same id, same key) on the case marked as switched off', async () => {
    await open(aCase());
    const made = await createOrUpdate(useEditor.getState().c!, base());
    await stop(useEditor.getState().c!);
    const del = sent.at(-1)!;
    expect(del.method).toBe('DELETE');
    expect(del.url).toContain(`/patient-pages/${ID1}`);
    const kept = useEditor.getState().c!.patientPage!;
    expect(kept).toMatchObject({ id: ID1, key: made.page.key, hash: made.page.hash });
    expect(kept.stoppedAt).toBeGreaterThan(0);
    expect(isLive(kept)).toBe(false);
    expect((await getCase(useEditor.getState().c!.id))!.patientPage).toEqual(kept);
    expect(track).toHaveBeenLastCalledWith('patient_page_stop', 'ortho');
  });

  it('keeps the page when the server cannot be reached (nothing is lost)', async () => {
    await open(aCase());
    await createOrUpdate(useEditor.getState().c!, base());
    answer = () => {
      throw new TypeError('network down');
    };
    await expect(stop(useEditor.getState().c!)).rejects.toBeTruthy();
    expect(useEditor.getState().c!.patientPage?.id).toBe(ID1);
  });

  it('commitPatientPage(undefined) on a case that is not open removes it', async () => {
    const c = aCase();
    await saveCase(c);
    await commitPatientPage(c.id, { id: ID1, key: 'A'.repeat(43), lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 1, hash: '' });
    expect((await getCase(c.id))!.patientPage?.id).toBe(ID1);
    await commitPatientPage(c.id, undefined);
    expect((await getCase(c.id))!.patientPage).toBeUndefined();
  });
});

describe('the specialty', () => {
  it('is resolved for the case', () => {
    expect(getSpecialty(aCase().specialty).id).toBe('ortho');
  });
});

describe('what a page costs (once per case)', () => {
  const CASE_REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
  const withSync = (c: CaseRecord): CaseRecord => ({ ...c, syncId: CASE_REF });

  it('the FIRST page of a case asks for the charge once, sends the case id only as the proof handle, and remembers that it was paid', async () => {
    const c = withSync(aCase());
    await open(c);
    const r = await createOrUpdate(useEditor.getState().c!, base());
    expect(charge).toHaveBeenCalledTimes(1);
    expect(charge).toHaveBeenCalledWith({ caseRef: CASE_REF, cycle: 1, reason: 'first', kind: 'patient_page' });
    expect(applyLicence).toHaveBeenCalledWith('fresh');
    const post = sent.find((s) => s.method === 'POST')!;
    expect(post.headers['x-charge-for']).toBe(CASE_REF);
    // The remembered charge: a time, no money; kept on the case, saved, and not an undo step.
    expect(useEditor.getState().c!.patientPageCharge).toEqual({ chargedAt: 1_800_000_000_000 });
    expect((await getCase(c.id))!.patientPageCharge).toEqual({ chargedAt: 1_800_000_000_000 });
    expect(useEditor.getState().past).toHaveLength(0);
    expect(JSON.stringify(useEditor.getState().c!.patientPageCharge)).not.toMatch(/price|source|wallet|credit/i);
    expect(r.page.id).toBe(ID1);
    expect(tracked()).toEqual(['patient_page_free', 'patient_page_create']);
  });

  it('a page that cost a case from the plan counts as "charged", a free one as "free"', async () => {
    await open(withSync(aCase()));
    charge.mockResolvedValue(chargeAnswer({ source: 'plan' }));
    await createOrUpdate(useEditor.getState().c!, base());
    expect(tracked()).toEqual(['patient_page_charged', 'patient_page_create']);
  });

  it('updating is free: no charge, no matter how often', async () => {
    await open(withSync(aCase()));
    await createOrUpdate(useEditor.getState().c!, base());
    await createOrUpdate(useEditor.getState().c!, base());
    await createOrUpdate(useEditor.getState().c!, base());
    expect(charge).toHaveBeenCalledTimes(1);
    expect(sent.map((s) => s.method)).toEqual(['POST', 'PUT', 'PUT']);
  });

  it('switching the page off and on again for the SAME case is free: nothing is asked, no second page is made, the same link comes back', async () => {
    await open(withSync(aCase()));
    const first = await createOrUpdate(useEditor.getState().c!, base());
    await stop(useEditor.getState().c!);
    expect(useEditor.getState().c!.patientPage!.stoppedAt).toBeGreaterThan(0);
    expect(useEditor.getState().c!.patientPageCharge).toEqual({ chargedAt: 1_800_000_000_000 });
    const back = await createOrUpdate(useEditor.getState().c!, base());
    expect(charge).toHaveBeenCalledTimes(1);
    expect(sent.filter((s) => s.method === 'POST')).toHaveLength(1);
    expect(back.page).toMatchObject({ id: first.page.id, key: first.page.key });
    expect(back.page.stoppedAt).toBeUndefined();
    expect(back.linkChanged).toBe(false);
  });

  it('the page gone on the server (a new page is made) is free too', async () => {
    await open(withSync(aCase()));
    await createOrUpdate(useEditor.getState().c!, base());
    answer = (req) => (req.method === 'PUT' ? json({ error: { code: 'page_gone', message: 'gone' } }, 404) : json({ page: dto(ID2) }, 201));
    const second = await createOrUpdate(useEditor.getState().c!, base());
    expect(second.linkChanged).toBe(true);
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('a copy of the case is a new case: it carries neither the page nor the memory of the charge, and pays for its own page', async () => {
    await open(withSync(aCase()));
    await createOrUpdate(useEditor.getState().c!, base());
    const { duplicateCase } = await import('@/features/cases/repo');
    const copyId = await duplicateCase(useEditor.getState().c!.id, false);
    const copy = (await getCase(copyId!))!;
    expect(copy.patientPage).toBeUndefined();
    expect(copy.patientPageCharge).toBeUndefined();
  });

  it('an undo can never make a paid page look unpaid', async () => {
    await open(withSync(aCase()));
    useEditor.getState().update((d) => void (d.casetype = 'Edited once'));
    await createOrUpdate(useEditor.getState().c!, base());
    useEditor.getState().undo();
    expect(useEditor.getState().c!.patientPageCharge?.chargedAt).toBe(1_800_000_000_000);
  });

  it('a retry after the server already charged (another device, a lost answer) takes nothing twice and still makes the page', async () => {
    await open(withSync(aCase()));
    charge.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await expect(createOrUpdate(useEditor.getState().c!, base())).rejects.toBeInstanceOf(PatientPageChargeError);
    charge.mockResolvedValueOnce(chargeAnswer({ alreadyCharged: true, source: 'plan' }));
    await createOrUpdate(useEditor.getState().c!, base());
    expect(charge).toHaveBeenCalledTimes(2);
    expect(tracked()).toEqual(['patient_page_create']);
    expect(useEditor.getState().c!.patientPageCharge?.chargedAt).toBe(1_800_000_000_000);
  });

  it('offline: the first page is refused before anything is encrypted or uploaded, and nothing is remembered', async () => {
    await open(withSync(aCase()));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    charge.mockClear();
    const failure = await createOrUpdate(useEditor.getState().c!, base()).catch((e) => e);
    expect(failure).toBeInstanceOf(PatientPageChargeError);
    expect(failure.why).toBe('offline');
    expect(charge).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(useEditor.getState().c!.patientPage).toBeUndefined();
    expect(useEditor.getState().c!.patientPageCharge).toBeUndefined();
  });

  it('nothing left to pay with: no page, no upload, and the service says which stop it is (the dialog shows the recharge choice, no second pop-up)', async () => {
    await open(withSync(aCase()));
    charge.mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'trial_exhausted', canTopUp: 'true' }));
    const failure = await createOrUpdate(useEditor.getState().c!, base()).catch((e) => e);
    expect(failure).toMatchObject({ name: 'PatientPageChargeError', why: 'no_allowance', reason: 'trial_exhausted' });
    expect(sent).toEqual([]);
    expect(useEditor.getState().c!.patientPageCharge).toBeUndefined();
    const { useQuotaDialog } = await import('@/features/sync/quotaDialogState');
    expect(useQuotaDialog.getState().reason).toBeNull();
  });

  it('any other refusal (a suspended account) is an error, nothing is uploaded', async () => {
    await open(withSync(aCase()));
    charge.mockRejectedValue(new ApiError(403, 'account_suspended'));
    const failure = await createOrUpdate(useEditor.getState().c!, base()).catch((e) => e);
    expect(failure).toMatchObject({ why: 'error' });
    expect(sent).toEqual([]);
  });

  it('a server that has no charge for a case this device thought paid is asked again once, with force, and then the page is made', async () => {
    const c = withSync(aCase());
    c.patientPageCharge = { chargedAt: 5 };
    await open(c);
    let posts = 0;
    answer = (req) => (req.method === 'POST' && posts++ === 0 ? json({ error: { code: 'patient_page_unpaid', message: 'x' } }, 402) : json({ page: dto(ID1) }, 201));
    const r = await createOrUpdate(useEditor.getState().c!, base());
    expect(r.page.id).toBe(ID1);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(sent.filter((s) => s.method === 'POST')).toHaveLength(2);
    expect(useEditor.getState().c!.patientPageCharge?.chargedAt).toBe(1_800_000_000_000);
  });

  describe('pages made before pages cost a case', () => {
    const legacyCase = (): CaseRecord => {
      const c = withSync(aCase());
      c.patientPage = { id: ID1, key: 'k'.repeat(43), lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: '' };
      return c;
    };

    it('an update of an old page asks for nothing and stores nothing about money', async () => {
      const c = legacyCase();
      // a real key for the old page, so the same key can be reused
      const { generateKey } = await import('@/features/share/crypto');
      c.patientPage!.key = (await generateKey()).keyB64;
      await open(c);
      await createOrUpdate(useEditor.getState().c!, base());
      expect(charge).not.toHaveBeenCalled();
      expect(sent.map((s) => s.method)).toEqual(['PUT']);
      expect(useEditor.getState().c!.patientPageCharge).toBeUndefined();
    });

    it('stopping an old page remembers "legacy"; switching it on again is a plain update of the same page (nothing is charged or swapped)', async () => {
      const c = legacyCase();
      const { generateKey } = await import('@/features/share/crypto');
      c.patientPage!.key = (await generateKey()).keyB64;
      await open(c);
      await stop(useEditor.getState().c!);
      expect(useEditor.getState().c!.patientPageCharge).toEqual({ legacy: true });
      await createOrUpdate(useEditor.getState().c!, base());
      expect(charge).not.toHaveBeenCalled();
      expect(sent.map((s) => s.method)).toEqual(['DELETE', 'PUT']);
      expect(tracked()).toEqual(['patient_page_stop', 'patient_page_update']);
    });

    it('an old page the server no longer has is made again with the legacy flag too', async () => {
      const c = legacyCase();
      const { generateKey } = await import('@/features/share/crypto');
      c.patientPage!.key = (await generateKey()).keyB64;
      await open(c);
      answer = (req) => (req.method === 'PUT' ? json({ error: { code: 'page_gone', message: 'gone' } }, 404) : json({ page: dto(ID2) }, 201));
      charge.mockResolvedValue(chargeAnswer({ source: 'grandfathered' }));
      const r = await createOrUpdate(useEditor.getState().c!, base());
      expect(r.linkChanged).toBe(true);
      expect(charge).toHaveBeenCalledWith({ caseRef: CASE_REF, cycle: 1, reason: 'first', kind: 'patient_page', legacy: true });
    });
  });
});

describe('the card a chat app shows for the page (CLAUDE.md rule 7, the eighth stated exception)', () => {
  it('is sent with the page, in the case\'s language, and carries the dentist\'s words but never the patient\'s name, surname or phone while the name switch is off', async () => {
    const c = aCase();
    c.patient.phone = '+201012345678';
    c.doctor = 'Yousef Samy Abbas';
    await open(c);
    await createOrUpdate(useEditor.getState().c!, base({ showName: false }));
    expect(previews).toHaveLength(1);
    expect(previews[0]!.method).toBe('PUT');
    expect(previews[0]!.url).toContain(`/patient-pages/${ID1}/preview`);
    const body = JSON.parse(previews[0]!.text!) as Record<string, string>;
    expect(body).toMatchObject({ title: 'Your treatment journey · Dr. Yousef Samy Abbas', description: 'Follow your progress, next visit and tips. A private link made for you.', ribbon: 'Your treatment journey', by: 'Dr. Yousef Samy Abbas', lang: 'en', card: 'ortho' });
    const all = previews[0]!.text!;
    for (const secret of ['Mona', 'Hassan', 'Ali', NAME, '1012345678', 'front teeth', TYPED, 'Roth']) expect(all, secret).not.toContain(secret);
    // no canvas in this place: the words go alone and the picture the page has stays
    expect('image' in body).toBe(false);
  });

  it('names the patient by FIRST name only when the name switch is on', async () => {
    const c = aCase();
    c.doctor = 'Yousef Samy Abbas';
    await open(c);
    await createOrUpdate(useEditor.getState().c!, base({ showName: true }));
    const body = JSON.parse(previews[0]!.text!) as Record<string, string>;
    expect(body.ribbon).toBe('Mona · Your treatment journey');
    expect(previews[0]!.text!).not.toContain('Hassan');
    expect(previews[0]!.text!).not.toContain('Ali');
  });

  it('an update sends it again; a server that refuses or is offline never fails the page', async () => {
    const c = aCase();
    await open(c);
    await createOrUpdate(useEditor.getState().c!, base());
    await createOrUpdate(useEditor.getState().c!, base());
    expect(previews).toHaveLength(2);
    expect(previews[1]!.url).toContain(`/patient-pages/${ID1}/preview`);
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => (/\/preview$/.test(String(url)) ? Promise.reject(new TypeError('offline')) : (original as typeof fetch)(url, init))));
    const r = await createOrUpdate(useEditor.getState().c!, base());
    expect(r.page.id).toBe(ID1); // the page was updated all the same
  });

  it('follows the case language: an Arabic case gets an Arabic card', async () => {
    const c = aCase();
    c.output.lang = 'ar';
    c.doctor = 'يوسف سامي عباس';
    await open(c);
    await createOrUpdate(useEditor.getState().c!, base());
    const body = JSON.parse(previews[0]!.text!) as Record<string, string>;
    expect(body.lang).toBe('ar');
    expect(body.title).toBe('رحلة علاجك · د. يوسف سامي عباس');
  });
});
