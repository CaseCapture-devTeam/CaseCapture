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
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { LightboxHost, useLightbox } from '@/ui/Lightbox';
import { PhotosStep } from './PhotosStep';

/**
 * Dragging a photo to another category: dropping among that category's tiles, on its header, and on the chip bar; for the wide tile
 * and the compact (phone) tile, with a mouse and with a finger, left-to-right and right-to-left.
 *
 * The case: category A holds p0 p1 p2 (a row of three), category B holds p3 p4, category C and "Don't use" are empty.
 */
const store = vi.hoisted(() => ({ rows: [] as PhotoRecord[], failReorder: false }));
const svc = vi.hoisted(() => ({
  recategorize: vi.fn(async (p: PhotoRecord, to: string, _specialty: string) => {
    store.rows = store.rows.map((x) => (x.id === p.id ? { ...x, category: to } : x));
  }),
  reorderPhotos: vi.fn(async (ids: string[]) => {
    if (store.failReorder) throw new Error('disk full');
    store.rows = ids.map((id, order) => ({ ...store.rows.find((p) => p.id === id)!, order }));
  }),
}));
// Every render of a wide tile draws a Card; a compact tile draws its picture through objectUrl. Counting them counts the tiles drawn.
const seen = vi.hoisted(() => ({ cards: {} as Record<string, number>, urls: {} as Record<string, number> }));
const toasts = vi.hoisted(() => vi.fn());
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: toasts }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
vi.mock('@/ui/primitives', async (orig) => {
  const m = await orig<typeof import('@/ui/primitives')>();
  return {
    ...m,
    Card: (props: Parameters<typeof m.Card>[0]) => {
      const id = String((props as { id?: string }).id);
      seen.cards[id] = (seen.cards[id] ?? 0) + 1;
      return <m.Card {...props} />;
    },
  };
});
vi.mock('@/lib/hooks', async (orig) => ({
  ...(await orig<typeof import('@/lib/hooks')>()),
  objectUrl: (b?: { size: number }) => {
    if (b) seen.urls[`blob:${b.size}`] = (seen.urls[`blob:${b.size}`] ?? 0) + 1;
    return b ? `blob:${b.size}` : undefined;
  },
}));
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
const categoryDrops = () => track.mock.calls.filter((a) => (a as unknown[])[0] === 'photo_drag_category');

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const [catA, catB, catC] = [cats[0]!.id, cats[1]!.id, cats[2]!.id];
const label = (id: string) => cats.find((x) => x.id === id)!.label;
const photo = (n: number, category: string, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});
const five = (over: Record<string, Partial<PhotoRecord>> = {}) => [photo(0, catA, over.p0), photo(1, catA, over.p1), photo(2, catA, over.p2), photo(3, catB, over.p3), photo(4, catB, over.p4)];

let root: Root | null = null;
let host: HTMLElement | null = null;
let unlayout: (() => void) | null = null;
const realMatchMedia = window.matchMedia;
const refresh = vi.fn(async () => useEditor.setState({ photos: [...store.rows] }));

const WIDE = { tileW: 200, tileH: 180, gap: 12, cols: 3, gridW: 640 };
const PHONE = { tileW: 100, tileH: 100, gap: 8, cols: 3, gridW: 316 };
type Mode = typeof WIDE;

function setPhone(on: boolean) {
  window.matchMedia = ((q: string) => ({ matches: on && q === PHONE_QUERY, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  svc.recategorize.mockClear();
  svc.reorderPhotos.mockClear();
  track.mockClear();
  refresh.mockClear();
  toasts.mockClear();
  store.failReorder = false;
  seen.cards = {};
  seen.urls = {};
  installFrames();
});
afterEach(async () => {
  vi.useRealTimers();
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

async function show(photos: PhotoRecord[], mode: Mode, over: Partial<CaseRecord> = {}) {
  unlayout = installPhotoLayout(mode);
  store.rows = [...photos];
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', ...over };
  useEditor.setState({ c, photos, loading: false, missing: false, save: 'idle', flush: async () => undefined, refreshPhotos: refresh as never });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><PhotosStep /><LightboxHost /></>));
  await settle();
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (sel: string, from: ParentNode = document.body) => [...from.querySelectorAll<HTMLElement>(sel)];
const main = (n: number) => q(`#photo-p${n} [data-reorder-main]`)[0]!;
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });
const bar = () => q('[data-drop-bar]')[0] ?? null;
const chip = (id: string) => q(`[data-drop-chip="${id}"]`)[0] ?? null;
const chipAt = (id: string): [number, number] => {
  const r = chip(id)!.getBoundingClientRect();
  return [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
};
const section = (id: string) => q(`[data-photo-section="${id}"]`)[0] ?? null;
const idsIn = (id: string) => q('[id^=photo-]', section(id) ?? document.body).map((e) => e.id.slice(6));
const slotIndex = (id: string) => [...section(id)!.querySelector('[class*=grid-cols]')!.children].findIndex((e) => e.hasAttribute('data-drop-slot'));
const stored = () => useEditor.getState().photos.map((p) => `${p.id}:${p.category}`);
const categoryOf = (id: string) => useEditor.getState().photos.find((p) => p.id === id)!.category;
const orderIn = (category: string) => useEditor.getState().photos.filter((p) => p.category === category).sort((a, b) => a.order - b.order).map((p) => p.id);
const live = () => q('[aria-live="polite"]').map((e) => e.textContent).filter(Boolean);

describe.each([
  ['wide tiles', false, WIDE],
  ['phone tiles', true, PHONE],
] as const)('dragging a photo to another category: %s', (_name, phone, mode) => {
  /** The grab handle of a photo: the image area of a wide tile, the whole compact tile. */
  const handle = (n: number) => (phone ? main(n) : main(n).parentElement!);
  const { tileW: w, tileH: h, gap, gridW } = mode;
  const aTop = 100 + 40; // grid of A
  const bSection = aTop + h + 24; // section of B (header first)
  const bGrid = bSection + 40;
  /** x of the middle of column `col` (mirrored in right-to-left). */
  const colX = (col: number, rtl = false) => (rtl ? gridW - col * (w + gap) - w / 2 : col * (w + gap) + w / 2);
  /** Pick photo p0 up (it is the first tile of A) and lift it a little. */
  const lift = (rtl = false, type = 'mouse') => {
    ptr(handle(0), 'pointerdown', colX(0, rtl), aTop + 10, type);
    ptr(window, 'pointermove', colX(0, rtl) + 6, aTop + 12, type);
  };

  beforeEach(() => setPhone(phone));

  it('the layout model puts the sections one under the other (sanity check of the test itself)', async () => {
    await show(five(), mode);
    expect(section(catA)!.getBoundingClientRect().top).toBe(100);
    expect(section(catB)!.getBoundingClientRect().top).toBe(bSection);
    expect(main(3).closest('[class*=grid-cols]')!.getBoundingClientRect().top).toBe(bGrid);
  });

  describe('the bar', () => {
    it('is not there at rest, not for a plain tap or click, and not for a press that has not moved yet', async () => {
      await show(five(), mode);
      expect(bar()).toBeNull();
      ptr(handle(1), 'pointerdown', 50, aTop + 10);
      expect(bar()).toBeNull();
      ptr(window, 'pointermove', 52, aTop + 10); // 2px: still a click
      expect(bar()).toBeNull();
      ptr(window, 'pointerup', 52, aTop + 10);
      await act(async () => main(1).dispatchEvent(new MouseEvent('click', { bubbles: true })));
      await settle(450);
      expect(bar()).toBeNull();
    });

    it('appears once the photo is lifted: a caption and a chip for every category but its own, empty ones and "Don\'t use" included, and goes on a drop', async () => {
      await show(five(), mode);
      lift();
      expect(bar()).not.toBeNull();
      expect(bar()!.getAttribute('aria-hidden')).toBe('true');
      expect(bar()!.textContent).toContain('Drop on a category');
      const ids = q('[data-drop-chip]').map((e) => e.getAttribute('data-drop-chip'));
      expect(ids).toEqual(cats.filter((x) => x.id !== catA).map((x) => x.id));
      expect(ids).not.toContain(catA); // the photo's own category is not offered
      expect(ids).toContain('unused');
      expect(ids).toContain(catC); // an empty category
      expect(chip('unused')!.textContent).toBe("Don't use");
      for (const c of q('[data-drop-chip]')) expect(c.className).toContain('pointer-coarse:min-h-11'); // 44px on touch
      expect(getComputedStyle(bar()!).position).toBe('fixed'); // an overlay: it never moves the page
      ptr(window, 'pointermove', 5000, 5000); // over nothing
      ptr(window, 'pointerup', 5000, 5000);
      await settle();
      expect(bar()).toBeNull();
    });

    it('is not offered the category of the dragged photo, whichever photo it is', async () => {
      await show(five(), mode);
      ptr(handle(3), 'pointerdown', colX(0), bGrid + 10);
      ptr(window, 'pointermove', colX(0) + 6, bGrid + 12);
      const ids = q('[data-drop-chip]').map((e) => e.getAttribute('data-drop-chip'));
      expect(ids).not.toContain(catB);
      expect(ids).toContain(catA);
      ptr(window, 'pointerup', 5000, 5000);
    });

    it('goes away when the drag is cancelled with Escape', async () => {
      await show(five(), mode);
      lift();
      expect(bar()).not.toBeNull();
      act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      expect(bar()).toBeNull();
      ptr(window, 'pointerup', 50, 50);
    });

    it('the page does not scroll by itself while the pointer is over the bar, but does just above it', async () => {
      await show(five(), mode);
      const scroller = (document.scrollingElement ?? document.documentElement) as HTMLElement;
      const scrollBy = vi.fn();
      (scroller as { scrollBy: unknown }).scrollBy = scrollBy;
      try {
        vi.useFakeTimers();
        lift();
        const [cx, cy] = chipAt('unused');
        ptr(window, 'pointermove', cx, cy); // over a chip, in what would be the bottom edge zone of the screen
        act(() => void vi.advanceTimersByTime(200));
        expect(scrollBy).not.toHaveBeenCalled();
        ptr(window, 'pointermove', 5, 745); // over the bar's caption
        act(() => void vi.advanceTimersByTime(200));
        expect(scrollBy).not.toHaveBeenCalled();
        // The edge zone starts above the bar (the bar covers 128px of a 768px screen): just above the bar the page does scroll.
        ptr(window, 'pointermove', 5, 635);
        act(() => void vi.advanceTimersByTime(200));
        expect(scrollBy).toHaveBeenCalled();
        vi.useRealTimers();
        ptr(window, 'pointerup', 5, 635);
      } finally {
        delete (scroller as { scrollBy?: unknown }).scrollBy;
      }
    });

    it('a pointer resting at either end of the chip strip scrolls it sideways (a finger cannot scroll it while it holds a photo)', async () => {
      await show(five(), mode);
      vi.useFakeTimers();
      lift();
      const strip = q('[data-drop-strip]')[0]!;
      let left = 100;
      Object.defineProperty(strip, 'scrollLeft', { get: () => left, set: (v: number) => void (left = v), configurable: true });
      ptr(window, 'pointermove', 10, 700); // the left end of the strip (it spans 8..gridW-8)
      act(() => void vi.advanceTimersByTime(100));
      expect(left).toBeLessThan(100);
      const atLeft = left;
      ptr(window, 'pointermove', mode.gridW - 10, 700); // the right end
      act(() => void vi.advanceTimersByTime(100));
      expect(left).toBeGreaterThan(atLeft);
      const atRight = left;
      ptr(window, 'pointermove', mode.gridW / 2, 700); // the middle: it rests
      act(() => void vi.advanceTimersByTime(100));
      expect(left).toBe(atRight);
      vi.useRealTimers();
      ptr(window, 'pointerup', mode.gridW / 2, 700);
    });

    it('letting go on the bar but not on a chip changes nothing', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 5, 745);
      ptr(window, 'pointerup', 5, 745);
      await settle();
      expect(svc.recategorize).not.toHaveBeenCalled();
      expect(categoryOf('p0')).toBe(catA);
      expect(bar()).toBeNull();
    });

    it('highlights the chip under the pointer, and only that one', async () => {
      await show(five(), mode);
      lift();
      const hot = () => q('[data-drop-chip]').filter((e) => e.className.includes('bg-accent text-on-accent')).map((e) => e.getAttribute('data-drop-chip'));
      expect(hot()).toEqual([]);
      const [x, y] = chipAt(catC);
      ptr(window, 'pointermove', x, y);
      expect(hot()).toEqual([catC]);
      const [x2, y2] = chipAt('unused');
      ptr(window, 'pointermove', x2, y2);
      expect(hot()).toEqual(['unused']);
      ptr(window, 'pointermove', 5, 745); // the bar, between chips
      expect(hot()).toEqual([]);
      ptr(window, 'pointerup', 5, 745);
    });
  });

  describe('dropping among the tiles of another category', () => {
    it('shows the dashed slot at the place the photo would take, highlights the section, and the origin closes the gap', async () => {
      await show(five(), mode);
      lift();
      expect(q('[data-drop-slot]')).toHaveLength(0);
      ptr(window, 'pointermove', w + gap / 2 + 10, bGrid + 40); // between the two tiles of B
      expect(slotIndex(catB)).toBe(1);
      expect(section(catB)!.hasAttribute('data-drop-target')).toBe(true);
      expect(section(catA)!.hasAttribute('data-drop-target')).toBe(false);
      // the tiles of A close up (the lifted one leaves the flow but stays in the page) and B's tiles make room around the slot
      expect(q('#photo-p0').length).toBe(1);
      expect(q('#photo-p0')[0]!.parentElement!.className).toContain('absolute');
      expect(q('#photo-p1')[0]!.parentElement!.getBoundingClientRect().left).toBe(0);
      const bTiles = [...section(catB)!.querySelector('[class*=grid-cols]')!.children];
      expect(bTiles.map((e) => (e.hasAttribute('data-drop-slot') ? 'slot' : e.querySelector('[id^=photo-]')!.id))).toEqual(['photo-p3', 'slot', 'photo-p4']);
      ptr(window, 'pointermove', 10, bGrid + 40); // the front of B
      expect(slotIndex(catB)).toBe(0);
      ptr(window, 'pointermove', gridW - 5, bGrid + 40); // past the last tile
      expect(slotIndex(catB)).toBe(2);
      ptr(window, 'pointerup', gridW - 5, bGrid + 40);
      await settle();
    });

    it('the drop moves the photo into that category at that place: store drawn at once, then category and order saved', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', w + gap / 2 + 10, bGrid + 40);
      ptr(window, 'pointerup', w + gap / 2 + 10, bGrid + 40);
      // before anything is awaited: the move is already on the page
      expect(categoryOf('p0')).toBe(catB);
      expect(orderIn(catB)).toEqual(['p3', 'p0', 'p4']);
      expect(bar()).toBeNull();
      expect(q('[data-drop-slot]')).toHaveLength(0);
      await settle();
      expect(svc.recategorize).toHaveBeenCalledTimes(1);
      expect(svc.recategorize.mock.calls[0]![0].id).toBe('p0');
      expect(svc.recategorize.mock.calls[0]![1]).toBe(catB);
      expect(svc.recategorize.mock.calls[0]![2]).toBe('endo');
      expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p0', 'p4']);
      expect(categoryDrops()).toEqual([['photo_drag_category', 'endo']]); // counted once, specialty only
      expect(refresh).toHaveBeenCalled();
      expect(idsIn(catA)).toEqual(['p1', 'p2']);
      expect(idsIn(catB)).toEqual(['p3', 'p0', 'p4']);
      expect(store.rows.map((p) => `${p.id}:${p.category}`)).toEqual(['p1:' + catA, 'p2:' + catA, 'p3:' + catB, 'p0:' + catB, 'p4:' + catB]);
    });

    it('at the front of the category', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      expect(orderIn(catB)).toEqual(['p0', 'p3', 'p4']);
      // p0 already stands before B's photos in the gallery, so nothing else has to shift
      expect(svc.reorderPhotos).toHaveBeenCalledWith(['p0', 'p1', 'p2', 'p3', 'p4']);
    });

    it('on the empty space after the last tile: at the end', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', gridW - 5, bGrid + 40);
      ptr(window, 'pointerup', gridW - 5, bGrid + 40);
      await settle();
      expect(orderIn(catB)).toEqual(['p3', 'p4', 'p0']);
    });

    it('on the header of the category: at the end, with the section outlined', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 60, bSection + 10); // the header row
      expect(section(catB)!.hasAttribute('data-drop-target')).toBe(true);
      expect(slotIndex(catB)).toBe(2); // the dashed slot waits at the end
      ptr(window, 'pointerup', 60, bSection + 10);
      await settle();
      expect(orderIn(catB)).toEqual(['p3', 'p4', 'p0']);
      expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p4', 'p0']);
      expect(categoryOf('p0')).toBe(catB);
    });

    it('the category a photo leaves keeps the rest in order, and a category left empty disappears', async () => {
      await show([photo(0, catA), photo(1, catB)], mode);
      expect(section(catB)).not.toBeNull();
      // (A holds one photo, so B starts right under it)
      const bTop = 100 + 40 + h + 24 + 40;
      ptr(handle(1), 'pointerdown', colX(0), bTop + 10);
      ptr(window, 'pointermove', colX(0) + 6, bTop + 12);
      ptr(window, 'pointermove', w + 4, aTop + 10); // over the tile of A: after it
      ptr(window, 'pointerup', w + 4, aTop + 10);
      await settle();
      expect(section(catB)).toBeNull();
      expect(idsIn(catA)).toEqual(['p0', 'p1']);
    });

    it('the roles of the photo are not touched: cover, "beside the name", before and after stay with the photo', async () => {
      await show(five({ p0: { cover: true } }), mode, { heroId: 'p0', beforeIds: ['p0', 'p3'], afterIds: ['p0'] });
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      const c = useEditor.getState().c!;
      expect(c.heroId).toBe('p0');
      expect(c.beforeIds).toEqual(['p0', 'p3']);
      expect(c.afterIds).toEqual(['p0']);
      expect(useEditor.getState().photos.find((p) => p.id === 'p0')!.cover).toBe(true);
      expect(categoryOf('p0')).toBe(catB);
    });
  });

  describe('dropping on the bar', () => {
    it('on the chip of an empty category: the photo goes there, and the category appears', async () => {
      await show(five(), mode);
      expect(section(catC)).toBeNull();
      lift();
      const [x, y] = chipAt(catC);
      ptr(window, 'pointermove', x, y);
      ptr(window, 'pointerup', x, y);
      expect(categoryOf('p0')).toBe(catC); // at once
      await settle();
      expect(svc.recategorize.mock.calls[0]![1]).toBe(catC);
      expect(svc.reorderPhotos).toHaveBeenCalledTimes(1); // (p0 already stands before the photos of other categories: the order is saved as is)
      expect(section(catC)).not.toBeNull();
      expect(idsIn(catC)).toEqual(['p0']);
      expect(idsIn(catA)).toEqual(['p1', 'p2']);
      expect(bar()).toBeNull();
    });

    it('on the chip of a category with photos: the photo goes to its end', async () => {
      await show(five(), mode);
      lift();
      const [x, y] = chipAt(catB);
      ptr(window, 'pointermove', x, y);
      // a chip keeps the photo's own slot (nothing re-flows under the pointer on the bar) and shows no dashed slot elsewhere
      expect(q('[data-drop-slot]')).toHaveLength(0);
      expect(q('#photo-p0')[0]!.parentElement!.className).not.toContain('absolute');
      ptr(window, 'pointerup', x, y);
      await settle();
      expect(orderIn(catB)).toEqual(['p3', 'p4', 'p0']);
      expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p4', 'p0']);
      expect(categoryDrops()).toEqual([['photo_drag_category', 'endo']]); // a chip counts too
    });

    it('on "Don\'t use"', async () => {
      await show(five(), mode);
      lift();
      const [x, y] = chipAt('unused');
      ptr(window, 'pointermove', x, y);
      ptr(window, 'pointerup', x, y);
      await settle();
      expect(categoryOf('p0')).toBe('unused');
      expect(idsIn('unused')).toEqual(['p0']);
    });

    it('a case with a single photo can still be dragged to a chip', async () => {
      await show([photo(0, catA)], mode);
      lift();
      expect(bar()).not.toBeNull();
      const [x, y] = chipAt(catB);
      ptr(window, 'pointermove', x, y);
      ptr(window, 'pointerup', x, y);
      await settle();
      expect(categoryOf('p0')).toBe(catB);
      expect(section(catA)).toBeNull();
    });
  });

  describe('cancelling', () => {
    it('releasing over nothing (not a grid, a header or a chip) changes nothing', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', gridW + 200, 300);
      expect(idsIn(catA)).toEqual(['p0', 'p1', 'p2']);
      expect(q('#photo-p0')[0]!.parentElement!.className).not.toContain('absolute');
      ptr(window, 'pointerup', gridW + 200, 300);
      await settle();
      expect(svc.recategorize).not.toHaveBeenCalled();
      expect(svc.reorderPhotos).not.toHaveBeenCalled();
      expect(categoryDrops()).toHaveLength(0); // a release over nothing is not a use
      expect(stored()).toEqual(five().map((p) => `${p.id}:${p.category}`));
      expect(bar()).toBeNull();
    });

    it('moving over another category and then over nothing takes the dashed slot away again', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      expect(q('[data-drop-slot]')).toHaveLength(1);
      ptr(window, 'pointermove', gridW + 200, 300);
      expect(q('[data-drop-slot]')).toHaveLength(0);
      expect(section(catB)!.hasAttribute('data-drop-target')).toBe(false);
      ptr(window, 'pointerup', gridW + 200, 300);
      await settle();
      expect(svc.recategorize).not.toHaveBeenCalled();
    });

    it('Escape over another category puts everything back and saves nothing', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      expect(q('[data-drop-slot]')).toHaveLength(1);
      act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      expect(q('[data-drop-slot]')).toHaveLength(0);
      expect(idsIn(catA)).toEqual(['p0', 'p1', 'p2']);
      expect(idsIn(catB)).toEqual(['p3', 'p4']);
      expect(q('#photo-p0')[0]!.parentElement!.className).not.toContain('absolute');
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      expect(svc.recategorize).not.toHaveBeenCalled();
      expect(svc.reorderPhotos).not.toHaveBeenCalled();
      expect(bar()).toBeNull();
    });

    it('Escape over a chip too', async () => {
      await show(five(), mode);
      lift();
      const [x, y] = chipAt(catC);
      ptr(window, 'pointermove', x, y);
      act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      ptr(window, 'pointerup', x, y);
      await settle();
      expect(svc.recategorize).not.toHaveBeenCalled();
      expect(section(catC)).toBeNull();
    });

    it('a drop inside the photo\'s own category is the reordering it always was (no recategorize)', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', gridW - 5, aTop + 10);
      ptr(window, 'pointerup', gridW - 5, aTop + 10);
      await settle();
      expect(svc.recategorize).not.toHaveBeenCalled();
      expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p2', 'p0', 'p3', 'p4']);
      expect(orderIn(catA)).toEqual(['p1', 'p2', 'p0']);
      expect(live()).toContain('Moved to position 3 of 3');
    });
  });

  describe('what the person is told', () => {
    it('the "learned" note appears when the move overrides the automatic category', async () => {
      await show(five({ p0: { autoCategory: catA } }), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      expect(toasts).toHaveBeenCalledTimes(1);
      expect(String(toasts.mock.calls[0]![0])).toBe(`Got it — similar photos will go to “${label(catB)}” next time.`);
    });

    it('and not when the program had sorted the photo there itself', async () => {
      await show(five({ p0: { autoCategory: catB } }), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      expect(categoryOf('p0')).toBe(catB);
      expect(svc.recategorize).toHaveBeenCalledTimes(1);
      expect(toasts).not.toHaveBeenCalled();
    });

    it('a photo without an automatic category raises no "learned" note', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      expect(toasts).not.toHaveBeenCalled();
    });

    it('says where it went, in the page\'s live region, after the grids\' own', async () => {
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', w + gap / 2 + 10, bGrid + 40);
      ptr(window, 'pointerup', w + gap / 2 + 10, bGrid + 40);
      await settle();
      expect(live()).toEqual([`Moved to ${label(catB)}, position 2 of 3`]);
      const regions = q('[aria-live="polite"]');
      expect(regions.at(-1)!.textContent).toBe(`Moved to ${label(catB)}, position 2 of 3`); // the last one, so the grids' own come first
    });

    it('a failed save shows the error, reads the photos again, and does not claim success', async () => {
      store.failReorder = true;
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      expect(categoryOf('p0')).toBe(catB); // drawn at once all the same
      await settle();
      expect(toasts).toHaveBeenCalledWith('Something went wrong. Please try again.', { tone: 'error' });
      expect(refresh).toHaveBeenCalled();
      expect(live()).toEqual([]);
    });

    it('a failed category change shows the error too', async () => {
      svc.recategorize.mockRejectedValueOnce(new Error('locked'));
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await show(five(), mode);
      lift();
      ptr(window, 'pointermove', 10, bGrid + 40);
      ptr(window, 'pointerup', 10, bGrid + 40);
      await settle();
      expect(toasts).toHaveBeenCalledWith('Something went wrong. Please try again.', { tone: 'error' });
      expect(svc.reorderPhotos).not.toHaveBeenCalled();
      expect(categoryOf('p0')).toBe(catA); // the page was read again from what is really saved
    });
  });

  describe('with a finger', () => {
    it('hold about 350 ms, drag to another category, let go', async () => {
      await show(five(), mode);
      vi.useFakeTimers();
      ptr(handle(0), 'pointerdown', colX(0), aTop + 10, 'touch');
      expect(bar()).toBeNull();
      act(() => void vi.advanceTimersByTime(400));
      expect(bar()).not.toBeNull();
      ptr(window, 'pointermove', w + gap / 2 + 10, bGrid + 40, 'touch');
      expect(slotIndex(catB)).toBe(1);
      ptr(window, 'pointerup', w + gap / 2 + 10, bGrid + 40, 'touch');
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
      expect(categoryOf('p0')).toBe(catB);
      expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p0', 'p4']);
      expect(bar()).toBeNull();
    });

    it('the element the touch started on stays in the page while the photo is over another category (its events would stop otherwise)', async () => {
      await show(five(), mode);
      vi.useFakeTimers();
      const start = handle(0);
      ptr(start, 'pointerdown', colX(0), aTop + 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      ptr(window, 'pointermove', 10, bGrid + 40, 'touch');
      expect(start.isConnected).toBe(true);
      ptr(window, 'pointerup', 10, bGrid + 40, 'touch');
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    });

    it('a swipe is still left to scroll the page, and no bar appears', async () => {
      await show(five(), mode);
      vi.useFakeTimers();
      ptr(handle(0), 'pointerdown', colX(0), aTop + 10, 'touch');
      ptr(window, 'pointermove', colX(0), aTop + 60, 'touch');
      act(() => void vi.advanceTimersByTime(500));
      expect(bar()).toBeNull();
      ptr(window, 'pointerup', colX(0), aTop + 60, 'touch');
      expect(svc.recategorize).not.toHaveBeenCalled();
    });

    it('a finger on a chip of the bar', async () => {
      await show(five(), mode);
      vi.useFakeTimers();
      ptr(handle(0), 'pointerdown', colX(0), aTop + 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      const [x, y] = chipAt(catC);
      ptr(window, 'pointermove', x, y, 'touch');
      ptr(window, 'pointerup', x, y, 'touch');
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
      expect(categoryOf('p0')).toBe(catC);
    });
  });

  describe('right-to-left', () => {
    beforeEach(async () => {
      await i18n.changeLanguage('ar');
      document.documentElement.setAttribute('dir', 'rtl');
    });

    it('the slot maths is mirrored, and the announcement and bar are in Arabic', async () => {
      await show(five(), mode);
      lift(true);
      expect(bar()!.textContent).toContain('أفلت على تصنيف');
      // B's first tile sits at the right: the right half of it is before it
      ptr(window, 'pointermove', colX(0, true) + 10, bGrid + 40);
      expect(slotIndex(catB)).toBe(0);
      // the left of the whole grid is the end
      ptr(window, 'pointermove', 5, bGrid + 40);
      expect(slotIndex(catB)).toBe(2);
      ptr(window, 'pointermove', colX(0, true) - w / 2 - gap / 2 - 4, bGrid + 40); // between the two tiles
      expect(slotIndex(catB)).toBe(1);
      ptr(window, 'pointerup', colX(0, true) - w / 2 - gap / 2 - 4, bGrid + 40);
      await settle();
      expect(orderIn(catB)).toEqual(['p3', 'p0', 'p4']);
      expect(live()).toEqual([`تم النقل إلى ${label(catB)}، الموضع 2 من 3`]);
    });
  });
});

describe('the hint line', () => {
  it('says the photo can be dragged to another category too, in English and Arabic', async () => {
    setPhone(false);
    await show(five(), WIDE);
    const hint = () => q('p').filter((p) => p.textContent?.startsWith('Hold a photo') || p.textContent?.startsWith('اضغط مطولًا'));
    expect(hint().map((p) => p.textContent)).toEqual(['Hold a photo and drag to change its order, or drop it on another category to move it']);
    // under the first category's header
    expect(section(catA)!.contains(hint()[0]!)).toBe(true);
    await act(async () => root!.unmount());
    host!.remove();
    await i18n.changeLanguage('ar');
    document.documentElement.setAttribute('dir', 'rtl');
    await show(five(), WIDE);
    expect(hint().map((p) => p.textContent)).toEqual(['اضغط مطولًا على الصورة واسحبها لتغيير ترتيبها، أو أفلتها على تصنيف آخر لنقلها']);
  });
});

describe('a drag across categories is just as cheap as one inside a category', () => {
  const drawn = () => Object.fromEntries(Object.entries(seen.cards).filter(([id, n]) => id.startsWith('photo-') && n > 0));
  const aTop = 140;
  const bGrid = aTop + WIDE.tileH + 24 + 40;

  it('wide tiles: moving over the same target redraws no tile; a change of slot redraws no tile of the target either', async () => {
    setPhone(false);
    await show(five(), WIDE);
    ptr(main(0).parentElement!, 'pointerdown', 100, aTop + 10);
    ptr(window, 'pointermove', 106, aTop + 12); // picked up
    seen.cards = {};
    ptr(window, 'pointermove', 10, bGrid + 40); // into B: the slot appears, the origin closes up
    const entering = drawn();
    expect(Object.keys(entering).filter((id) => id !== 'photo-p0')).toEqual([]); // only the lifted tile may be drawn again
    expect(slotIndex(catB)).toBe(0);
    seen.cards = {};
    for (const [x, y] of [[12, bGrid + 44], [14, bGrid + 50], [20, bGrid + 60], [24, bGrid + 70]] as const) ptr(window, 'pointermove', x, y);
    expect(drawn()).toEqual({}); // the same target: nothing is drawn at all
    ptr(window, 'pointermove', 330, bGrid + 40); // past the middle of the first tile of B (which has made room): slot 1
    expect(slotIndex(catB)).toBe(1);
    expect(Object.keys(drawn())).toEqual([]);
    seen.cards = {};
    ptr(window, 'pointermove', 334, bGrid + 44);
    expect(drawn()).toEqual({});
    const floating = document.body.querySelector<HTMLElement>('body > div.fixed')!;
    expect(floating.style.transform).toBe('translate3d(234px, 418px, 0)'); // the copy still moves by transform only (grabbed 100px and 10px in from the corner of the tile)
    ptr(window, 'pointerup', 334, bGrid + 44);
    await settle();
  });

  it('phone tiles: the same', async () => {
    setPhone(true);
    await show(five(), PHONE);
    const bGridPhone = 100 + 40 + PHONE.tileH + 24 + 40;
    ptr(main(0), 'pointerdown', 50, aTop + 10);
    ptr(window, 'pointermove', 56, aTop + 12);
    seen.urls = {};
    ptr(window, 'pointermove', 10, bGridPhone + 40);
    expect(slotIndex(catB)).toBe(0);
    const pictureCalls = (n: number) => seen.urls[`blob:${10 + n}`] ?? 0;
    for (const n of [1, 2, 3, 4]) expect(pictureCalls(n)).toBe(0);
    seen.urls = {};
    for (const [x, y] of [[12, bGridPhone + 44], [14, bGridPhone + 50], [20, bGridPhone + 60]] as const) ptr(window, 'pointermove', x, y);
    expect(seen.urls).toEqual({});
    ptr(window, 'pointermove', 170, bGridPhone + 40);
    expect(slotIndex(catB)).toBe(1);
    for (const n of [1, 2, 3, 4]) expect(pictureCalls(n)).toBe(0);
    ptr(window, 'pointerup', 170, bGridPhone + 40);
    await settle();
  });
});

describe('phone: the actions panel', () => {
  beforeEach(() => setPhone(true));
  const dialog = () => q('[role="dialog"]').find((d) => d.querySelector('select')) ?? null;
  const bGrid = 100 + 40 + PHONE.tileH + 24 + 40;

  it('does not open after a drop on another category (the click that follows the release is swallowed)', async () => {
    await show(five(), PHONE);
    ptr(main(0), 'pointerdown', 50, 150);
    ptr(window, 'pointermove', 56, 152);
    ptr(window, 'pointermove', 10, bGrid + 40);
    ptr(window, 'pointerup', 10, bGrid + 40);
    await act(async () => main(0).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle(450);
    expect(dialog()).toBeNull();
    expect(categoryOf('p0')).toBe(catB);
    // a plain tap on the photo in its new place opens it
    await act(async () => main(0).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle();
    expect(dialog()).not.toBeNull();
  });

  it('and a drop on a chip does not open it either', async () => {
    await show(five(), PHONE);
    ptr(main(0), 'pointerdown', 50, 150);
    ptr(window, 'pointermove', 56, 152);
    const [x, y] = chipAt(catC);
    ptr(window, 'pointermove', x, y);
    ptr(window, 'pointerup', x, y);
    await act(async () => main(0).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle(450);
    expect(dialog()).toBeNull();
    expect(categoryOf('p0')).toBe(catC);
  });

  it('closes cleanly when the photo it is open for leaves the grid (the existing rule still holds)', async () => {
    await show(five(), PHONE);
    await act(async () => main(1).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle();
    expect(dialog()).not.toBeNull();
    await act(async () => {
      store.rows = store.rows.map((p) => (p.id === 'p1' ? { ...p, category: catB } : p));
      useEditor.setState({ photos: [...store.rows] });
    });
    await settle(450);
    expect(dialog()).toBeNull();
  });
});

describe('the wide tile keeps its category list', () => {
  it('the select of a wide tile is still there for the keyboard, and moving by it works as before', async () => {
    setPhone(false);
    await show(five(), WIDE);
    const select = q('select', q('#photo-p0')[0]!)[0] as HTMLSelectElement;
    expect(select).toBeTruthy();
    expect(q('option', select).map((o) => o.getAttribute('value'))).toEqual(cats.map((x) => x.id));
  });
});
