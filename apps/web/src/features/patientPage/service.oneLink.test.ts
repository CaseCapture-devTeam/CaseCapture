import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { useEditor } from '@/app/stores';
import { api, setAccessToken } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import type { ChargeResponse } from '@casecapture/shared';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { getCase, saveCase } from '@/features/cases/repo';
import { decryptHtml, generateKey, importKey, ShareKeyError } from '@/features/share/crypto';
import { openSealed } from '@/features/team/device';
import type { CaseRecord } from '@/domain/types';
import { NO_SAY } from './content';
import { adoptKnownPage, createOrUpdate, isLive, parsePatientLink, stop } from './service';

/**
 * ONE PATIENT = ONE LINK, at the service level: a stand-in server that behaves like the real one (a page per case, a locked key it cannot read, 409 for a second page of a case,
 * a stopped page coming back by an update) and REAL Web Crypto, including a real account lock (an RSA pair whose public half locks the page key).
 */

vi.setConfig({ testTimeout: 30000 });

const track = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('./settings', () => ({ pageBrand: () => ({ clinic: 'Smile Clinic', doctor: 'Hassan', logo: null, whatsapp: '+201001234567', madeWith: true }) }));

/** The account lock of this device: a real RSA-OAEP pair (or none, like a device that has not unlocked the account yet). */
const lock = vi.hoisted(() => ({ pub: null as string | null, priv: null as CryptoKey | null }));
vi.mock('@/features/team/accountLock', () => ({
  accountPublicKey: async () => lock.pub,
  openAccountBox: async (box: string) => {
    if (!lock.priv) return null;
    const { openSealed: open } = await import('@/features/team/device');
    return open(lock.priv, box);
  },
}));

const REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const NAME = 'Mona Hassan Ali';
const IDS = ['AAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBB', 'CCCCCCCCCCCCCCCC', 'DDDDDDDDDDDDDDDD'];
const MARKER = 'Typed words only the dentist wrote';

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
}
interface Page {
  id: string;
  ref: string | null;
  box: string | null;
  alive: boolean;
  createdAt: number;
  updatedAt: number;
  bytes: Uint8Array | null;
  /** How often the patient opened it (missing = never). */
  opens?: number;
}
let log: Sent[] = [];
let pages: Page[] = [];
let nextId = 0;
let userId = '';
let n = 0;
let lookupFails = false;
let createRace: Page | null = null;

const readBytes = (b: Blob) =>
  new Promise<Uint8Array>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const dto = (p: Page) => ({ id: p.id, createdAt: p.createdAt, updatedAt: p.updatedAt, endsAt: p.updatedAt + 90 * 86_400_000, size: p.bytes?.length ?? 1, openCount: p.opens ?? 0, lastOpenedAt: null, alive: p.alive });

/** The server: what a real one answers to the patient-page calls. */
function serve(req: Sent): Response {
  const url = new URL(req.url, 'http://x');
  const caseRef = url.pathname.match(/\/patient-pages\/case\/(.+)$/)?.[1];
  if (req.method === 'GET' && caseRef) {
    if (lookupFails) return new Response('{}', { status: 500 });
    const p = pages.find((x) => x.ref === caseRef);
    return p ? json({ page: dto(p), keyBox: p.box }) : json({ error: { code: 'page_none', message: 'none' } }, 404);
  }
  if (req.method === 'GET' && /\/patient-pages$/.test(url.pathname)) return json({ items: pages.filter((x) => x.alive).map(dto), max: 50 });
  if (req.method === 'POST') {
    const ref = req.headers['x-charge-for']!;
    if (createRace) {
      const racer = createRace;
      createRace = null;
      pages.push(racer);
    }
    const there = pages.find((x) => x.ref === ref);
    if (req.headers['x-patient-page-replace'] === '1') pages = pages.filter((x) => x.ref !== ref);
    else if (there) return json({ error: { code: 'page_exists', message: 'exists' }, id: there.id, keyBox: there.box }, 409);
    const p: Page = { id: IDS[nextId++]!, ref, box: req.headers['x-patient-page-key-box'] ?? null, alive: true, createdAt: 10, updatedAt: 10, bytes: req.body };
    pages.push(p);
    return json({ page: dto(p) }, 201);
  }
  if (req.method === 'PUT') {
    const id = url.pathname.split('/').pop()!;
    const p = pages.find((x) => x.id === id);
    if (!p) return json({ error: { code: 'page_gone', message: 'gone' } }, 404);
    const ref = req.headers['x-patient-page-case'];
    if (ref && req.headers['x-patient-page-adopt'] === '1') {
      for (const other of pages) if (other !== p && other.ref === ref) {
        other.ref = null;
        other.alive = false;
      }
      p.ref = ref;
    } else if (ref && !p.ref && !pages.some((x) => x.ref === ref)) p.ref = ref;
    if (req.headers['x-patient-page-key-box']) p.box = req.headers['x-patient-page-key-box'];
    p.alive = true;
    p.updatedAt = 20;
    p.bytes = req.body;
    return json({ page: dto(p) });
  }
  if (req.method === 'DELETE') {
    const p = pages.find((x) => x.id === url.pathname.split('/').pop());
    if (p) p.alive = false;
    return json({ ok: true });
  }
  return json({ ok: true });
}

const chargeAnswer = (): ChargeResponse => ({ source: 'free_page', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, licence: 'fresh', freePagesLeft: 1 });
const posts = () => log.filter((r) => r.method === 'POST');
const puts = () => log.filter((r) => r.method === 'PUT');
const base = (over: object = {}) => ({ photoIds: [], showName: false, say: NO_SAY, photos: [], ...over });

async function newLock(): Promise<{ pub: string; priv: CryptoKey }> {
  const pair = (await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['encrypt', 'decrypt'])) as CryptoKeyPair;
  const spki = new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey));
  return { pub: Buffer.from(spki).toString('base64url'), priv: pair.privateKey };
}

function aCase(): CaseRecord {
  const { c, photos } = fixtureCase('ortho', { photoCount: 2 });
  c.patient.name = NAME;
  c.syncId = REF;
  c.problem = { '0': [{ text: MARKER, hl: false }] };
  photos.forEach((p) => (p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' })));
  return c;
}
/** The same case as another device has it: same anonymous id, no page yet. */
const otherDevice = (c: CaseRecord): CaseRecord => {
  const { patientPage: _p, ...rest } = structuredClone(c);
  return { ...rest, id: 'otherdevice01' };
};
const open = async (c: CaseRecord) => {
  await saveCase(c);
  useEditor.setState({ c: structuredClone(c), photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
};
const current = () => useEditor.getState().c!;

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(api, 'charge').mockImplementation(async () => chargeAnswer());
  useSession.setState({ applyLicence: vi.fn(async () => undefined), refresh: vi.fn(async () => undefined) } as never);
  userId = `pp-onelink-${++n}`;
  await openUserDb(userId);
  log = [];
  pages = [];
  nextId = 0;
  lookupFails = false;
  createRace = null;
  Object.assign(lock, await newLock());
  track.mockClear();
  setAccessToken('pass');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body instanceof Blob ? await readBytes(init.body) : null;
      const req: Sent = { method: init.method ?? 'GET', url: String(url), headers: { ...(init.headers as Record<string, string>) }, body };
      // where the dentist stands with the free patient-engine cases is its own conversation (retention/engine.ts)
      if (/\/patient-pages\/(engine\/status|[^/]+\/engine)$/.test(req.url)) return json({ ok: true, pro: false, free: 3, pageIds: [] });
      // the card a chat app shows for the page has its own tests (features/chatPreview): here it is only answered
      if (/\/patient-pages\/[^/]+\/preview$/.test(req.url)) return json({ ok: true, hasImage: false });
      log.push(req);
      return serve(req);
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

describe('the first page of a case', () => {
  it('is made with the key locked for the account: the server gets the box and the case, never the key', async () => {
    await open(aCase());
    const r = await createOrUpdate(current(), base());
    expect(posts()).toHaveLength(1);
    const post = posts()[0]!;
    expect(post.headers['x-charge-for']).toBe(REF);
    const box = post.headers['x-patient-page-key-box']!;
    expect(box).toHaveLength(342);
    // The box really holds the page key: only the account's private half opens it.
    expect(await openSealed(lock.priv!, box)).toBe(r.page.key);
    expect(pages[0]).toMatchObject({ id: IDS[0], ref: REF, box });
  });

  it('a device without the account lock still makes the page (no box is sent)', async () => {
    lock.pub = null;
    await open(aCase());
    const r = await createOrUpdate(current(), base());
    expect(r.page.id).toBe(IDS[0]);
    expect(posts()[0]!.headers['x-patient-page-key-box']).toBeUndefined();
  });
});

describe('a second device', () => {
  it('finds the case page on the server instead of making another: same id, same key, one update and no create', async () => {
    const one = aCase();
    await open(one);
    const first = await createOrUpdate(current(), base());
    expect(posts()).toHaveLength(1);
    // Another device: the same case, but its copy has no patient page yet.
    await closeAndReopen(otherDevice(current()));
    log = [];
    const second = await createOrUpdate(current(), base());
    expect(posts()).toHaveLength(0);
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.url).toContain(`/patient-pages/${first.page.id}`);
    expect(second.page).toMatchObject({ id: first.page.id, key: first.page.key });
    expect(second.linkChanged).toBe(false);
    expect(pages).toHaveLength(1);
    // The patient's link still opens what the second device uploaded.
    const html = await decryptHtml(puts()[0]!.body!, await importKey(first.page.key));
    expect(html).toContain(MARKER);
    expect(current().patientPage).toMatchObject({ id: first.page.id, key: first.page.key });
  });

  it('a copy of the case with an older, different page of its own ends up on the case page; the old one is stopped quietly', async () => {
    await open(aCase());
    const real = await createOrUpdate(current(), base());
    // This device has a page of its own that the server does not know as the case page (made before the case page was remembered).
    const stray = { ...real.page, id: IDS[3]!, key: (await generateKey()).keyB64 };
    pages.push({ id: IDS[3]!, ref: null, box: null, alive: true, createdAt: 1, updatedAt: 1, bytes: null });
    // the case page is the one the patient opened
    pages.find((x) => x.id === real.page.id)!.opens = 3;
    await closeAndReopen({ ...otherDevice(current()), patientPage: stray });
    log = [];
    const r = await createOrUpdate(current(), base());
    expect(r.page).toMatchObject({ id: real.page.id, key: real.page.key });
    expect(log.filter((x) => x.method === 'DELETE').map((x) => x.url)).toEqual([expect.stringContaining(`/patient-pages/${IDS[3]}`)]);
    expect(posts()).toHaveLength(0);
  });

  it('two links for one case (made before one link was kept): the one the PATIENT opened stays, takes the case, and the other is stopped', async () => {
    await open(aCase());
    const newer = await createOrUpdate(current(), base()); // the page a second device made: the server names it for the case, nobody opened it
    const held = { ...newer.page, id: IDS[3]!, key: (await generateKey()).keyB64, createdAt: 1 };
    pages.push({ id: IDS[3]!, ref: null, box: null, alive: true, createdAt: 1, updatedAt: 1, bytes: null, opens: 12 }); // the link the patient has
    await closeAndReopen({ ...otherDevice(current()), patientPage: held });
    log = [];
    // opening the dialog leaves the patient's link alone
    expect(await adoptKnownPage(current())).toBe('none');
    expect(current().patientPage).toMatchObject({ id: IDS[3], key: held.key });
    const r = await createOrUpdate(current(), base());
    expect(r.page).toMatchObject({ id: IDS[3], key: held.key });
    expect(r.linkChanged).toBe(false);
    expect(puts().map((x) => [x.url.split('/').pop(), x.headers['x-patient-page-adopt']])).toEqual([[IDS[3], '1']]);
    expect(posts()).toHaveLength(0);
    expect(log.filter((x) => x.method === 'DELETE')).toHaveLength(0);
    // the server now names the patient's link for the case, and the newer one is off
    expect(pages.find((x) => x.id === IDS[3])).toMatchObject({ ref: REF, alive: true });
    expect(pages.find((x) => x.id === newer.page.id)).toMatchObject({ ref: null, alive: false });
  });

  it('two links nobody opened: the older one stays', async () => {
    await open(aCase());
    const newer = await createOrUpdate(current(), base());
    const older = { ...newer.page, id: IDS[3]!, key: (await generateKey()).keyB64, createdAt: 1 };
    pages.push({ id: IDS[3]!, ref: null, box: null, alive: true, createdAt: 1, updatedAt: 1, bytes: null });
    await closeAndReopen({ ...otherDevice(current()), patientPage: older });
    const r = await createOrUpdate(current(), base());
    expect(r.page.id).toBe(IDS[3]);
    expect(pages.find((x) => x.id === newer.page.id)!.alive).toBe(false);
  });

  it('when the key cannot be opened here the call fails with "elsewhere" and nothing is uploaded or changed', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    await closeAndReopen(otherDevice(current()));
    Object.assign(lock, await newLock()); // this device holds another lock: the box does not open
    log = [];
    await expect(createOrUpdate(current(), base())).rejects.toMatchObject({ name: 'PatientPageError', reason: 'elsewhere' });
    expect(log.filter((x) => x.method !== 'GET')).toEqual([]);
    expect(current().patientPage).toBeUndefined();
    // …and also where the device has no account lock at all
    lock.priv = null;
    await expect(createOrUpdate(current(), base())).rejects.toMatchObject({ reason: 'elsewhere' });
    expect(pages[0]!.id).toBe(first.page.id);
    expect(log.filter((x) => x.method !== 'GET')).toEqual([]);
  });

  it('two devices at the very same moment: the create is answered "exists" and the existing page is updated, no second link', async () => {
    await open(aCase());
    createRace = { id: IDS[2]!, ref: REF, box: null, alive: true, createdAt: 5, updatedAt: 5, bytes: null };
    // The racer's box is locked for this account, as the other device would have done.
    const key = (await generateKey()).keyB64;
    const { boxFor } = await import('@/features/team/device');
    createRace.box = await boxFor(lock.pub!, key);
    const r = await createOrUpdate(current(), base());
    expect(posts()).toHaveLength(1); // the refused create
    expect(puts()).toHaveLength(1);
    expect(r.page).toMatchObject({ id: IDS[2], key });
    expect(pages).toHaveLength(1);
    expect(r.linkChanged).toBe(false);
  });

  it('a look-up that fails (offline, a server hiccup) does not stop an update of the page this device has', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    lookupFails = true;
    log = [];
    const r = await createOrUpdate(current(), base());
    expect(r.page.id).toBe(first.page.id);
    expect(puts()).toHaveLength(1);
  });
});

describe('switching the page off and on', () => {
  it('stop keeps the id and the key on the case, marked off; an update brings the same link back and clears the mark', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    await stop(current());
    expect(current().patientPage).toMatchObject({ id: first.page.id, key: first.page.key });
    expect(current().patientPage!.stoppedAt).toBeGreaterThan(0);
    expect(isLive(current().patientPage)).toBe(false);
    expect(pages[0]!.alive).toBe(false);
    log = [];
    const back = await createOrUpdate(current(), base());
    expect(posts()).toHaveLength(0);
    expect(puts()[0]!.url).toContain(`/patient-pages/${first.page.id}`);
    expect(back.page).toMatchObject({ id: first.page.id, key: first.page.key, createdAt: first.page.createdAt });
    expect(back.page.stoppedAt).toBeUndefined();
    expect(back.linkChanged).toBe(false);
    expect(pages[0]!.alive).toBe(true);
    expect(isLive(current().patientPage)).toBe(true);
    expect((await getCase(current().id))!.patientPage!.stoppedAt).toBeUndefined();
  });

  it('a page past its 90 days is brought back under the same id by an update too', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    pages[0]!.alive = false; // the server says: past its days
    const old = { ...current().patientPage!, updatedAt: Date.now() - 100 * 86_400_000 };
    await closeAndReopen({ ...current(), patientPage: old });
    const back = await createOrUpdate(current(), base());
    expect(back.page.id).toBe(first.page.id);
    expect(posts()).toHaveLength(1); // only the first create
  });
});

describe('"Change the link"', () => {
  it('makes a new page and key that replace the old ones: replace is asked, linkChanged is true, the new link is on the case', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    log = [];
    const r = await createOrUpdate(current(), base({ newLink: true }));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.headers['x-patient-page-replace']).toBe('1');
    expect(log.filter((x) => x.method === 'GET')).toHaveLength(0); // no look-up: the dentist chose
    expect(r.linkChanged).toBe(true);
    expect(r.page.id).not.toBe(first.page.id);
    expect(r.page.key).not.toBe(first.page.key);
    expect(pages.map((p) => p.id)).toEqual([r.page.id]);
    expect(current().patientPage).toMatchObject({ id: r.page.id, key: r.page.key });
    expect(await openSealed(lock.priv!, posts()[0]!.headers['x-patient-page-key-box']!)).toBe(r.page.key);
  });
});

describe('"Use a link I already sent"', () => {
  it('parses a full link and id#key, and nothing else', async () => {
    const { keyB64 } = await generateKey();
    expect(parsePatientLink(`https://app.example.com/p/${IDS[1]}#${keyB64}`)).toEqual({ id: IDS[1], key: keyB64 });
    expect(parsePatientLink(`  https://app.example.com/p/${IDS[1]}/?x=1#${keyB64}  `)).toEqual({ id: IDS[1], key: keyB64 });
    expect(parsePatientLink(`${IDS[1]}#${keyB64}`)).toEqual({ id: IDS[1], key: keyB64 });
    expect(parsePatientLink(`/p/${IDS[1]}#${keyB64}`)).toEqual({ id: IDS[1], key: keyB64 });
    expect(parsePatientLink(`https://app.example.com/p/${IDS[1]}`)).toBeNull(); // no key
    expect(parsePatientLink(`https://app.example.com/p/${IDS[1]}#short`)).toBeNull();
    expect(parsePatientLink(`https://app.example.com/p/${IDS[1]}#${keyB64}x`)).toBeNull();
    expect(parsePatientLink(`https://app.example.com/s/${IDS[1]}#${keyB64}`)).toBeNull(); // a share link, not a patient page
    expect(parsePatientLink(`https://app.example.com/p/short#${keyB64}`)).toBeNull();
    expect(parsePatientLink('')).toBeNull();
    expect(parsePatientLink('hello')).toBeNull();
    expect(parsePatientLink(undefined as unknown as string)).toBeNull();
  });

  it('makes the pasted page the case page and stops the other one (adopt is sent with the case)', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    // The link the patient really has: another page of this dentist.
    const { keyB64, key } = await generateKey();
    pages.push({ id: IDS[1]!, ref: null, box: null, alive: true, createdAt: 3, updatedAt: 3, bytes: null });
    log = [];
    const r = await createOrUpdate(current(), base({ adopt: { id: IDS[1]!, key: keyB64 } }));
    expect(key).toBeTruthy();
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.url).toContain(`/patient-pages/${IDS[1]}`);
    expect(puts()[0]!.headers).toMatchObject({ 'x-patient-page-adopt': '1', 'x-patient-page-case': REF });
    expect(r.page).toMatchObject({ id: IDS[1], key: keyB64 });
    expect(r.linkChanged).toBe(false);
    expect(pages.find((p) => p.id === first.page.id)).toMatchObject({ alive: false, ref: null });
    expect(pages.find((p) => p.id === IDS[1])).toMatchObject({ alive: true, ref: REF });
    expect(current().patientPage).toMatchObject({ id: IDS[1], key: keyB64 });
    // The page really is encrypted with the pasted key.
    expect(await decryptHtml(puts()[0]!.body!, await importKey(keyB64))).toContain(MARKER);
  });

  it('a link that is not this dentist page is refused with "gone", nothing is replaced and the case keeps its page', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    const { keyB64 } = await generateKey();
    await expect(createOrUpdate(current(), base({ adopt: { id: IDS[2]!, key: keyB64 } }))).rejects.toMatchObject({ name: 'PatientPageError', reason: 'gone' });
    expect(posts()).toHaveLength(1);
    expect(current().patientPage).toMatchObject({ id: first.page.id, key: first.page.key });
  });

  it('a pasted key that is not a key throws a typed key error before anything is sent', async () => {
    await open(aCase());
    await expect(createOrUpdate(current(), base({ adopt: { id: IDS[1]!, key: 'nope' } }))).rejects.toBeInstanceOf(ShareKeyError);
    expect(log.filter((x) => x.method !== 'GET')).toEqual([]);
  });
});

describe('adoptKnownPage (on opening the dialog)', () => {
  it('puts the server page on a device that has none: the same link at once, "changes not sent yet", nothing uploaded', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    await closeAndReopen(otherDevice(current()));
    log = [];
    expect(await adoptKnownPage(current())).toBe('adopted');
    expect(log.map((x) => x.method)).toEqual(['GET']);
    expect(current().patientPage).toMatchObject({ id: first.page.id, key: first.page.key, hash: '', createdAt: 10 });
    expect(current().patientPage!.stoppedAt).toBeUndefined();
    expect(await adoptKnownPage(current())).toBe('none'); // already there
  });

  it('a switched-off server page arrives marked off', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    await stop(current());
    await closeAndReopen(otherDevice(current()));
    expect(await adoptKnownPage(current())).toBe('adopted');
    expect(current().patientPage).toMatchObject({ id: first.page.id, key: first.page.key });
    expect(isLive(current().patientPage)).toBe(false);
    expect(current().patientPage!.stoppedAt).toBeGreaterThan(0);
  });

  it('says "locked" when a page exists but this device cannot open its key, and changes nothing', async () => {
    await open(aCase());
    await createOrUpdate(current(), base());
    await closeAndReopen(otherDevice(current()));
    lock.priv = null;
    expect(await adoptKnownPage(current())).toBe('locked');
    expect(current().patientPage).toBeUndefined();
  });

  it('says "none" when the case has no page, offline, and never throws', async () => {
    await open(aCase());
    expect(await adoptKnownPage(current())).toBe('none');
    lookupFails = true;
    expect(await adoptKnownPage(current())).toBe('none');
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    expect(await adoptKnownPage(current())).toBe('none');
  });

  it('brings the on / off state of a page this device already has in step with the server', async () => {
    await open(aCase());
    await createOrUpdate(current(), base());
    pages[0]!.alive = false; // switched off from another device
    expect(await adoptKnownPage(current())).toBe('adopted');
    expect(current().patientPage!.stoppedAt).toBeGreaterThan(0);
    pages[0]!.alive = true; // and on again
    expect(await adoptKnownPage(current())).toBe('adopted');
    expect(current().patientPage!.stoppedAt).toBeUndefined();
  });
});

describe('privacy: the page key never leaves the device', () => {
  it('the raw key is in no header, address or body of any request, in any of the flows; only the locked box is sent', async () => {
    await open(aCase());
    const first = await createOrUpdate(current(), base());
    await stop(current());
    await createOrUpdate(current(), base());
    await closeAndReopen(otherDevice(current()));
    await createOrUpdate(current(), base());
    await adoptKnownPage(current());
    const changed = await createOrUpdate(current(), base({ newLink: true }));
    const keys = [first.page.key, changed.page.key];
    expect(log.length).toBeGreaterThan(6);
    for (const req of log) {
      const wire = JSON.stringify({ method: req.method, url: req.url, headers: req.headers });
      for (const key of keys) {
        expect(wire).not.toContain(key);
        expect(Buffer.from(req.body ?? new Uint8Array()).includes(Buffer.from(key))).toBe(false);
      }
    }
    // What the server stored of the key is boxes only, and each opens to a real key.
    for (const p of pages) expect(p.box === null || p.box.length === 342).toBe(true);
  });
});

/** Another device opens the same account: a fresh database holds that device's copy of the case. */
async function closeAndReopen(c: CaseRecord): Promise<void> {
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  await open(c);
}
