import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { PhotosStep } from './PhotosStep';

/** A stand-in for the photos table, so a cover change really changes what the step reads back. */
const store = vi.hoisted(() => ({ rows: [] as PhotoRecord[] }));
const svc = vi.hoisted(() => ({
  setPhotoCover: vi.fn(async (id: string, cover: boolean) => {
    store.rows = store.rows.map((p) => (p.id === id ? { ...p, cover } : p));
  }),
}));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const [catA, catB] = [cats[0]!, cats[1]!];
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: n < 4 ? catA.id : catB.id, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});
const seven = (cover: number[] = []) => Array.from({ length: 7 }, (_, n) => photo(n, { cover: cover.includes(n) }));

let root: Root | null = null;
let host: HTMLElement | null = null;
const made: string[] = [];
const revoked: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn((b: Blob) => {
    const u = `pick:${(b as unknown as { size: number }).size}`;
    made.push(u);
    return u;
  });
  URL.revokeObjectURL = vi.fn((u: string) => void revoked.push(u));
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  svc.setPhotoCover.mockClear();
  track.mockClear();
  made.length = 0;
  revoked.length = 0;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
});

async function show(photos: PhotoRecord[], over: Partial<CaseRecord> = {}) {
  store.rows = [...photos];
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', ...over };
  useEditor.setState({
    c,
    photos,
    loading: false,
    missing: false,
    save: 'idle',
    flush: async () => undefined,
    refreshPhotos: async () => useEditor.setState({ photos: [...store.rows] }),
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PhotosStep />));
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 80))));
const q = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const button = (label: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);
const click = async (el: HTMLElement | undefined) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await settle();
};
/** The dialog leaves with a short animation: wait for it to be gone. */
const gone = async () => {
  for (let i = 0; i < 40 && document.body.querySelector('[role=dialog]'); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
};
const dialog = () => document.body.querySelector<HTMLElement>('[role=dialog]');
const tile = (n: number) => button(`photo${n}.jpg, ${n < 4 ? catA.label : catB.label}`, dialog()!)!;
const strip = () => document.getElementById('cover-strip-title')!.closest('section')!;
const stripPhotos = () => [...strip().querySelectorAll('li button[aria-label^="Go to"]')].map((b) => b.getAttribute('aria-label')!.replace('Go to ', ''));

describe('the tiles no longer carry cover or beside-the-name toggles', () => {
  it('has no Star or Crown button, keeps Before / After, and still shows the Cover and Beside name badges', async () => {
    await show(seven([1]), { heroId: 'p2' });
    expect(q('button').some((b) => ['Show on the cover strip', 'Show beside the patient’s name'].includes(b.getAttribute('aria-label') ?? ''))).toBe(false);
    expect(q('#photo-p0 button').some((b) => b.getAttribute('aria-label') === 'Use as a “before” photo')).toBe(true);
    const badges = (id: string) => [...q(`#photo-${id} span`)].map((s) => s.textContent);
    expect(badges('p1')).toContain('Cover');
    expect(badges('p2')).toContain('Beside name');
    expect(badges('p0')).not.toContain('Cover');
  });
});

describe('the cover strip', () => {
  it('shows a clear "Choose photos" button and tappable empty slots up to five', async () => {
    await show(seven([1, 3]));
    expect(button('Choose photos', strip())).toBeTruthy();
    expect(stripPhotos()).toEqual(['photo1.jpg', 'photo3.jpg']);
    const slots = [...strip().querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === 'Add a photo to the cover strip');
    expect(slots).toHaveLength(3);
    await click(slots[0]);
    expect(dialog()).not.toBeNull();
  });

  it('with nothing chosen it shows the automatic guess (faded, no ×) and explains how to choose', async () => {
    await show(seven());
    expect(strip().textContent).toContain('Nothing picked yet');
    expect(strip().textContent).toContain('Choose photos');
    expect([...strip().querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') ?? '').startsWith('Remove'))).toBe(false);
  });

  it('the picker: counter, ticked photos numbered in gallery order, the five-photo limit, the fallback note', async () => {
    await show(seven());
    await click(button('Choose photos', strip()));
    const d = dialog()!;
    expect(d.textContent).toContain('Photos for the cover strip');
    expect(d.textContent).toContain('0 of 5');
    expect(d.textContent).toContain('With none chosen, CaseCapture picks a face photo and a few intraoral photos for you.');
    expect([...d.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([catA.label, catB.label]); // grouped by category
    expect(d.querySelectorAll('button[aria-pressed]')).toHaveLength(7);

    await click(tile(5));
    await click(tile(1));
    await click(tile(3));
    expect(d.textContent).toContain('3 of 5');
    expect(tile(1).textContent).toBe('1'); // numbered in gallery order, not in the order they were tapped
    expect(tile(3).textContent).toBe('2');
    expect(tile(5).textContent).toBe('3');
    expect(tile(1).getAttribute('aria-pressed')).toBe('true');

    await click(tile(0));
    await click(tile(2));
    expect(d.textContent).toContain('5 of 5');
    expect(d.textContent).toContain('That is the most the cover strip holds.');
    expect(tile(4).disabled).toBe(true); // the sixth cannot be ticked
    expect(tile(1).disabled).toBe(false); // but a ticked one can be taken off
    await click(tile(1));
    expect(d.textContent).toContain('4 of 5');
    expect(tile(4).disabled).toBe(false);
  });

  it('Done saves exactly the ticked photos (only what changed), in the strip in gallery order', async () => {
    await show(seven([0, 1]));
    await click(button('Choose photos', strip()));
    await click(tile(0)); // off
    await click(tile(4)); // on
    await click(tile(2)); // on
    await click(button('Done', dialog()!));
    expect(svc.setPhotoCover.mock.calls.map((c) => [...c]).sort()).toEqual([['p0', false], ['p2', true], ['p4', true]]);
    // one anonymous count for the whole save (not one per photo), with the specialty only
    expect(track.mock.calls.filter((a) => (a as unknown[])[0] === 'photo_cover_pick')).toEqual([['photo_cover_pick', 'endo']]);
    await gone();
    expect(dialog()).toBeNull();
    expect(stripPhotos()).toEqual(['photo1.jpg', 'photo2.jpg', 'photo4.jpg']);
    expect(strip().textContent).toContain('3/5');
  });

  it('Cancel changes nothing', async () => {
    await show(seven([0]));
    await click(button('Choose photos', strip()));
    await click(tile(3));
    await click(button('Cancel', dialog()!));
    expect(svc.setPhotoCover).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
    await gone();
    expect(dialog()).toBeNull();
    expect(stripPhotos()).toEqual(['photo0.jpg']);
  });

  it('clearing every tick returns to the automatic guess', async () => {
    await show(seven([2]));
    await click(button('Choose photos', strip()));
    await click(tile(2));
    await click(button('Done', dialog()!));
    expect(svc.setPhotoCover).toHaveBeenCalledWith('p2', false);
    expect(strip().textContent).toContain('Nothing picked yet');
  });

  it('each chosen photo has a × that takes it off the cover strip', async () => {
    await show(seven([1, 3]));
    await click(button('Remove photo1.jpg from the cover strip', strip()));
    expect(svc.setPhotoCover).toHaveBeenCalledWith('p1', false);
    expect(track).not.toHaveBeenCalled(); // the picker was not used
    expect(stripPhotos()).toEqual(['photo3.jpg']);
  });

  it('the thumbnails get their own picture addresses, released when the picker closes', async () => {
    await show(seven());
    await click(button('Choose photos', strip()));
    expect(made).toHaveLength(7);
    expect(revoked).toHaveLength(0);
    expect(q('[role=dialog] img').every((i) => i.getAttribute('src')!.startsWith('pick:'))).toBe(true);
    await click(button('Cancel', dialog()!));
    expect(revoked.sort()).toEqual([...made].sort());
  });

  it('a photo in "Don\'t use" is not offered', async () => {
    await show([photo(0), photo(1, { category: 'unused' })]);
    await click(button('Choose photos', strip()));
    expect(dialog()!.querySelectorAll('button[aria-pressed]')).toHaveLength(1);
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show(seven([1]));
    expect(button('اختيار الصور', strip())).toBeTruthy();
    expect(button('إزالة photo1.jpg من شريط الغلاف', strip())).toBeTruthy();
    await click(button('اختيار الصور', strip()));
    const d = dialog()!;
    expect(d.textContent).toContain('صور شريط الغلاف');
    expect(d.textContent).toContain('1 من 5');
    expect(d.textContent).toContain('إن لم تختر شيئًا');
    expect(button('تم', d)).toBeTruthy();
    expect(button('إلغاء', d)).toBeTruthy();
  });
});
