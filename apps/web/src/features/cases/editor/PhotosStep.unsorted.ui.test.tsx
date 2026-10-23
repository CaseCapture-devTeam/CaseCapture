import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { PHONE_QUERY } from '@/lib/hooks';
import { installPhotoLayout } from '@/test/photoLayout';
import { installFrames, removeFrames } from '@/test/frames';
import { LightboxHost, useLightbox } from '@/ui/Lightbox';
import { PhotosStep } from './PhotosStep';

/**
 * "Not sorted yet": the photos the sorter was NOT sure about wait in their own group at the top of the Photos step, with one-tap category chips and "All these are...".
 */
const store = vi.hoisted(() => ({ rows: [] as PhotoRecord[] }));
const svc = vi.hoisted(() => ({
  recategorize: vi.fn(async (p: PhotoRecord, to: string, _specialty: string, _cats?: unknown) => {
    store.rows = store.rows.map((x) => (x.id === p.id ? { ...x, category: to, unsure: undefined } : x));
  }),
  // "Sort these photos": files every waiting photo under extraoral
  resortUnsorted: vi.fn(async (photos: PhotoRecord[]) => {
    const ids = new Set(photos.filter((p) => p.unsure).map((p) => p.id));
    store.rows = store.rows.map((x) => (ids.has(x.id) ? { ...x, category: 'extraoral', unsure: undefined } : x));
    return { sorted: ids.size, remaining: 0, availability: 'ok' };
  }),
}));
// what the browser test says, and the session's single problem report
const sorterEnv = vi.hoisted(() => ({ now: 'ok' as 'ok' | 'canvas_protected' | 'engine_failed' | 'low_memory_light', report: vi.fn(async () => true) }));
vi.mock('@/features/photos/sorter/availability', async (orig) => ({ ...(await orig<typeof import('@/features/photos/sorter/availability')>()), sorterAvailability: vi.fn(async () => sorterEnv.now) }));
vi.mock('@/features/issues/reporting', async (orig) => ({ ...(await orig<typeof import('@/features/issues/reporting')>()), reportSorterUnavailable: sorterEnv.report }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackAlbumStoryView: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('ortho'));
const photo = (n: number, category: string, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `IMG-2026080${n}-WA000${n}.jpg`, category, order: n, cover: false, w: 4, h: 3, blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
let unlayout: (() => void) | null = null;
const realMatchMedia = window.matchMedia;
const refresh = vi.fn(async () => useEditor.setState({ photos: [...store.rows] }));

function setPhone(on: boolean) {
  window.matchMedia = ((q: string) => ({ matches: on && q === PHONE_QUERY, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  svc.recategorize.mockClear();
  svc.resortUnsorted.mockClear();
  sorterEnv.now = 'ok';
  sorterEnv.report.mockClear();
  refresh.mockClear();
  installFrames();
});
afterEach(async () => {
  removeFrames();
  unlayout?.();
  unlayout = null;
  window.matchMedia = realMatchMedia;
  document.documentElement.removeAttribute('dir');
  act(() => useLightbox.getState().close());
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
  vi.restoreAllMocks();
});

async function show(photos: PhotoRecord[]) {
  unlayout = installPhotoLayout({ tileW: 200, tileH: 180, gap: 12, cols: 3, gridW: 640 });
  store.rows = [...photos];
  const c: CaseRecord = { ...blankCase(getSpecialty('ortho')), id: 'c1' };
  useEditor.setState({ c, photos, loading: false, missing: false, save: 'idle', flush: async () => undefined, refreshPhotos: refresh as never });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><PhotosStep /><LightboxHost /></>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
}
const q = (sel: string, from: ParentNode = document.body) => [...from.querySelectorAll<HTMLElement>(sel)];
const group = () => q('[data-photo-unsorted]')[0] ?? null;
const click = (el: HTMLElement) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const idsIn = (el: ParentNode) => q('[id^=photo-]', el).map((e) => e.id.slice(6));

describe.each([
  ['wide screen', false],
  ['phone', true],
] as const)('Not sorted yet: %s', (_name, phone) => {
  beforeEach(() => setPhone(phone));

  it('is not there when every photo is sorted', async () => {
    await show([photo(0, 'extraoral'), photo(1, 'intraoral')]);
    expect(group()).toBeNull();
  });

  it('shows the waiting photos in their own group at the top, and the others under their categories', async () => {
    await show([photo(0, 'extraoral'), photo(1, 'intraoral', { unsure: true }), photo(2, 'extraoral', { unsure: true })]);
    const g = group()!;
    expect(g).not.toBeNull();
    expect(g.textContent).toContain('Not sorted yet');
    expect(g.textContent).toContain('tap to choose');
    expect(idsIn(g).sort()).toEqual(['p1', 'p2']);
    // the group comes first on the page, and the unsorted photos are not drawn a second time under their guessed categories
    const sectionOfExtraoral = q('[data-photo-section="extraoral"]')[0]!;
    expect(idsIn(sectionOfExtraoral)).toEqual(['p0']);
    expect(g.compareDocumentPosition(sectionOfExtraoral) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q('[data-photo-section="intraoral"]')).toHaveLength(0);
  });

  it('has one chip per picture category under each photo, the guess marked, and not the cover, step, diagnosis or "Don\'t use"', async () => {
    await show([photo(1, 'intraoral', { unsure: true })]);
    const chips = q('[data-sort-chip]', group()!).map((c) => c.getAttribute('data-sort-chip'));
    expect(chips).toEqual(cats.filter((c) => !['profile', 'steps', 'diagnosis', 'unused'].includes(c.id)).map((c) => c.id));
    expect(q('[data-guess]', group()!).map((c) => c.getAttribute('data-sort-chip'))).toEqual(['intraoral']);
    expect(q('[data-sort-chip="intraoral"]')[0]!.textContent).toContain('Intraoral');
  });

  it('one tap on a chip files the photo there and teaches the sorter (with the specialty\'s categories); a tap on the guess confirms it', async () => {
    await show([photo(1, 'intraoral', { unsure: true }), photo(2, 'extraoral', { unsure: true })]);
    await click(q('#photo-p1 [data-sort-chip="opg"]')[0]!);
    expect(svc.recategorize).toHaveBeenCalledTimes(1);
    const [p, to, specialty, c] = svc.recategorize.mock.calls[0]!;
    expect([p.id, to, specialty]).toEqual(['p1', 'opg', 'ortho']);
    expect((c as { id: string }[]).map((x) => x.id)).toEqual(cats.map((x) => x.id));
    expect(refresh).toHaveBeenCalled();
    // the photo left the group, and is now under its category
    expect(idsIn(group()!)).toEqual(['p2']);
    expect(idsIn(q('[data-photo-section="opg"]')[0]!)).toEqual(['p1']);
    await click(q('#photo-p2 [data-guess]')[0]!);
    expect(svc.recategorize.mock.calls[1]!.slice(0, 3).map((x) => (typeof x === 'object' ? (x as PhotoRecord).id : x))).toEqual(['p2', 'extraoral', 'ortho']);
    expect(group()).toBeNull();
  });

  it('"All these are..." files the whole group in one go', async () => {
    await show([photo(1, 'intraoral', { unsure: true }), photo(2, 'extraoral', { unsure: true }), photo(3, 'extraoral')]);
    const sel = q('select[aria-label="All these are…"]', group()!)[0] as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['', ...cats.filter((c) => !['profile', 'steps', 'diagnosis', 'unused'].includes(c.id)).map((c) => c.id)]);
    await act(async () => {
      sel.value = 'ceph';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(svc.recategorize.mock.calls.map((c) => [(c[0] as PhotoRecord).id, c[1]])).toEqual([['p1', 'ceph'], ['p2', 'ceph']]);
    expect(group()).toBeNull();
  });

  it('a photo in "Don\'t use" never waits (it shows nowhere else either)', async () => {
    await show([photo(1, 'unused', { unsure: true })]);
    expect(group()).toBeNull();
  });

  it('works in Arabic (right to left) with the same chips', async () => {
    await i18n.changeLanguage('ar');
    await show([photo(1, 'intraoral', { unsure: true })]);
    expect(group()!.textContent).toContain('لم تُصنَّف بعد');
    expect(q('[data-sort-chip]', group()!).length).toBeGreaterThan(3);
  });
});

describe('the sorter could not work in this browser', () => {
  beforeEach(() => setPhone(false));
  const notice = () => q('[data-sorter-notice]')[0] ?? null;

  it('shows ONE calm line above "Not sorted yet" when the browser hides picture details, and reports it once', async () => {
    sorterEnv.now = 'canvas_protected';
    await show([photo(1, 'intraoral', { unsure: true }), photo(2, 'extraoral', { unsure: true })]);
    expect(notice()).not.toBeNull();
    expect(notice()!.textContent).toContain('This browser is hiding picture details, so I could not sort these automatically.');
    expect(notice()!.textContent).toContain('Sort these photos');
    expect(notice()!.compareDocumentPosition(group()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // (it is a line, not a pop-up) and the chips for sorting by hand are still there
    expect(q('[role=dialog]')).toHaveLength(0);
    expect(q('[data-sort-chip]', group()!).length).toBeGreaterThan(3);
    expect(sorterEnv.report).toHaveBeenCalledTimes(1);
    expect(sorterEnv.report).toHaveBeenCalledWith({ problem: 'canvas_protected', photos: 2, unsorted: 2 });
  });

  it('says it differently when the engine could not start', async () => {
    sorterEnv.now = 'engine_failed';
    await show([photo(1, 'intraoral', { unsure: true })]);
    expect(notice()!.textContent).toContain('could not start in this browser');
  });

  it('is not shown when the sorter works, on a small device with the light sorter, or when no photo is waiting', async () => {
    await show([photo(1, 'intraoral', { unsure: true })]);
    expect(notice()).toBeNull();
    await act(async () => root!.unmount());
    host?.remove();
    sorterEnv.now = 'low_memory_light';
    await show([photo(1, 'intraoral', { unsure: true })]);
    expect(notice()).toBeNull();
    await act(async () => root!.unmount());
    host?.remove();
    sorterEnv.now = 'canvas_protected';
    await show([photo(1, 'extraoral')]);
    expect(notice()).toBeNull();
    expect(sorterEnv.report).not.toHaveBeenCalled();
  });

  it('"Sort these photos" tries again for everything waiting, tells how many were sorted, and the line goes when none is left', async () => {
    sorterEnv.now = 'canvas_protected';
    await show([photo(1, 'intraoral', { unsure: true }), photo(2, 'extraoral', { unsure: true })]);
    sorterEnv.now = 'ok';
    const btn = q('button', notice()!).find((b) => b.textContent?.includes('Sort these photos'))!;
    expect(btn.className).toContain('min-h-11');
    await click(btn);
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(svc.resortUnsorted).toHaveBeenCalledTimes(1);
    expect((svc.resortUnsorted.mock.calls[0]![0] as PhotoRecord[]).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(group()).toBeNull();
    expect(notice()).toBeNull();
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    sorterEnv.now = 'canvas_protected';
    await show([photo(1, 'intraoral', { unsure: true })]);
    expect(notice()!.textContent).toContain('يخفي تفاصيل الصور');
    expect(notice()!.textContent).toContain('رتّب هذه الصور');
  });
});
