import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { getSpecialty, useEditor } from '@/app/stores';
import { setAccessToken } from '@/features/auth/api';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cycleMark, writeJourney } from '@/features/cases/journey';
import { getCase, saveCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { decryptHtml, importKey } from '@/features/share/crypto';
import { PatientPageError } from './api';
import { commitPatientPage, createOrUpdate, isLive, needsUpdate, patientPageUrl, pageEndsAt, stop, updateFromSaved } from './service';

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
}
let sent: Sent[] = [];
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
const dto = (id: string) => ({ id, createdAt: 1, updatedAt: 2, endsAt: 3, size: 4, openCount: 0, lastOpenedAt: null });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  userId = `pp-service-${++n}`;
  await openUserDb(userId);
  sent = [];
  track.mockClear();
  setAccessToken('pass');
  let created = 0;
  answer = (req) => (req.method === 'POST' ? json({ page: dto(created++ ? ID2 : ID1) }, 201) : req.method === 'PUT' ? json({ page: dto(ID1) }) : json({ ok: true }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body instanceof Blob ? await readBytes(init.body) : null;
      const req: Sent = { method: init.method ?? 'GET', url: String(url), headers: { ...(init.headers as Record<string, string>) }, body };
      sent.push(req);
      return answer(req);
    }),
  );
});
afterEach(async () => {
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
const base = (over: object = {}) => ({ lang: 'en' as const, photoIds: [], showName: false, say: {}, photos: [], ...over });
const has = (haystack: Uint8Array, needle: string) => Buffer.from(haystack).includes(Buffer.from(needle, 'utf8'));
const open = async (c: CaseRecord) => {
  await saveCase(c);
  useEditor.setState({ c: structuredClone(c), photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
};

describe('creating a page', () => {
  it('uploads ONLY unreadable bytes: no page text, no chip, no name, no key', async () => {
    const c = aCase();
    await open(c);
    const r = await createOrUpdate(useEditor.getState().c!, base({ showName: true, say: { 'f:mouth breather': 'My own words here' } }));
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
    expect(html).toContain('My own words here');
    expect(html).toContain('Hello Mona');
  });

  it('keeps the page on the case (open in the editor and saved), without making an undo step', async () => {
    const c = aCase();
    await open(c);
    const r = await createOrUpdate(useEditor.getState().c!, base({ lang: 'ar' }));
    const live = useEditor.getState().c!;
    expect(live.patientPage).toMatchObject({ id: ID1, key: r.page.key, lang: 'ar', showName: false, photoIds: [], say: {} });
    expect(live.patientPage!.key).toHaveLength(43);
    expect(live.patientPage!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect((await getCase(c.id))!.patientPage).toEqual(live.patientPage);
    expect(useEditor.getState().past).toHaveLength(0);
    expect(track).toHaveBeenCalledWith('patient_page_create', 'ortho');
    expect(patientPageUrl('https://app.test/', ID1, r.page.key)).toBe(`https://app.test/p/${ID1}#${r.page.key}`);
  });

  it('an undo can never lose the page, and never brings back a stopped one', async () => {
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
    expect(useEditor.getState().c!.patientPage).toBeUndefined();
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
    expect(track.mock.calls).toEqual([['patient_page_create', 'ortho']]);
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
    await createOrUpdate(useEditor.getState().c!, base({ lang: 'ar', say: { 'f:mouth breather': 'Mine' } }));
    const again = await updateFromSaved(useEditor.getState().c!);
    expect(again.page).toMatchObject({ lang: 'ar', say: { 'f:mouth breather': 'Mine' } });
    expect(sent.at(-1)!.method).toBe('PUT');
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
  it('asks the server to stop it, then takes it off the case', async () => {
    await open(aCase());
    await createOrUpdate(useEditor.getState().c!, base());
    await stop(useEditor.getState().c!);
    const del = sent.at(-1)!;
    expect(del.method).toBe('DELETE');
    expect(del.url).toContain(`/patient-pages/${ID1}`);
    expect(useEditor.getState().c!.patientPage).toBeUndefined();
    expect((await getCase(useEditor.getState().c!.id))!.patientPage).toBeUndefined();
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
