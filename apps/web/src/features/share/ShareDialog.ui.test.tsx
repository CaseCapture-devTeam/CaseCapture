import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { isBusy } from '@/app/busy';
import { useSession } from '@/features/auth/session';
import { makeCase } from '@/features/drive/fakeDrive';
import { bindHealth } from '@/features/photos/health/signal';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';

const mocks = vi.hoisted(() => ({
  build: vi.fn(),
  createShare: vi.fn(),
  listShares: vi.fn(),
  listSharesForCase: vi.fn(),
  revokeShare: vi.fn(),
  hasWebCrypto: vi.fn(() => true),
  generateKey: vi.fn(),
  encryptHtml: vi.fn(),
  ensureFullPhotos: vi.fn(async () => undefined),
  track: vi.fn(async () => undefined),
  toast: vi.fn(),
  confirm: vi.fn(async () => true),
  copy: vi.fn(async () => true),
  remember: vi.fn(),
  sendPreview: vi.fn(async (_o: unknown) => 'sent'),
  commitPreview: vi.fn(async () => undefined),
  agree: vi.fn(async (_t?: unknown) => true),
}));
vi.mock('./build', () => ({ buildShareHtml: mocks.build }));
vi.mock('./crypto', () => ({ hasWebCrypto: mocks.hasWebCrypto, generateKey: mocks.generateKey, encryptHtml: mocks.encryptHtml }));
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  createShare: mocks.createShare,
  listShares: mocks.listShares,
  listSharesForCase: mocks.listSharesForCase,
  revokeShare: mocks.revokeShare,
}));
vi.mock('./store', async (orig) => {
  const real = await orig<typeof import('./store')>();
  return {
    ...real,
    rememberShare: (...a: Parameters<typeof real.rememberShare>) => {
      mocks.remember(...a);
      return real.rememberShare(...a);
    },
  };
});
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: mocks.ensureFullPhotos }));
vi.mock('@/features/chatPreview/sync', async (orig) => ({ ...(await orig<typeof import('@/features/chatPreview/sync')>()), sendPreview: mocks.sendPreview, commitPreviewPhoto: mocks.commitPreview }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
vi.mock('@/features/agreement/agreement', () => ({ ensureAgreement: mocks.agree, recordAgreement: async () => undefined }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

import { ShareDialog } from './ShareDialog';
import { ShareCreateError } from './api';
import { loadShares, rememberShare, type ShareLocal } from './store';

vi.setConfig({ testTimeout: 20000 });

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const NEW_ID = 'NEWIDNEWIDNEWID1';
const OLD_ID = 'OLDIDOLDIDOLDID1';
const DAY = 86_400_000;

const dto = (id: string, over: Partial<ShareDto> = {}): ShareDto => ({ id, createdAt: Date.now() - 1000, firstOpenedAt: null, diesAt: Date.now() + 7 * DAY, size: 1000, openCount: 0, lastOpenedAt: null, caseRef: null, keyBox: null, scope: null, hidePatient: null, ...over });
const local = (shareId: string, caseId: string, over: Partial<ShareLocal> = {}): ShareLocal => ({ shareId, caseId, key: KEY, hidePatient: true, scope: 'highlights', createdAt: Date.now() - 1000, diesAt: Date.now() + 7 * DAY, ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;
const onOpenChange = vi.fn();

async function render(open = true, photos: PhotoRecord[] = []) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ShareDialog open={open} onOpenChange={onOpenChange} c={c} sp={getSpecialty(c.specialty)} photos={photos} />));
  await settle();
}
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const btn = (label: string | RegExp) => all('button, a').find((b) => (typeof label === 'string' ? (b.textContent ?? '').trim() === label : label.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const create = () => q('[data-testid="share-create"]') as HTMLButtonElement;
const urlValue = () => (q('[data-testid="share-url"]') as HTMLInputElement | null)?.value;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `share-dialog-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  c = makeCase('case-1', 5000, { exportedAt: 4000 });
  Object.values(mocks).forEach((m) => 'mockClear' in m && m.mockClear());
  onOpenChange.mockClear();
  mocks.build.mockReset();
  mocks.build.mockImplementation(async (_c, _sp, _photos, o: { scope: string }) => ({ html: '<html>' + o.scope + '</html>', bytes: o.scope === 'full' ? 3_000_000 : 600_000, hasFacePhotos: false }));
  mocks.createShare.mockReset();
  mocks.createShare.mockImplementation(async () => dto(NEW_ID));
  mocks.listShares.mockReset();
  mocks.listShares.mockImplementation(async () => ({ shares: [], active: 0, max: 5 }));
  mocks.listSharesForCase.mockReset();
  mocks.listSharesForCase.mockImplementation(async () => []);
  mocks.revokeShare.mockReset();
  mocks.revokeShare.mockImplementation(async () => true);
  mocks.hasWebCrypto.mockReturnValue(true);
  mocks.generateKey.mockReset();
  mocks.generateKey.mockImplementation(async () => ({ key: {} as CryptoKey, keyB64: KEY }));
  mocks.encryptHtml.mockReset();
  mocks.encryptHtml.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.ensureFullPhotos.mockReset();
  mocks.ensureFullPhotos.mockImplementation(async () => undefined);
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
  mocks.copy.mockReset();
  mocks.copy.mockImplementation(async () => true);
  useSession.setState({ online: true, licence: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Share a link: the choices', () => {
  it('opens with the words, Highlights chosen, the patient hidden, and the highlights measured', async () => {
    await render();
    expect(body()).toContain('Share a link');
    expect(body()).toContain('Anyone with the link can open this case in a browser. It is stored encrypted on our server; we cannot read it.');
    expect(body()).toContain('Stays open while people keep opening it; ends 7 days after the last open. You can stop it any time.');
    expect((q('[data-testid="share-scope-highlights"]') as HTMLInputElement).checked).toBe(true);
    expect((q('[data-testid="share-scope-full"]') as HTMLInputElement).checked).toBe(false);
    const sw = q('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(body()).toContain("Show the patient's name and details");
    expect(body()).toContain('Name, date of birth, age and file number stay hidden.');
    expect(q('[data-testid="share-size-highlights"]')!.textContent).toBe('about 0.6 MB');
    // The full page is only measured when it is chosen.
    expect(q('[data-testid="share-size-full"]')!.textContent).toBe('');
    expect(mocks.build).toHaveBeenCalledTimes(1);
    expect(mocks.build.mock.calls[0]![3]).toMatchObject({ scope: 'highlights', hidePatient: true });
  });

  it('masks the free-text chief complaint in Highlights by default, and can include it with a toggle', async () => {
    c.patient.cc = 'I do not like the gaps';
    await render();
    expect(body()).toContain('Include the free-text chief complaint');
    expect(mocks.build.mock.calls[0]![3]).toMatchObject({ scope: 'highlights', includeFreeText: false });
    await click(q('[data-testid="share-free-text"]'));
    await settle();
    expect(mocks.build.mock.calls.at(-1)![3]).toMatchObject({ scope: 'highlights', includeFreeText: true });
  });

  it('measures the full case the moment it is chosen', async () => {
    await render();
    await click(q('[data-testid="share-scope-full"]'));
    await settle();
    expect(mocks.build).toHaveBeenCalledTimes(2);
    expect(mocks.build.mock.calls[1]![3]).toMatchObject({ scope: 'full' });
    expect(q('[data-testid="share-size-full"]')!.textContent).toBe('about 2.9 MB');
  });

  it('shows a spinner while measuring and never blocks the dialog', async () => {
    let release!: (v: unknown) => void;
    mocks.build.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await render();
    expect(q('[data-testid="share-size-highlights"]')!.textContent).toContain('Measuring…');
    expect(create().disabled).toBe(false);
    await act(async () => release({ html: '', bytes: 50_000, hasFacePhotos: false }));
    await settle();
    expect(q('[data-testid="share-size-highlights"]')!.textContent).toBe('about 49 KB');
  });

  it('with a face on the page there is no per-case tick: Create is ready, and the one-time promise is asked only when the account never made it', async () => {
    mocks.build.mockImplementation(async () => ({ html: '<html></html>', bytes: 600_000, hasFacePhotos: true }));
    await render();
    expect(q('[data-testid="share-consent"]')).toBeNull();
    expect(body()).not.toContain('Make sure your patient agreed');
    expect(create().disabled).toBe(false);
    await click(create());
    await settle();
    expect(mocks.agree).toHaveBeenCalled();
    expect(mocks.createShare).toHaveBeenCalledTimes(1);
  });

  it('an older account that says no to the one-time promise gets no link', async () => {
    mocks.build.mockImplementation(async () => ({ html: '<html></html>', bytes: 600_000, hasFacePhotos: true }));
    mocks.agree.mockResolvedValueOnce(false);
    await render();
    await click(create());
    await settle();
    expect(mocks.createShare).not.toHaveBeenCalled();
  });

  it('offline: Create is disabled and says why', async () => {
    useSession.setState({ online: false });
    await render();
    expect(create().disabled).toBe(true);
    expect(q('[data-testid="share-offline"]')!.textContent).toBe('Sharing a link needs the internet.');
    expect(mocks.listShares).not.toHaveBeenCalled();
  });
});

describe('Share a link: making the link', () => {
  it('counts as a long job from building until the key is kept (the app does not update itself meanwhile)', async () => {
    const seen: boolean[] = [];
    mocks.createShare.mockImplementationOnce(async () => {
      seen.push(isBusy());
      return dto(NEW_ID);
    });
    await render();
    expect(isBusy()).toBe(false);
    await click(create());
    await settle();
    expect(seen).toEqual([true]);
    expect(isBusy()).toBe(false);
  });

  it('builds, encrypts, uploads, remembers the key on this device, counts the use, and shows the link with the key after the #', async () => {
    await render();
    await click(create());
    await settle();
    expect(mocks.ensureFullPhotos).toHaveBeenCalledWith('case-1', expect.anything());
    expect(mocks.build).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ hidePatient: true, scope: 'highlights' }));
    expect(mocks.encryptHtml).toHaveBeenCalledWith('<html>highlights</html>', expect.anything());
    expect(mocks.createShare).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), expect.objectContaining({ replace: true, scope: 'highlights', hidePatient: true }));
    expect(mocks.remember).toHaveBeenCalledWith(expect.objectContaining({ shareId: NEW_ID, caseId: 'case-1', key: KEY, hidePatient: true, scope: 'highlights' }));
    expect(mocks.track).toHaveBeenCalledWith('share_link', 'endo');
    expect(urlValue()).toBe(`${window.location.origin}/s/${NEW_ID}#${KEY}`);
    expect(urlValue()).toContain('#');
    expect(q('[data-testid="share-url"]')!.getAttribute('dir')).toBe('ltr');
    expect((q('[data-testid="share-url"]') as HTMLInputElement).readOnly).toBe(true);
    expect(body()).toContain('Your link is ready');
    expect(q('[data-testid="share-opened"]')!.textContent).toBe('Not opened yet');
    expect(q('[data-testid="share-status"]')!.textContent).toMatch(/^ends /);
    // On this device, and only here.
    expect((await loadShares('case-1')).map((s) => s.shareId)).toEqual([NEW_ID]);
  });

  it('a device that cannot open its pictures says so in plain words: nothing is built, encrypted, uploaded, counted or remembered', async () => {
    await db.photos.put({ id: 'ph1', caseId: 'case-1', name: 'a.jpg', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: new Blob(['x'], { type: 'image/jpeg' }), thumb: new Blob(['y'], { type: 'image/jpeg' }), mime: 'image/jpeg', createdAt: 1, updatedAt: 1 });
    const asked: string[] = [];
    bindHealth({ check: (r) => void asked.push(r), stuck: () => true });
    try {
      await render();
      mocks.build.mockClear();
      await click(create());
      await settle();
      expect(body()).toContain('Pictures cannot be opened on this device right now. Nothing was charged and nothing was shared. Close CaseCapture and open it again, then try again.');
      expect(mocks.build).not.toHaveBeenCalled();
      expect(mocks.encryptHtml).not.toHaveBeenCalled();
      expect(mocks.createShare).not.toHaveBeenCalled();
      expect(mocks.remember).not.toHaveBeenCalled();
      expect(mocks.track).not.toHaveBeenCalledWith('share_link', expect.anything());
      expect(asked).toContain('guard');
    } finally {
      bindHealth(null);
    }
  });

  it('the switch decides what is hidden; "Full case" decides what is built', async () => {
    await render();
    await click(q('[role="switch"]'));
    await click(q('[data-testid="share-scope-full"]'));
    await click(create());
    await settle();
    expect(mocks.build).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ hidePatient: false, scope: 'full' }));
    expect(mocks.remember).toHaveBeenCalledWith(expect.objectContaining({ hidePatient: false, scope: 'full' }));
  });

  it('the WhatsApp button opens a chat with a short line and the link', async () => {
    await render();
    await click(create());
    await settle();
    const wa = q('[data-testid="share-whatsapp"]') as HTMLAnchorElement;
    expect(wa.getAttribute('target')).toBe('_blank');
    expect(wa.getAttribute('rel')).toContain('noopener');
    expect(wa.href.startsWith('https://wa.me/?text=')).toBe(true);
    const text = decodeURIComponent(wa.href.split('?text=')[1]!);
    // the line that goes before the link is the chat preview's (the dentist's name and the specialty; never the patient's name)
    expect(text).toMatch(/shared an? .+ case with you:\n/);
    expect(text).toContain(urlValue()!);
    expect(text).not.toContain('Mona');
  });

  it('sends the chat preview card of the new link right after it is made: its id, no patient name by default, no photo', async () => {
    await render();
    await click(create());
    await settle();
    expect(mocks.sendPreview).toHaveBeenCalledTimes(1);
    expect(mocks.sendPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'share', id: NEW_ID, showName: false, choice: null }));
    // nothing is kept on the case when the dentist picked nothing
    expect(mocks.commitPreview).not.toHaveBeenCalled();
  });

  it('the patient\'s first name goes into the card only when the dentist switched the name on', async () => {
    await render();
    await click(q('[role="switch"]'));
    await click(create());
    await settle();
    expect(mocks.sendPreview).toHaveBeenCalledWith(expect.objectContaining({ id: NEW_ID, showName: true }));
  });

  it('every photo is offered (a face too), is used only with the patient\'s tick, and the pick is kept on the case', async () => {
    const sp = getSpecialty(c.specialty);
    const cats = photoCategoriesFor(sp);
    const mouth = cats.find((x) => x.kind === 'intra')!.id;
    const face = cats.find((x) => x.kind === 'profile')!.id; // the cover / profile group is a face picture too
    const rec = (id: string, category: string, order: number) => ({ id, caseId: 'case-1', name: id + '.jpg', category, order, cover: false, w: 4, h: 3, blob: new Blob(['x'], { type: 'image/jpeg' }), thumb: new Blob(['y'], { type: 'image/jpeg' }), mime: 'image/jpeg', createdAt: 1 }) as PhotoRecord;
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    await render(true, [rec('mouth1', mouth, 0), rec('face1', face, 1)]);
    const offered = all('[data-testid="chat-preview-photo"]').map((e) => e.getAttribute('data-photo-id'));
    expect(offered).toEqual(['mouth1', 'face1']);
    // picked: no tick is asked; the choice (the photo and the moment it was picked) is kept on the case and sent
    await click(all('[data-testid="chat-preview-photo"]')[0]!);
    expect(q('[data-testid="chat-preview-consent"]')).toBeNull();
    await click(create());
    await settle();
    expect(mocks.commitPreview).toHaveBeenCalledWith('case-1', { id: 'mouth1', at: expect.any(Number) });
    expect(mocks.sendPreview).toHaveBeenLastCalledWith(expect.objectContaining({ id: NEW_ID, choice: { id: 'mouth1', at: expect.any(Number) } }));
    created.mockRestore();
  });

  it('Share only appears where the browser can share', async () => {
    await render();
    await click(create());
    await settle();
    expect(btn('Share')).toBeUndefined();
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    Object.defineProperty(navigator, 'share', { value: vi.fn(async () => undefined), configurable: true });
    try {
      await render();
      await click(create());
      await settle();
      await click(btn('Share'));
      expect((navigator.share as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ url: urlValue() });
    } finally {
      delete (navigator as { share?: unknown }).share;
    }
  });

  it('Copy puts the whole link on the clipboard and says so', async () => {
    await render();
    await click(create());
    await settle();
    await click(btn('Copy'));
    expect(mocks.copy).toHaveBeenCalledWith(expect.stringMatching(/^.+ shared an? .+ case with you:\n/));
    expect(mocks.copy).toHaveBeenCalledWith(expect.stringContaining(urlValue()!));
    expect(mocks.toast).toHaveBeenCalledWith('Link copied', { tone: 'ok' });
  });

  it('Open opens the link in a new tab without giving it this page', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await render();
    await click(create());
    await settle();
    await click(btn('Open'));
    expect(open).toHaveBeenCalledWith(urlValue(), '_blank', 'noopener');
  });

  it('Remove asks, stops the link on the server, forgets the key, and says so', async () => {
    await render();
    await click(create());
    await settle();
    await click(btn('Remove'));
    await settle();
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remove this link?', danger: true }));
    expect(mocks.revokeShare).toHaveBeenCalledWith(NEW_ID);
    expect(await loadShares('case-1')).toEqual([]);
    expect(mocks.toast).toHaveBeenCalledWith('Link removed', { tone: 'ok' });
    // Back to the choices.
    expect(q('[data-testid="share-create"]')).not.toBeNull();
  });

  it('Remove changes nothing when the dentist says no', async () => {
    mocks.confirm.mockImplementation(async () => false);
    await render();
    await click(create());
    await settle();
    await click(btn('Remove'));
    await settle();
    expect(mocks.revokeShare).not.toHaveBeenCalled();
    expect((await loadShares('case-1')).length).toBe(1);
  });

  it('closing while the page is being made stops it before anything is uploaded', async () => {
    let release!: (v: unknown) => void;
    const page = { html: '<html></html>', bytes: 600_000, hasFacePhotos: false };
    // the first build is the measuring on open; the second is the real one, which waits
    mocks.build.mockImplementationOnce(async () => page).mockImplementationOnce(() => new Promise((r) => (release = r)));
    await render();
    await click(create());
    await settle();
    expect(q('[data-testid="share-progress"]')!.textContent).toContain('Building the page…');
    await click(btn('Cancel'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await act(async () => release(page));
    await settle();
    expect(mocks.createShare).not.toHaveBeenCalled();
    expect(mocks.remember).not.toHaveBeenCalled();
  });
});

describe('Share a link: the case already has a link', () => {
  async function seedOld() {
    await rememberShare(local(OLD_ID, 'case-1', { createdAt: Date.now() - 5000 }));
    mocks.listShares.mockImplementation(async () => ({ shares: [dto(OLD_ID, { firstOpenedAt: Date.now() - 3_600_000, openCount: 3, diesAt: Date.now() + 23 * 3_600_000 })], active: 1, max: 5 }));
  }

  it('shows it at the top with how often it was opened and when it stops, and warns that a new one replaces it', async () => {
    await seedOld();
    await render();
    const card = q('[data-testid="share-existing"] [data-testid="share-link-card"]')!;
    expect(card.querySelector<HTMLInputElement>('input')!.value).toBe(`${window.location.origin}/s/${OLD_ID}#${KEY}`);
    // the count is the chip (an eye and the words), then the quieter rest of the line
    const chip = card.querySelector('[data-testid="share-opened"]')!;
    expect(chip.textContent).toBe('Opened 3 times');
    expect(chip.getAttribute('data-opened')).toBe('true');
    expect(chip.querySelector('svg')).not.toBeNull();
    expect(card.querySelector('[data-testid="share-status"]')!.textContent).toMatch(/^first opened .+ · ends .+ unless opened again$/);
    expect(body()).toContain('Making a new link replaces this one.');
    expect(body()).toContain('Keep the old link too');
  });

  it('a link nobody opened says so', async () => {
    await rememberShare(local(OLD_ID, 'case-1'));
    mocks.listShares.mockImplementation(async () => ({ shares: [dto(OLD_ID)], active: 1, max: 5 }));
    await render();
    expect(q('[data-testid="share-existing"] [data-testid="share-opened"]')!.textContent).toBe('Not opened yet');
    expect(q('[data-testid="share-existing"] [data-testid="share-opened"]')!.getAttribute('data-opened')).toBe('false');
    expect(q('[data-testid="share-existing"] [data-testid="share-status"]')!.textContent).toMatch(/^ends /);
  });

  it('a link the server no longer knows (it expired) is not shown and its key is dropped', async () => {
    await rememberShare(local(OLD_ID, 'case-1'));
    await render();
    expect(q('[data-testid="share-existing"]')).toBeNull();
    await settle();
    expect(await loadShares('case-1')).toEqual([]);
  });

  it('a new link stops the old one and forgets its key', async () => {
    await seedOld();
    await render();
    await click(create());
    await settle();
    expect(mocks.revokeShare).toHaveBeenCalledWith(OLD_ID);
    expect((await loadShares('case-1')).map((s) => s.shareId)).toEqual([NEW_ID]);
  });

  it('with "Keep the old link too" ticked, the old link stays', async () => {
    await seedOld();
    await render();
    await click(q('[data-testid="share-keep"]'));
    await click(create());
    await settle();
    expect(mocks.revokeShare).not.toHaveBeenCalled();
    expect((await loadShares('case-1')).map((s) => s.shareId).sort()).toEqual([NEW_ID, OLD_ID].sort());
  });

  it('offline it still shows the link from this device, with the latest it can stop', async () => {
    useSession.setState({ online: false });
    await rememberShare(local(OLD_ID, 'case-1'));
    await render();
    expect(q('[data-testid="share-existing"] [data-testid="share-status"]')!.textContent).toMatch(/^Ends by /);
  });
});

describe('Share a link: when it cannot be made', () => {
  const problem = () => q('[data-testid="share-problem"]');

  it('a page over 10 MB says its size and offers Highlights', async () => {
    mocks.build.mockImplementation(async (_c, _sp, _p, o: { scope: string }) => ({ html: '<html></html>', bytes: o.scope === 'full' ? 11 * 1024 * 1024 : 500_000, hasFacePhotos: false }));
    await render();
    await click(q('[data-testid="share-scope-full"]'));
    await settle();
    await click(create());
    await settle();
    expect(problem()!.textContent).toContain('too big to send as a link (11.0 MB; the most is 10.0 MB)');
    expect(problem()!.textContent).toContain('hide some photo groups in the slides step');
    expect(mocks.createShare).not.toHaveBeenCalled();
    await click(btn('Try Highlights'));
    expect((q('[data-testid="share-scope-highlights"]') as HTMLInputElement).checked).toBe(true);
    expect(problem()).toBeNull();
  });

  it('the server saying "too large" shows the same advice', async () => {
    mocks.createShare.mockRejectedValue(new ShareCreateError('too_large'));
    await render();
    await click(create());
    await settle();
    expect(problem()!.getAttribute('data-problem')).toBe('too_large');
    expect(problem()!.textContent).toContain('This case is too big to send as a link.');
  });

  it('the daily limit says to try tomorrow', async () => {
    mocks.createShare.mockRejectedValue(new ShareCreateError('limit_daily'));
    await render();
    await click(create());
    await settle();
    expect(problem()!.textContent).toContain("You have reached today's limit for new links. Try again tomorrow.");
  });

  it('5 of 5 live links: the full box is there at once (Create is off), lists them, each with Remove, and frees the way once one is removed', async () => {
    const five = Array.from({ length: 5 }, (_, i) => dto(`LIVELIVELIVELIV${i}`, { createdAt: Date.now() - (i + 1) * 1000 }));
    let live = [...five];
    mocks.listShares.mockImplementation(async () => ({ shares: [...live], active: live.length, max: 5 }));
    mocks.revokeShare.mockImplementation(async (id: string) => {
      live = live.filter((d) => d.id !== id);
      return true;
    });
    await render();
    await settle();
    expect(q('[data-testid="share-full"]')!.textContent).toContain('holds 5 live links. Pro holds 15.');
    expect(create().disabled).toBe(true); // nothing can be made while the places are used up
    const rows = all('[data-testid="share-limit-list"] li[data-share-id]');
    expect(rows).toHaveLength(5);
    expect(rows.filter((r) => r.textContent!.includes('Made on another device'))).toHaveLength(5);
    await click(rows[1]!.querySelector('button'));
    await settle();
    expect(mocks.revokeShare).toHaveBeenCalledWith('LIVELIVELIVELIV1');
    expect(q('[data-testid="share-full"]')).toBeNull();
    expect(q('[data-testid="share-meter"]')!.textContent).toContain('4 of 5 live links');
    // The way is free again.
    await click(create());
    await settle();
    expect(urlValue()).toContain(NEW_ID);
  });

  it('a browser without Web Crypto is told what to do, and nothing is built', async () => {
    mocks.hasWebCrypto.mockReturnValue(false);
    await render();
    mocks.build.mockClear();
    await click(create());
    await settle();
    expect(problem()!.getAttribute('data-problem')).toBe('crypto');
    expect(problem()!.textContent).toContain('secure (https) page');
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it('any other failure says to check the connection and offers Try again, which works', async () => {
    mocks.createShare.mockRejectedValueOnce(new Error('boom'));
    await render();
    await click(create());
    await settle();
    expect(problem()!.textContent).toContain('The link could not be made. Check your connection and try again.');
    await click(btn('Try again'));
    await settle();
    expect(urlValue()).toContain(NEW_ID);
  });

  it('photos that cannot be completed stop the share with the reason', async () => {
    const { FullPhotosError } = await import('@/features/drive/fullPhotos');
    mocks.ensureFullPhotos.mockRejectedValueOnce(new FullPhotosError('offline', 2));
    await render();
    await click(create());
    await settle();
    expect(problem()!.getAttribute('data-problem')).toBe('photos');
    expect(mocks.createShare).not.toHaveBeenCalled();
  });

  it('a face found only when the real page is built needs no tick either', async () => {
    let calls = 0;
    mocks.build.mockImplementation(async () => ({ html: '<html></html>', bytes: 500_000, hasFacePhotos: ++calls > 1 }));
    await render();
    await click(create());
    await settle();
    expect(q('[data-testid="share-consent"]')).toBeNull();
    expect(mocks.createShare).toHaveBeenCalledTimes(1);
  });
});

describe('Share a link in Arabic', () => {
  it('is Arabic, and the link stays left to right', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(body()).toContain('مشاركة رابط');
    expect(body()).toContain('يبقى الرابط مفتوحًا ما دام الناس يفتحونه، وينتهي بعد 7 أيام من آخر فتح. يمكنك إيقافه في أي وقت.');
    expect(create().textContent).toBe('إنشاء الرابط');
    expect(q('[data-testid="share-size-highlights"]')!.textContent).toBe('حوالي 0.6 ميغابايت');
    await click(create());
    await settle();
    expect(body()).toContain('رابطك جاهز');
    expect(q('[data-testid="share-url"]')!.getAttribute('dir')).toBe('ltr');
    expect(btn('نسخ')).toBeDefined();
  });

  it('counts the opens with the right plural form', async () => {
    await i18n.changeLanguage('ar');
    const states: [number, string][] = [
      [1, 'فُتح مرة واحدة'],
      [2, 'فُتح مرتين'],
      [3, 'فُتح 3 مرات'],
      [11, 'فُتح 11 مرة'],
    ];
    for (const [count, text] of states) {
      await rememberShare(local(OLD_ID, 'case-1'));
      mocks.listShares.mockImplementation(async () => ({ shares: [dto(OLD_ID, { firstOpenedAt: Date.now() - 1000, openCount: count })], active: 1, max: 5 }));
      await render();
      expect(q('[data-testid="share-existing"] [data-testid="share-opened"]')!.textContent, String(count)).toBe(text);
      await act(async () => root!.unmount());
      host!.remove();
      document.body.innerHTML = '';
      root = host = null;
    }
  });
});

describe('Share a link: anonymous counts (feature, specialty only)', () => {
  const calls = (feature: string) => mocks.track.mock.calls.filter((a) => (a as unknown[])[0] === feature);

  it('counts "share dialog opened" once per opening, with the specialty', async () => {
    await render();
    expect(calls('share_link_open')).toEqual([['share_link_open', 'endo']]);
    await settle();
    expect(calls('share_link_open')).toHaveLength(1);
  });

  it('counts nothing while the dialog is closed', async () => {
    await render(false);
    expect(calls('share_link_open')).toHaveLength(0);
  });

  it('counts each tap on Copy once, and each tap on WhatsApp once', async () => {
    await render();
    await click(create());
    await settle();
    await click(btn('Copy'));
    expect(calls('share_link_copy')).toEqual([['share_link_copy', 'endo']]);
    await click(btn('Copy'));
    expect(calls('share_link_copy')).toHaveLength(2);
    expect(calls('share_link_whatsapp')).toHaveLength(0);
    await click(q('[data-testid="share-whatsapp"]'));
    expect(calls('share_link_whatsapp')).toEqual([['share_link_whatsapp', 'endo']]);
  });

  it('counts the phone share sheet once when it took the link, not when it was closed', async () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      await render();
      await click(create());
      await settle();
      await click(btn('Share'));
      expect(calls('export_share_sheet')).toEqual([['export_share_sheet', 'endo']]);
      share.mockRejectedValueOnce(new DOMException('closed', 'AbortError'));
      await click(btn('Share'));
      expect(calls('export_share_sheet')).toHaveLength(1);
    } finally {
      delete (navigator as { share?: unknown }).share;
    }
  });
});


describe('Share a link: the open count stays fresh while the dialog is open', () => {
  const calls = () => mocks.listSharesForCase.mock.calls.length;
  const tick = async (ms: number) => {
    await act(async () => void vi.advanceTimersByTime(ms));
    await settle();
  };
  const chip = () => q('[data-testid="share-existing"] [data-testid="share-opened"]')?.textContent;
  async function seed(openCount: number) {
    await rememberShare(local(OLD_ID, 'case-1'));
    mocks.listSharesForCase.mockImplementation(async () => [dto(OLD_ID, { firstOpenedAt: openCount ? Date.now() - 1000 : null, openCount })]);
  }
  let hidden = false;
  beforeEach(() => {
    hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'hidden');
  });

  it('asks again every 30 seconds and shows the new number', async () => {
    await seed(3);
    await render();
    expect(chip()).toBe('Opened 3 times');
    const first = calls();
    await seed(4);
    await tick(29_000);
    expect(calls()).toBe(first);
    await tick(1_000);
    expect(calls()).toBe(first + 1);
    expect(chip()).toBe('Opened 4 times');
    await tick(30_000);
    expect(calls()).toBe(first + 2);
  });

  it('asks again when the window gets the focus back, and not while the tab is hidden', async () => {
    await seed(0);
    await render();
    expect(chip()).toBe('Not opened yet');
    const first = calls();
    await seed(1);
    hidden = true;
    await tick(60_000);
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(calls()).toBe(first); // nothing is asked of a tab nobody sees
    hidden = false;
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(calls()).toBe(first + 1);
    expect(chip()).toBe('Opened once');
  });

  it('the link just made shows the newest number too', async () => {
    await render();
    await click(create());
    await settle();
    expect(q('[data-testid="share-opened"]')!.textContent).toBe('Not opened yet');
    mocks.listSharesForCase.mockImplementation(async () => [dto(NEW_ID, { firstOpenedAt: Date.now(), openCount: 2 })]);
    await tick(30_000);
    expect(q('[data-testid="share-done"] [data-testid="share-opened"]')!.textContent).toBe('Opened 2 times');
  });

  it('stops asking when the dialog closes, and when the connection is lost', async () => {
    await seed(1);
    await render();
    const first = calls();
    useSession.setState({ online: false });
    await settle();
    await tick(90_000);
    expect(calls()).toBe(first);
    useSession.setState({ online: true });
    await settle();
    await act(async () => root!.render(<ShareDialog open={false} onOpenChange={onOpenChange} c={c} sp={getSpecialty(c.specialty)} photos={[]} />));
    const closed = calls();
    await tick(90_000);
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(calls()).toBe(closed);
  });
});
