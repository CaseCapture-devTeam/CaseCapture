import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { LightboxHost, useLightbox } from '@/ui/Lightbox';
import { PhotosStep } from './PhotosStep';

const svc = vi.hoisted(() => ({ reorderPhotos: vi.fn(async (_ids: string[]) => undefined) }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), reorderPhotos: svc.reorderPhotos }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const [catA, catB] = [cats[0]!.id, cats[1]!.id];
const photo = (n: number, category: string, order: number): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category, order, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
});
/** Gallery order: p0 (A), p3 (B), p1 (A), p4 (B), p2 (A). */
const mixed = () => [photo(0, catA, 0), photo(3, catB, 1), photo(1, catA, 2), photo(4, catB, 3), photo(2, catA, 4)];

let root: Root | null = null;
let host: HTMLElement | null = null;
const refresh = vi.fn(async () => undefined);

const origDiv = HTMLDivElement.prototype.getBoundingClientRect;
/** Tiles in a grid of three per row (200x180, 12px gaps); the grid itself is 640px wide. Mirrored in right-to-left. */
function layoutGrid() {
  HTMLDivElement.prototype.getBoundingClientRect = function (this: HTMLDivElement) {
    const parent = this.parentElement;
    const box = (left: number, top: number, w: number, h: number) => ({ left, right: left + w, top, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const rtl = this.closest('[dir]')?.getAttribute('dir') === 'rtl' || document.documentElement.getAttribute('dir') === 'rtl';
    if (this.className.includes('grid-cols')) return box(0, 0, 640, 400);
    if (parent?.className.includes('grid-cols')) {
      const n = [...parent.children].indexOf(this);
      const col = n % 3;
      const left = rtl ? 640 - col * 212 - 200 : col * 212;
      return box(left, Math.floor(n / 3) * 192, 200, 180);
    }
    return origDiv.call(this);
  };
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  track.mockClear();
  await i18n.changeLanguage('en');
  svc.reorderPhotos.mockClear();
  refresh.mockClear();
  layoutGrid();
  installFrames();
});
afterEach(async () => {
  vi.useRealTimers();
  removeFrames();
  HTMLDivElement.prototype.getBoundingClientRect = origDiv;
  document.documentElement.removeAttribute('dir');
  act(() => useLightbox.getState().close());
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
});

async function show(photos: PhotoRecord[], over: Partial<CaseRecord> = {}) {
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', ...over };
  useEditor.setState({ c, photos, loading: false, missing: false, refreshPhotos: refresh as never });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><PhotosStep /><LightboxHost /></>));
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const q = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const main = (n: number) => q(`#photo-p${n} [data-reorder-main]`)[0]!;
const handle = (n: number) => main(n).parentElement!;
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame(); // the gesture reads the pointer once per frame
  });
const key = (target: EventTarget, k: string, opts: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
    await new Promise((r) => setTimeout(r, 20));
  });
/** The gallery order as the store holds it. */
const stored = () => useEditor.getState().photos.map((p) => p.id);
const shown = (category: string) =>
  q('[id^=photo-]')
    .map((e) => e.id.slice(6))
    .filter((id) => useEditor.getState().photos.find((p) => p.id === id)?.category === category);
const HINT = 'Hold a photo and drag to change its order, or drop it on another category to move it';

describe('reorder by hold and drag', () => {
  it('mouse: dragging a photo to the end of its category saves the new global order and leaves the other category alone', async () => {
    await show(mixed());
    expect(shown(catA)).toEqual(['p0', 'p1', 'p2']);
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 52, 50);
    expect(document.body.querySelector('.fixed')).toBeNull(); // 2px: still a click
    ptr(window, 'pointermove', 560, 60);
    expect(document.body.querySelector('.fixed')).not.toBeNull(); // the lifted tile floats under the pointer
    ptr(window, 'pointerup', 560, 60);
    await settle();
    expect(svc.reorderPhotos).toHaveBeenCalledTimes(1);
    expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p3', 'p2', 'p4', 'p0']);
    expect(stored()).toEqual(['p1', 'p3', 'p2', 'p4', 'p0']); // drawn at once
    expect(shown(catA)).toEqual(['p1', 'p2', 'p0']);
    expect(shown(catB)).toEqual(['p3', 'p4']);
    expect(refresh).toHaveBeenCalled();
  });

  it('while a tile is held the others make room, and nothing is saved before the drop', async () => {
    await show(mixed());
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    expect(shown(catA)).toEqual(['p1', 'p2', 'p0']);
    expect(svc.reorderPhotos).not.toHaveBeenCalled();
    expect(q('#photo-p0')[0]!.className).toContain('opacity-0'); // its own place is a dashed slot
    ptr(window, 'pointerup', 560, 60);
    await settle();
  });

  it('Escape puts everything back and saves nothing', async () => {
    await show(mixed());
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    await key(window, 'Escape');
    ptr(window, 'pointerup', 560, 60);
    await settle();
    expect(svc.reorderPhotos).not.toHaveBeenCalled();
    expect(shown(catA)).toEqual(['p0', 'p1', 'p2']);
  });

  it('a tap or a click still opens the photo viewer, and the click after a drop does not', async () => {
    await show(mixed());
    ptr(handle(1), 'pointerdown', 50, 50);
    ptr(window, 'pointerup', 50, 50);
    await act(async () => main(1).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle();
    expect(useLightbox.getState().index).toBe(2); // p1 is the third photo of the gallery (p0, p3, p1)
    act(() => useLightbox.getState().close());
    await settle();

    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    ptr(window, 'pointerup', 560, 60);
    await act(async () => main(0).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle();
    expect(useLightbox.getState().index).toBe(-1);
  });

  it('touch: a short swipe is left to scroll, a long press lifts the tile, a quick tap still opens it', async () => {
    await show(mixed());
    vi.useFakeTimers();
    // a swipe
    ptr(handle(0), 'pointerdown', 50, 50, 'touch');
    ptr(window, 'pointermove', 50, 90, 'touch');
    act(() => void vi.advanceTimersByTime(500));
    expect(document.body.querySelector('.fixed')).toBeNull();
    ptr(window, 'pointerup', 50, 90, 'touch');
    expect(svc.reorderPhotos).not.toHaveBeenCalled();
    // hold, drag, drop (one place later)
    ptr(handle(0), 'pointerdown', 50, 50, 'touch');
    act(() => void vi.advanceTimersByTime(400));
    expect(document.body.querySelector('.fixed')).not.toBeNull();
    ptr(window, 'pointermove', 400, 60, 'touch');
    ptr(window, 'pointerup', 400, 60, 'touch');
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p3', 'p0', 'p4', 'p2']);
    // a tap
    ptr(handle(2), 'pointerdown', 50, 50, 'touch');
    act(() => void vi.advanceTimersByTime(100));
    ptr(window, 'pointerup', 50, 50, 'touch');
    await act(async () => main(2).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(useLightbox.getState().index).toBeGreaterThanOrEqual(0);
  });

  it('the buttons on a tile never start a drag', async () => {
    await show(mixed());
    const edit = q('#photo-p0 button').find((b) => b.getAttribute('aria-label') === 'Edit photo: photo0.jpg')!;
    ptr(edit, 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    expect(document.body.querySelector('.fixed')).toBeNull();
    ptr(window, 'pointerup', 560, 60);
  });

  it('Alt+Arrow moves the focused photo one place, keeps focus on it and says so', async () => {
    await show(mixed());
    main(0).focus();
    await key(main(0), 'ArrowRight', { altKey: true });
    await settle();
    expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p3', 'p0', 'p4', 'p2']);
    expect(shown(catA)).toEqual(['p1', 'p0', 'p2']);
    expect(document.body.querySelector('[aria-live="polite"]')!.textContent).toBe('Moved to position 2 of 3');
    expect(document.activeElement).toBe(main(0));
    await key(main(0), 'ArrowUp', { altKey: true });
    await settle();
    expect(shown(catA)).toEqual(['p0', 'p1', 'p2']);
    await key(main(0), 'ArrowLeft', { altKey: true }); // already first: nothing happens
    expect(svc.reorderPhotos).toHaveBeenCalledTimes(2);
  });

  it('shows the "hold and drag" hint once, whenever there is something to drag, and not when there is nothing', async () => {
    await show(mixed());
    expect(q('p').filter((p) => p.textContent === HINT)).toHaveLength(1);
    await act(async () => root!.unmount());
    host!.remove();
    // two photos in two categories: each can be dragged to the other category
    await show([photo(0, catA, 0), photo(1, catB, 1)]);
    expect(q('p').filter((p) => p.textContent === HINT)).toHaveLength(1);
    await act(async () => root!.unmount());
    host!.remove();
    // a single photo can still go to another category
    await show([photo(0, catA, 0)]);
    expect(q('p').filter((p) => p.textContent === HINT)).toHaveLength(1);
    await act(async () => root!.unmount());
    host!.remove();
    // no photos: nothing to drag
    await show([]);
    expect(q('p').some((p) => p.textContent === HINT)).toBe(false);
  });

  it('works in Arabic: right-to-left drag, mirrored Alt+Arrow and an Arabic announcement', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.setAttribute('dir', 'rtl');
    await show(mixed());
    expect(q('p').some((p) => p.textContent === 'اضغط مطولًا على الصورة واسحبها لتغيير ترتيبها، أو أفلتها على تصنيف آخر لنقلها')).toBe(true);
    // In right-to-left the first tile is at the right: dragging it to the far left puts it last.
    ptr(handle(0), 'pointerdown', 590, 50);
    ptr(window, 'pointermove', 60, 60);
    ptr(window, 'pointerup', 60, 60);
    await settle();
    expect(svc.reorderPhotos).toHaveBeenLastCalledWith(['p1', 'p3', 'p2', 'p4', 'p0']);
    svc.reorderPhotos.mockClear();
    // ArrowLeft is "later" in right-to-left (p1 is now the first of its category).
    await key(main(1), 'ArrowLeft', { altKey: true });
    await settle();
    expect(svc.reorderPhotos).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[aria-live="polite"]')!.textContent).toBe('تم النقل إلى الموضع 2 من 3');
  });
});

describe('anonymous count: photo_drag_order', () => {
  const dragged = () => track.mock.calls.filter((a) => (a as unknown[])[0] === 'photo_drag_order');

  it('a drop that reorders counts once, with the specialty; the pick-up and the move before the drop count nothing', async () => {
    await show(mixed());
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    expect(dragged()).toHaveLength(0);
    ptr(window, 'pointerup', 560, 60);
    await settle();
    expect(dragged()).toEqual([['photo_drag_order', 'endo']]);
  });

  it('Escape, a plain tap and the keyboard (Alt+Arrow) count nothing', async () => {
    await show(mixed());
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    await key(window, 'Escape');
    ptr(window, 'pointerup', 560, 60);
    ptr(handle(1), 'pointerdown', 50, 50);
    ptr(window, 'pointerup', 50, 50);
    main(0).focus();
    await key(main(0), 'ArrowRight', { altKey: true });
    await settle();
    expect(svc.reorderPhotos).toHaveBeenCalled(); // the keyboard move really happened
    expect(dragged()).toHaveLength(0);
  });
});

