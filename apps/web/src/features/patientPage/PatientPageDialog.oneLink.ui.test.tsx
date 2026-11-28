import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientPageDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor, useSettings, DEFAULT_SETTINGS } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { api } from '@/features/auth/api';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { saveCase } from '@/features/cases/repo';
import { fixtureCase } from '@/features/export/preview/fixtures';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { generateKey } from '@/features/share/crypto';
import { photoCategoriesFor } from '@/features/specialties/catalog';

/**
 * ONE PATIENT = ONE LINK in the dialog: switching the page off and on keeps the link, "Change the link" asks first and replaces it, "Use a link I already sent" takes a pasted link, and
 * a page made on another device either arrives by itself or asks for the password to bring its link here.
 */

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  list: vi.fn(),
  stop: vi.fn(),
  known: vi.fn(),
  toast: vi.fn(),
  confirm: vi.fn(async () => true),
  copy: vi.fn(async () => true),
  track: vi.fn(async () => undefined),
}));
/** The account lock of this device: closed until the password is typed, then it opens the box with the key set by the test. */
const lock = vi.hoisted(() => ({ opened: false, key: '' }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), createPatientPage: mocks.create, updatePatientPage: mocks.update, listPatientPages: mocks.list, stopPatientPage: mocks.stop, pageForCase: mocks.known }));
vi.mock('@/features/team/accountLock', async (orig) => ({
  ...(await orig<typeof import('@/features/team/accountLock')>()),
  accountPublicKey: async () => null,
  openAccountBox: async () => (lock.opened ? lock.key : null),
  accountState: async () => (lock.opened ? 'open' : 'password'),
  unlockWithPassword: async () => {
    lock.opened = true;
    return 'opened';
  },
}));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), blobToDataUrl: async () => 'data:image/jpeg;base64,AAAA' }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

import { PatientPageDialog } from './PatientPageDialog';
import { PatientPageError } from './api';

vi.setConfig({ testTimeout: 30000 });

const ID = 'AAAAAAAAAAAAAAAA';
const ID2 = 'BBBBBBBBBBBBBBBB';
const ID3 = 'CCCCCCCCCCCCCCCC';
const BOX = 'B'.repeat(342);
const dto = (over: Partial<PatientPageDto> = {}): PatientPageDto => ({ id: ID, createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000, endsAt: Date.now() + 80 * 86_400_000, size: 5000, openCount: 0, lastOpenedAt: null, alive: true, ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;
let photos: PhotoRecord[];

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const btn = (label: string | RegExp) => all('button, a').find((b) => (typeof label === 'string' ? (b.textContent ?? '').trim() === label : label.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;
const type = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const create = () => q('[data-testid="pp-create"]') as HTMLButtonElement;
const update = () => q('[data-testid="pp-update"]') as HTMLButtonElement;
const url = () => (q('[data-testid="pp-url"]') as HTMLInputElement | null)?.value ?? null;
const page = () => useEditor.getState().c!.patientPage;

async function render() {
  if (!useEditor.getState().c) useEditor.setState({ c, photos, past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const Live = () => {
    const live = useEditor((s) => s.c)!;
    return <PatientPageDialog open onOpenChange={vi.fn()} c={live} sp={getSpecialty(live.specialty)} photos={photos} />;
  };
  await act(async () => root!.render(<Live />));
  await settle(80);
}
/** Make the page, then close the dialog and open it again, as the dentist does on the next visit. */
async function withPage() {
  await render();
  await click(create());
  await settle(200);
  await act(async () => root!.unmount());
  host!.remove();
  document.body.innerHTML = '';
  mocks.create.mockClear();
  await render();
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  URL.createObjectURL = vi.fn(() => 'blob:ui');
});

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  userId = `pp-onelink-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Object.values(mocks).forEach((m) => 'mockReset' in m && m.mockReset());
  lock.opened = false;
  lock.key = '';
  mocks.create.mockImplementation(async () => dto());
  mocks.update.mockImplementation(async () => dto({ updatedAt: Date.now() }));
  mocks.list.mockImplementation(async () => ({ items: [dto({ updatedAt: Date.now() })], max: 3 }));
  mocks.stop.mockImplementation(async () => true);
  mocks.known.mockImplementation(async () => null);
  mocks.confirm.mockImplementation(async () => true);
  vi.spyOn(api, 'charge').mockResolvedValue({ source: 'free_page', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, licence: 'fresh', freePagesLeft: 1 });
  useSession.setState({ online: true, licence: null, applyLicence: vi.fn(async () => undefined) } as never);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', doctor: 'Hassan', clinicWhatsApp: '+201001234567' });

  const f = fixtureCase('ortho', { photoCount: 3 });
  c = f.c;
  c.syncId = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
  c.patient.name = 'Mona Hassan Ali';
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }] };
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [], '2': [] };
  photos = f.photos;
  // A cover, an intra-oral photo and a final photo (no face photo, so nothing needs the patient's consent).
  const cats = photoCategoriesFor(f.sp);
  const cat = (kind: string) => cats.find((x) => x.kind === kind)!.id;
  photos[0]!.category = cat('intra');
  photos[1]!.category = cat('final');
  photos[2]!.category = cat('intra');
  photos.forEach((p, i) => {
    p.cover = i === 0;
    p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' });
    p.thumb = new Blob(['thumb'], { type: 'image/jpeg' });
  });
  await saveCase(c);
  await db.photos.bulkAdd(photos.map((p) => ({ ...p, caseId: c.id })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = null;
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('switching the page off and on', () => {
  it('off keeps the page and its link on screen with the words "The page is off"; on brings the same link back', async () => {
    await withPage();
    const link = url()!;
    expect(link).toContain(`/p/${ID}#`);
    await click(q('[data-testid="pp-stop"]'));
    await settle(150);
    expect(mocks.confirm).toHaveBeenLastCalledWith({ title: 'Switch the page off?', body: 'Your patient cannot open it while it is off. The link stays the same when you switch it on again.', confirmLabel: 'Switch off', danger: true });
    expect(mocks.toast).toHaveBeenCalledWith('Page switched off', { tone: 'ok' });
    expect(q('[data-testid="pp-off"]')!.textContent).toContain('The page is off');
    expect(q('[data-testid="pp-off"]')!.textContent).toContain('Your patient cannot open it now. Switch it on and the link is the same.');
    expect(q('[data-testid="pp-link-card"]')!.dataset.off).toBe('true');
    expect(url()).toBe(link);
    expect(q('[data-testid="pp-stop"]')).toBeNull();
    expect(update().textContent).toBe('Switch the page on');
    expect(q('[data-testid="pp-gone"]')).toBeNull(); // not the "no longer available" box: it is simply off

    await click(update());
    await settle(250);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]![0]).toBe(ID);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith('Page switched on', { tone: 'ok' });
    expect(url()).toBe(link);
    expect(page()!.stoppedAt).toBeUndefined();
    expect(q('[data-testid="pp-off"]')).toBeNull();
    expect(q('[data-testid="pp-stop"]')).not.toBeNull();
    expect(update().textContent).toBe('Update the page');
  });

  it('a page past its 90 days says the same link works again after Update (no new link is promised)', async () => {
    await withPage();
    mocks.list.mockImplementation(async () => ({ items: [], max: 3 }));
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render();
    expect(q('[data-testid="pp-gone"]')!.textContent).toContain('It was switched off or passed its 90 days. Tap Update and the same link works again.');
    expect(body()).not.toContain('new link');
  });
});

describe('"Change the link"', () => {
  it('asks first (with the warning); the answer no changes nothing', async () => {
    await withPage();
    mocks.confirm.mockResolvedValueOnce(false);
    await click(q('[data-testid="pp-change-link"]'));
    await settle(80);
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: 'Make a new link?',
      body: 'The old link stops working for good. Do this only if the link reached someone who should not have it. You will need to send the new link to your patient.',
      confirmLabel: 'Make a new link',
      danger: true,
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(url()).toContain(`/p/${ID}#`);
  });

  it('after yes a brand-new page replaces the link, and the new link is said to be new', async () => {
    await withPage();
    const old = page()!;
    mocks.create.mockImplementationOnce(async () => dto({ id: ID2 }));
    await click(q('[data-testid="pp-change-link"]'));
    await settle(250);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0]![2]).toMatchObject({ replace: true });
    expect(page()!.id).toBe(ID2);
    expect(page()!.key).not.toBe(old.key);
    expect(url()).toContain(`/p/${ID2}#`);
    expect(q('[data-testid="pp-done"]')!.textContent).toContain('This is a new link. The old one no longer works. Send the new link to your patient.');
  });

  it('is off while offline', async () => {
    await withPage();
    useSession.setState({ online: false });
    await settle(60);
    expect((q('[data-testid="pp-change-link"]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('"Use a link I already sent"', () => {
  const open = async () => {
    await click(q('[data-testid="pp-use-link"]'));
    await settle(30);
    return q('#pp-paste-link') as HTMLInputElement;
  };

  it('is not offered for a brand-new page with no existing link', async () => {
    await render();
    expect(q('[data-testid="pp-use-link"]')).toBeNull();
    expect(q('#pp-paste-link')).toBeNull();
  });

  it('a text that is not a patient link is refused on the spot, nothing is sent', async () => {
    await withPage();
    const field = await open();
    expect(field.getAttribute('dir')).toBe('ltr');
    await type(field, 'https://example.com/nothing');
    await click(q('[data-testid="pp-paste-use"]'));
    await settle(60);
    expect(q('[data-testid="pp-paste-error"]')!.textContent).toBe('That is not a patient page link.');
    expect(mocks.update).not.toHaveBeenCalled();
    expect(url()).toContain(`/p/${ID}#`);
  });

  it('a good link is taken: the case now uses it (adopt), the dialog shows it and says so', async () => {
    await withPage();
    const { keyB64 } = await generateKey();
    const field = await open();
    await type(field, `https://app.example.com/p/${ID2}#${keyB64}`);
    await click(q('[data-testid="pp-paste-use"]'));
    await settle(250);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]![0]).toBe(ID2);
    expect(mocks.update.mock.calls[0]![2]).toMatchObject({ adopt: true, caseRef: c.syncId });
    expect(mocks.toast).toHaveBeenCalledWith('This case now uses that link.', { tone: 'ok' });
    expect(page()).toMatchObject({ id: ID2, key: keyB64 });
    expect(url()).toContain(`/p/${ID2}#${keyB64}`);
    expect(q('#pp-paste-link')).toBeNull();
  });

  it('a link that is not one of the dentist pages says so and changes nothing', async () => {
    await withPage();
    const { keyB64 } = await generateKey();
    mocks.update.mockRejectedValueOnce(new PatientPageError('gone'));
    const field = await open();
    await type(field, `${ID3}#${keyB64}`);
    await click(q('[data-testid="pp-paste-use"]'));
    await settle(250);
    expect(q('[data-testid="pp-paste-error"]')!.textContent).toBe('This link is not one of your pages, or it no longer exists.');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(page()!.id).toBe(ID);
  });

  it('the button waits for something to be pasted', async () => {
    await withPage();
    await open();
    expect((q('[data-testid="pp-paste-use"]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('a page made on another device', () => {
  it('whose key opens here arrives by itself: the same link is shown at once, no new page is offered', async () => {
    const { keyB64 } = await generateKey();
    lock.opened = true;
    lock.key = keyB64;
    mocks.known.mockImplementation(async () => ({ page: dto({ id: ID3 }), keyBox: BOX }));
    await render();
    expect(create()).toBeNull();
    expect(url()).toContain(`/p/${ID3}#${keyB64}`);
    expect(page()).toMatchObject({ id: ID3, key: keyB64, hash: '' });
    expect(q('[data-testid="pp-elsewhere"]')).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    // the photos start from the suggestions, not from nothing
    expect(q('[data-testid="pp-photo-count"]')!.textContent).not.toMatch(/^0\b/);
  });

  it('whose key cannot be opened here shows the warning with the password prompt and the paste field; the password brings the link', async () => {
    const { keyB64 } = await generateKey();
    lock.key = keyB64;
    mocks.known.mockImplementation(async () => ({ page: dto({ id: ID3 }), keyBox: BOX }));
    await render();
    const warn = q('[data-testid="pp-elsewhere"]')!;
    expect(warn.textContent).toContain('This case already has a patient page');
    expect(warn.textContent).toContain('It was made on your other device. Type your password to bring its link here, or paste the link you sent.');
    expect(q('#pp-paste-link')).not.toBeNull();
    expect(url()).toBeNull();
    expect(create()).not.toBeNull();
    const field = warn.querySelector<HTMLInputElement>('input[name="password"]')!;
    expect(field).not.toBeNull();
    await type(field, 'Correct-horse-1');
    await click(btn('Open'));
    await settle(200);
    expect(q('[data-testid="pp-elsewhere"]')).toBeNull();
    expect(url()).toContain(`/p/${ID3}#${keyB64}`);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('an update that finds a page it cannot open shows the same warning and changes nothing', async () => {
    await withPage();
    const before = page()!;
    mocks.known.mockImplementation(async () => ({ page: dto({ id: ID3 }), keyBox: BOX }));
    await click(update());
    await settle(250);
    expect(q('[data-testid="pp-elsewhere"]')).not.toBeNull();
    expect(q('[data-testid="pp-problem"]')).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(page()).toEqual(before);
  });
});

describe('in Arabic', () => {
  it('the off state, the link tools and the locked warning are all in Arabic, right to left, with no raw keys', async () => {
    await withPage();
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await settle(60);
    expect(btn('تغيير الرابط')).toBeDefined();
    expect(btn('استخدام رابط أرسلته سابقًا')).toBeDefined();
    expect(btn('إيقاف الصفحة مؤقتًا')).toBeDefined();
    await click(q('[data-testid="pp-stop"]'));
    await settle(150);
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'إيقاف الصفحة مؤقتًا؟' }));
    expect(q('[data-testid="pp-off"]')!.textContent).toContain('الصفحة متوقفة');
    expect(update().textContent).toBe('تشغيل الصفحة');
    await click(q('[data-testid="pp-use-link"]'));
    await settle(30);
    expect(body()).toContain('الصق الرابط');
    expect(btn('استخدام هذا الرابط')).toBeDefined();
    expect(q('#pp-paste-link')!.getAttribute('dir')).toBe('ltr');
    expect(body()).not.toContain('patientPage.');
    expect(body()).not.toContain('{{');
    document.documentElement.dir = 'ltr';
  });

  it('the locked warning and its confirmations read in Arabic', async () => {
    mocks.known.mockImplementation(async () => ({ page: dto({ id: ID3 }), keyBox: BOX }));
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render();
    expect(q('[data-testid="pp-elsewhere"]')!.textContent).toContain('لهذه الحالة صفحة مريض بالفعل');
    expect(q('[data-testid="pp-elsewhere"]')!.textContent).toContain('أُنشئت على جهازك الآخر');
    expect(body()).not.toContain('patientPage.');
    document.documentElement.dir = 'ltr';
  });
});
