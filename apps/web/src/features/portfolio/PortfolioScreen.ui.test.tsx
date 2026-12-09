import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortfolioCaseDto, PortfolioMineResponse, PortfolioPageDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useSettings } from '@/app/stores';
import { deriveJourney, putMark, writeJourney } from '@/features/cases/journey';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase } from '@/features/export/preview/fixtures';

const mocks = vi.hoisted(() => ({
  getMine: vi.fn(),
  savePage: vi.fn(),
  addCase: vi.fn(),
  patchCase: vi.fn(),
  removeCase: vi.fn(),
  deletePage: vi.fn(),
  checkHandle: vi.fn(),
  reencode: vi.fn(),
  confirm: vi.fn(),
  track: vi.fn(),
}));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getMine: mocks.getMine, savePage: mocks.savePage, addCase: mocks.addCase, patchCase: mocks.patchCase, removeCase: mocks.removeCase, deletePage: mocks.deletePage, checkHandle: mocks.checkHandle }));
vi.mock('@/features/agreement/agreement', () => ({ ensureAgreement: async () => true, recordAgreement: async () => undefined }));
vi.mock('./pictures', async (orig) => ({ ...(await orig<typeof import('./pictures')>()), reencodeInBrowser: mocks.reencode }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), confirmDialog: mocks.confirm }));
vi.mock('@/features/photos/thumbUrl', () => ({ thumbUrl: () => 'blob:test' }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));

import PortfolioScreen from './PortfolioScreen';
import { usePortfolio } from './store';

vi.setConfig({ testTimeout: 60000 });

const caseDto = (i: number): PortfolioCaseDto => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  caseRef: `00000000-0000-4000-8000-0000000001${i}0`,
  position: i - 1,
  title: `Case number ${i}`,
  specialty: 'cosmetic',
  month: '2026-10',
  highlights: { plan: [], done: [] },
  pictures: [{ key: 'a'.repeat(48), role: 'before' }],
  consentAt: 1,
  createdAt: 1,
});
const pageDto = (over: Partial<PortfolioPageDto> = {}): PortfolioPageDto => ({
  handle: 'dr-sara',
  name: 'Dr. Sara Hassan',
  clinic: 'Smile Dental Clinic',
  city: 'Cairo',
  specialty: 'cosmetic',
  whatsappOn: false,
  whatsapp: null,
  published: true,
  takenDown: false,
  openCount: 4,
  createdAt: 1,
  updatedAt: 1,
  handleChangeableAt: null,
  cases: [caseDto(1), caseDto(2), caseDto(3)],
  ratingOn: false,
  rating: null,
  testimonials: [],
  ...over,
});
const mineOf = (page: PortfolioPageDto | null, done = 12): PortfolioMineResponse => ({ enabled: true, unlock: { done, need: 10, open: done >= 10 }, page });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const $ = (id: string) => (host!.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? document.querySelector<HTMLElement>(`[data-testid="${id}"]`));
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await settle();
};
const byLabel = (label: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);
const type = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(450);
};

async function show(path = '/portfolio') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <PortfolioScreen />
      </MemoryRouter>,
    ),
  );
  await settle(80);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL ??= () => 'blob:test';
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `portfolio-screen-${++n}`;
  await openUserDb(userId);
  useSession.setState({ user: { id: userId, name: 'Sara Hassan', city: 'Cairo', mainSpecialty: 'cosmetic' } as never, status: 'signedIn' });
  useSettings.setState({ doctor: 'Sara Hassan', clinic: 'Smile Dental Clinic', clinicWhatsApp: '' } as never);
  usePortfolio.setState({ userId: null, mine: null, loading: true, offline: false, at: 0 });
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.track.mockResolvedValue(undefined);
  mocks.confirm.mockResolvedValue(true);
  mocks.savePage.mockResolvedValue(pageDto());
  mocks.patchCase.mockResolvedValue(mineOf(pageDto()));
  mocks.removeCase.mockResolvedValue({ ok: true });
  mocks.checkHandle.mockResolvedValue({ ok: true, reason: null });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  closeUserDb();
  await deleteUserDb(userId);
});

describe('before the portfolio exists', () => {
  it('under 10 cases it says when it opens, and the owner switch off says it is not available', async () => {
    mocks.getMine.mockResolvedValue(mineOf(null, 6));
    await show();
    expect(host!.textContent).toContain('Opens at 10 cases');
    expect(host!.textContent).toContain('You have finished 6 of 10');
    await act(async () => root!.unmount());
    host!.remove();
    usePortfolio.setState({ userId: null, mine: null, loading: true, at: 0 });
    mocks.getMine.mockResolvedValue({ ...mineOf(null), enabled: false });
    await show();
    expect(host!.textContent).toContain('The public portfolio is not available right now.');
  });

  it('unlocked: the form is filled from the profile, suggests an address, checks it, and creates a page that is not published yet', async () => {
    mocks.getMine.mockResolvedValue(mineOf(null));
    await show();
    const form = $('portfolio-setup')!;
    expect((form.querySelector('#pf-name') as HTMLInputElement).value).toBe('Dr. Sara Hassan');
    expect((form.querySelector('#pf-clinic') as HTMLInputElement).value).toBe('Smile Dental Clinic');
    const handle = form.querySelector('#portfolio-handle') as HTMLInputElement;
    expect(handle.value).toBe('sara-hassan');
    await type(handle, 'Dr-Sara!');
    expect(handle.value).toBe('dr-sara');
    expect(mocks.checkHandle).toHaveBeenLastCalledWith('dr-sara');
    expect(form.textContent).toContain('This address is free.');
    mocks.checkHandle.mockResolvedValue({ ok: false, reason: 'taken' });
    await type(handle, 'dr-taken');
    expect(form.textContent).toContain('This address is taken.');
    await type(handle, 'dr-sara');
    mocks.checkHandle.mockResolvedValue({ ok: true, reason: null });
    mocks.getMine.mockResolvedValue(mineOf(pageDto({ published: false, cases: [] })));
    await click(form.querySelector('button[type="submit"]'));
    expect(mocks.savePage).toHaveBeenCalledWith({ handle: 'dr-sara', name: 'Dr. Sara Hassan', clinic: 'Smile Dental Clinic', city: 'Cairo', specialty: 'cosmetic', whatsappOn: false, whatsapp: null, published: false });
    expect($('portfolio-manage')).not.toBeNull();
  });
});

describe('the managed page', () => {
  it('shows the link, the status and how often it was opened', async () => {
    mocks.getMine.mockResolvedValue(mineOf(pageDto()));
    await show();
    expect($('portfolio-link')!.textContent).toBe(`${window.location.origin}/dr/dr-sara`);
    expect($('portfolio-status')!.textContent).toBe('Published');
    expect($('portfolio-opens')!.textContent).toBe('Opened 4 times');
    expect(host!.textContent).toContain('3 of 12');
  });

  it('the WhatsApp switch is off and explains where to set the number; with a number it saves the choice', async () => {
    mocks.getMine.mockResolvedValue(mineOf(pageDto()));
    await show();
    const sw = host!.querySelector('#pf-wa') as HTMLButtonElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.disabled).toBe(true);
    expect(host!.textContent).toContain('Add your clinic WhatsApp number in Settings first.');
    await act(async () => root!.unmount());
    host!.remove();
    useSettings.setState({ clinicWhatsApp: '+201001234567' } as never);
    await show();
    await click(host!.querySelector('#pf-wa'));
    expect(mocks.savePage).toHaveBeenCalledWith(expect.objectContaining({ whatsappOn: true, whatsapp: '+201001234567' }));
  });

  it('reorders with the move buttons (the first cannot go up, the last cannot go down) and takes a case off after a question', async () => {
    mocks.getMine.mockResolvedValue(mineOf(pageDto()));
    await show();
    const rows = [...host!.querySelectorAll('[data-testid="portfolio-case-row"]')];
    expect(rows).toHaveLength(3);
    expect((rows[0]!.querySelector('[aria-label="Move up"]') as HTMLButtonElement).disabled).toBe(true);
    expect((rows[2]!.querySelector('[aria-label="Move down"]') as HTMLButtonElement).disabled).toBe(true);
    await click(rows[1]!.querySelector('[aria-label="Move up"]'));
    expect(mocks.patchCase).toHaveBeenCalledWith(caseDto(2).id, { position: 0 });
    await click(rows[0]!.querySelector('[aria-label^="Take off"]'));
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Take this case off your page?', danger: true }));
    expect(mocks.removeCase).toHaveBeenCalledWith(caseDto(1).id);
    expect(mocks.track).toHaveBeenCalledWith('portfolio_case_remove', 'cosmetic');
  });

  it('a case is not removed when the dentist says no; a full page cannot add more', async () => {
    mocks.confirm.mockResolvedValue(false);
    mocks.getMine.mockResolvedValue(mineOf(pageDto({ cases: Array.from({ length: 12 }, (_, i) => ({ ...caseDto(1), id: `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`, caseRef: `r${i}` })) })));
    await show();
    await click(host!.querySelector('[aria-label^="Take off"]'));
    expect(mocks.removeCase).not.toHaveBeenCalled();
    expect(($('portfolio-add') as HTMLButtonElement).disabled).toBe(true);
    expect(host!.textContent).toContain('Your page is full (12 cases).');
  });

  it('offline: the last copy is shown and a change says it needs the internet', async () => {
    mocks.getMine.mockResolvedValueOnce(mineOf(pageDto()));
    await show();
    usePortfolio.setState({ offline: true });
    await settle();
    expect(host!.textContent).toContain('You are offline. This is the last copy; changes need the internet.');
    expect(($('portfolio-add') as HTMLButtonElement).disabled).toBe(true);
    await click(byLabel('Unpublish the page'));
    expect(mocks.savePage).not.toHaveBeenCalled();
  });

  it('unpublish keeps the choices; delete asks first', async () => {
    mocks.getMine.mockResolvedValue(mineOf(pageDto()));
    await show();
    await click(byLabel('Unpublish the page'));
    expect(mocks.savePage).toHaveBeenCalledWith(expect.objectContaining({ published: false }));
    await click(byLabel('Delete the page'));
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Delete your public page?' }));
    expect(mocks.deletePage).toHaveBeenCalledTimes(1);
  });

  it('a page taken down by our team says so and cannot be published', async () => {
    mocks.getMine.mockResolvedValue(mineOf(pageDto({ published: false, takenDown: true })));
    await show();
    expect($('portfolio-status')!.textContent).toBe('Taken down by our team');
    expect((byLabel('Publish the page') as HTMLButtonElement).disabled).toBe(true);
  });
});

/** A finished case in the dentist's own database: every step done, completed, a before and an after picture. */
async function seedFinished(title: string) {
  const f = fixtureCase('cosmetic', { photoCount: 4 });
  // Every fixture uses the same photo ids; each case here gets its own.
  const tag = title.replace(/\W/g, '');
  const was = f.photos.map((p) => p.id);
  f.photos.forEach((p, i) => ((p.id = `${tag}-${was[i]}`), (p.caseId = f.c.id)));
  f.c.heroId = f.photos[0]!.id;
  f.c.syncId = crypto.randomUUID();
  const cats = photoCategoriesFor(f.sp);
  f.photos[0]!.category = cats.find((x) => x.kind === 'face')!.id;
  f.photos[1]!.category = cats.find((x) => x.kind === 'final')!.id;
  f.c.beforeIds = [f.photos[0]!.id];
  f.c.afterIds = [f.photos[1]!.id];
  f.c.status = 'completed';
  f.c.widgets = {};
  f.c.casetype = title;
  f.c.patient = { name: 'Mona Hassan Ali', age: '31', dob: '1994-03-17', gender: 'Female', cc: 'Pain', fileNo: 'FILE-84217', phone: '+201001234567' };
  let j = f.c.journey;
  for (const s of deriveJourney(f.c, f.sp).stages) for (const x of s.steps) j = putMark(j, `${s.id}|${x.key}`, { s: 'done', at: Date.UTC(2026, 9, 12) }, Date.UTC(2026, 9, 12));
  writeJourney(f.c, j);
  for (const p of f.photos) {
    p.blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    p.thumb = p.blob;
  }
  await db.cases.put(f.c);
  await db.photos.bulkPut(f.photos);
  return f;
}

describe('adding cases', () => {
  it('lists finished cases tickable and the others greyed with their plain reason, then reviews and publishes with the patient agreement', async () => {
    const ready = await seedFinished('Smile makeover');
    const notDone = await seedFinished('Single implant crown');
    notDone.c.status = 'active';
    notDone.c.afterIds = [];
    notDone.photos[1]!.category = 'unused';
    await db.cases.put(notDone.c);
    await db.photos.put(notDone.photos[1]!);
    mocks.getMine.mockResolvedValue(mineOf(pageDto({ published: false, cases: [] })));
    mocks.reencode.mockImplementation(async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }));
    mocks.addCase.mockResolvedValue(caseDto(1));
    await show();
    await click($('portfolio-add'));
    const rows = [...document.querySelectorAll('[data-case-row]')];
    expect(rows).toHaveLength(2);
    const readyRow = rows.find((r) => r.textContent?.includes('Smile makeover'))!;
    const greyRow = rows.find((r) => r.textContent?.includes('Single implant crown'))!;
    expect(readyRow.getAttribute('data-ready')).not.toBeNull();
    expect(readyRow.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(greyRow.getAttribute('data-ready')).toBeNull();
    expect(greyRow.querySelector('input[type="checkbox"]')).toBeNull();
    expect(greyRow.textContent).toMatch(/No after picture yet|Not finished yet|Mark the case as completed/);
    expect(document.body.textContent).toContain('Patient names are never shown.');
    expect((document.querySelector('[data-testid="portfolio-pick-add"]') as HTMLButtonElement).disabled).toBe(true);

    await click(readyRow.querySelector('input[type="checkbox"]'));
    await click($('portfolio-pick-add'));
    await settle(300);
    // The review: pictures, title, lines; no per-case tick (the promise was made once, at sign-up).
    expect($('portfolio-review')).not.toBeNull();
    expect((document.querySelector('#portfolio-title') as HTMLInputElement).value.length).toBeGreaterThan(1);
    const publish = $('portfolio-publish') as HTMLButtonElement;
    expect($('portfolio-consent')).toBeNull();
    expect(publish.disabled).toBe(false);
    await click(publish);
    await settle(200);

    expect(mocks.addCase).toHaveBeenCalledTimes(1);
    const [body, blobs] = mocks.addCase.mock.calls[0]!;
    expect(body.consent).toBe(true);
    expect(body.caseRef).toBe(ready.c.syncId);
    expect(body.pictures.map((p: { role: string }) => p.role)).toEqual(['before', 'after']);
    expect(blobs).toHaveLength(2);
    expect(mocks.reencode).toHaveBeenCalledTimes(2);
    const sent = JSON.stringify(body);
    for (const secret of ['Mona', 'Hassan Ali', 'FILE-84217', '1994', '01001234567']) expect(sent).not.toContain(secret);
    // The first case makes the page go live; both events were counted.
    expect(mocks.savePage).toHaveBeenCalledWith(expect.objectContaining({ published: true }));
    expect(mocks.track).toHaveBeenCalledWith('portfolio_case_add', 'cosmetic');
    expect(mocks.track).toHaveBeenCalledWith('portfolio_publish');
  });

  it('says why when the server refuses (the page is full) and sends nothing twice', async () => {
    await seedFinished('Smile makeover');
    mocks.getMine.mockResolvedValue(mineOf(pageDto({ published: true, cases: [] })));
    mocks.reencode.mockResolvedValue(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]));
    const { ApiError } = await import('@/features/auth/api');
    mocks.addCase.mockRejectedValue(new ApiError(409, 'portfolio_full', 'full'));
    await show('/portfolio?add=1');
    await settle(200);
    await click(document.querySelector('[data-case-row][data-ready] input[type="checkbox"]'));
    await click($('portfolio-pick-add'));
    await settle(300);
    await click($('portfolio-publish'));
    await settle(150);
    expect(document.body.textContent).toContain('Your page is full.');
    expect(mocks.savePage).not.toHaveBeenCalled();
  });
});
