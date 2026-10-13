import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { PHONE_QUERY } from '@/lib/hooks';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { LightboxHost, useLightbox } from '@/ui/Lightbox';
import { ToastHost } from '@/ui/overlays';
import { PhotosStep } from './PhotosStep';

/**
 * The photo grid on a phone: small square tiles with the marks on them, and a panel with the buttons that opens on a tap.
 * (The wide tile of tablets and desktops is covered by the other PhotosStep tests, which run at desktop width.)
 */
const store = vi.hoisted(() => ({ rows: [] as PhotoRecord[] }));
const svc = vi.hoisted(() => ({
  deletePhoto: vi.fn(async (id: string) => {
    store.rows = store.rows.filter((p) => p.id !== id);
  }),
  restorePhoto: vi.fn(async (p: PhotoRecord) => {
    store.rows = [...store.rows, p].sort((a, b) => a.order - b.order);
  }),
  recategorize: vi.fn(async (p: PhotoRecord, to: string) => {
    store.rows = store.rows.map((x) => (x.id === p.id ? { ...x, category: to } : x));
  }),
  reorderPhotos: vi.fn(async (ids: string[]) => {
    store.rows = ids.map((id, order) => ({ ...store.rows.find((p) => p.id === id)!, order }));
  }),
}));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: (p: { photo: { id: string } }) => <div data-editor={p.photo.id} /> }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({
  default: (p: { editing: { id: string } | null; initialLeftId: string | null; initialRightId: string | null }) => (
    <div data-maker data-editing={p.editing?.id ?? ''} data-left={p.initialLeftId ?? ''} data-right={p.initialRightId ?? ''} />
  ),
}));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const [catA, catB] = [cats[0]!.id, cats[1]!.id];
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: catA, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});
const five = () => [0, 1, 2, 3, 4].map((n) => photo(n));

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const origDiv = HTMLDivElement.prototype.getBoundingClientRect;

function setPhone(on: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: on && q === PHONE_QUERY,
    media: q,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}
/** Square tiles, three to a row (100px, 8px gap) in a 316px grid; mirrored in right-to-left. */
function layoutGrid() {
  HTMLDivElement.prototype.getBoundingClientRect = function (this: HTMLDivElement) {
    const box = (left: number, top: number, w: number, h: number) => ({ left, right: left + w, top, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const rtl = this.closest('[dir]')?.getAttribute('dir') === 'rtl' || document.documentElement.getAttribute('dir') === 'rtl';
    if (this.className.includes('grid-cols')) return box(0, 0, 316, 300);
    if (this.parentElement?.className.includes('grid-cols')) {
      const n = [...this.parentElement.children].indexOf(this);
      const col = n % 3;
      return box(rtl ? 316 - col * 108 - 100 : col * 108, Math.floor(n / 3) * 108, 100, 100);
    }
    return origDiv.call(this);
  };
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  Object.values(svc).forEach((f) => f.mockClear());
  track.mockClear();
  setPhone(true);
  layoutGrid();
  installFrames();
});
afterEach(async () => {
  vi.useRealTimers();
  removeFrames();
  window.matchMedia = realMatchMedia;
  HTMLDivElement.prototype.getBoundingClientRect = origDiv;
  document.documentElement.removeAttribute('dir');
  act(() => useLightbox.getState().close());
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
});

const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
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
  await act(async () => root!.render(<><PhotosStep /><LightboxHost /><ToastHost /></>));
  await settle();
}
const q = (sel: string, from: ParentNode = document.body) => [...from.querySelectorAll<HTMLElement>(sel)];
const tile = (n: number) => q(`#photo-p${n}`)[0]!;
const tileBtn = (n: number) => q('[data-reorder-main]', tile(n))[0]!;
/** The actions panel (the full-screen viewer is a dialog too; only the panel has the category select). */
const dialog = () => q('[role="dialog"]').find((d) => d.querySelector('select')) ?? null;
const inDialog = (label: string) =>
  q('button', dialog()!).find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (el: HTMLElement | undefined, ms = 60) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await settle(ms);
};
const SLIDE_AWAY = 400; // the panel takes a moment to leave
const open = async (n: number) => {
  await click(tileBtn(n));
  expect(dialog()).not.toBeNull();
};
const roles = () => {
  const c = useEditor.getState().c!;
  return { hero: c.heroId, before: c.beforeIds, after: c.afterIds };
};
const gridIds = () => q('[id^=photo-]').map((e) => e.id.slice(6));
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });
const keydown = (target: EventTarget, k: string, opts: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
    await new Promise((r) => setTimeout(r, 20));
  });

describe('the compact tile', () => {
  it('on a phone each photo is one small square button, three to a row, with none of the wide tile\'s controls', async () => {
    await show(five());
    const grid = tile(0).parentElement!.parentElement!;
    expect(grid.className).toContain('grid-cols-3');
    expect(grid.className).toContain('min-[480px]:grid-cols-4');
    expect(grid.className).toContain('min-[640px]:grid-cols-5');
    expect(grid.className).toContain('gap-2');
    for (const n of [0, 1, 2, 3, 4]) {
      expect(q('button', tile(n))).toHaveLength(1);
      expect(q('select', tile(n))).toHaveLength(0);
      expect(q('img[data-patient-photo]', tile(n))).toHaveLength(1);
      expect(tileBtn(n).className).toContain('aspect-square');
      expect(tileBtn(n).className).toContain('touch-pan-y');
      expect(q('img', tile(n))[0]!.className).toContain('object-cover');
    }
    expect(tile(0).textContent).toBe(''); // no file name, no words on a tile without marks
    expect(q('[aria-label^="Edit photo"],[aria-label^="Delete photo"]', tile(0))).toHaveLength(0);
  });

  it('is named after the photo with its marks, says it opens options, and is a dialog button with the Alt+Arrow hint', async () => {
    await show(five(), { beforeIds: ['p1'], afterIds: ['p1', 'p2'] });
    expect(tileBtn(0).getAttribute('aria-label')).toBe('photo0.jpg. Opens photo options.');
    expect(tileBtn(1).getAttribute('aria-label')).toBe('photo1.jpg (Before, After). Opens photo options.');
    expect(tileBtn(2).getAttribute('aria-label')).toBe('photo2.jpg (After). Opens photo options.');
    expect(tileBtn(0).getAttribute('aria-haspopup')).toBe('dialog');
    expect(tileBtn(0).getAttribute('aria-keyshortcuts')).toContain('Alt+ArrowRight');
  });

  it('keeps a before/after picture whole (object-contain) and shows the Drive "pending" badge and the flash ring', async () => {
    await show([photo(0, { composite: { kind: 'beforeAfter', leftId: 'p1', rightId: 'p2', layout: {} as never } }), photo(1, { pending: true }), photo(2)]);
    expect(q('img', tile(0))[0]!.className).toContain('object-contain');
    expect(q('[data-pending-badge]', tile(1))).toHaveLength(1);
    expect(tile(0).id).toBe('photo-p0');
    expect(tile(0).className).toContain('scroll-mt-24');
  });

  it('marks the state on the thumbnail: Before, After, Cover, Beside name, the before/after picture, Edited', async () => {
    await show([photo(0, { cover: true }), photo(1), photo(2)], { heroId: 'p1', beforeIds: ['p1'], afterIds: ['p2'] });
    expect(tile(0).textContent).toBe('Cover');
    expect(tile(1).textContent).toBe('Beside nameBefore');
    expect(tile(2).textContent).toBe('After');
    const mark = q('span.truncate', tile(1))[0]!;
    expect(mark.className).toContain('text-[11px]');
  });

  it('shows the first marks and a "+N" for the rest when they would not fit', async () => {
    await show([photo(0, { cover: true, edit: {} as never })], { heroId: 'p0', beforeIds: ['p0'], afterIds: ['p0'] });
    // (a single photo cannot be dragged, which does not matter here)
    const text = tile(0).textContent!;
    expect(text).toMatch(/\+\d$/);
    expect(text).toContain('Cover');
    expect(text).not.toContain('Edited');
    expect(tileBtn(0).getAttribute('aria-label')).toBe('photo0.jpg (Cover, Beside name, Before, After, Edited). Opens photo options.');
  });

  it('at desktop width the wide tile is unchanged: its own buttons, name and category', async () => {
    setPhone(false);
    await show(five());
    const grid = tile(0).parentElement!.parentElement!;
    expect(grid.className).not.toContain('grid-cols-3');
    expect(q('button[aria-label="Edit photo: photo0.jpg"]', tile(0))).toHaveLength(1);
    expect(q('button[aria-label="Delete photo: photo0.jpg"]', tile(0))).toHaveLength(1);
    expect(q('select', tile(0))).toHaveLength(1);
    expect(tile(0).textContent).toContain('photo0.jpg');
    await click(q('[data-reorder-main]', tile(0))[0]);
    expect(dialog()).toBeNull(); // a tap opens the viewer there, never the panel
    expect(useLightbox.getState().index).toBe(0);
  });
});

describe('the actions panel', () => {
  it('opens on a tap with a preview, the file name, Before/After toggles, Edit, Delete, the category and a close button', async () => {
    await show(five());
    await open(1);
    const d = dialog()!;
    expect(d.textContent).toContain('photo1.jpg');
    expect(q('img[data-patient-photo]', d)).toHaveLength(1);
    expect(inDialog('View: photo1.jpg')).toBeTruthy();
    expect(inDialog('Before')!.getAttribute('aria-pressed')).toBe('false');
    expect(inDialog('After')!.getAttribute('aria-pressed')).toBe('false');
    expect(inDialog('Before')!.className).toContain('h-11');
    expect(inDialog('Edit photo')).toBeTruthy();
    expect(inDialog('Delete photo')).toBeTruthy();
    expect(inDialog('Before/after with this photo')).toBeTruthy();
    expect(inDialog('Close')).toBeTruthy();
    const select = q('select', d)[0] as HTMLSelectElement;
    expect(select.value).toBe(catA);
    expect(q('label', d).some((l) => l.textContent?.includes('Category'))).toBe(true);
  });

  it('counts photo_panel once each time the panel opens (specialty only), and nothing for drawing the grid or closing it', async () => {
    const panels = () => track.mock.calls.filter((a) => (a as unknown[])[0] === 'photo_panel');
    await show(five());
    expect(panels()).toHaveLength(0);
    await open(1);
    expect(panels()).toEqual([['photo_panel', 'endo']]);
    await click(inDialog('Close'), SLIDE_AWAY);
    await settle(SLIDE_AWAY);
    expect(panels()).toHaveLength(1);
    await open(2);
    expect(panels()).toHaveLength(2);
  });

  it('Before and After toggle the roles, and the button and the badge on the tile follow', async () => {
    await show(five());
    await open(1);
    await click(inDialog('Before'));
    expect(roles().before).toEqual(['p1']);
    expect(inDialog('Before')!.getAttribute('aria-pressed')).toBe('true');
    expect(tile(1).textContent).toBe('Before');
    await click(inDialog('After'));
    expect(roles().after).toEqual(['p1']);
    expect(tile(1).textContent).toBe('BeforeAfter');
    await click(inDialog('Before'));
    expect(roles().before).toEqual([]);
    expect(inDialog('Before')!.getAttribute('aria-pressed')).toBe('false');
    expect(dialog()).not.toBeNull(); // the panel stays open while toggling
  });

  it('Edit closes the panel and opens the editor for that photo', async () => {
    await show(five());
    await open(2);
    await click(inDialog('Edit photo'), SLIDE_AWAY);
    expect(q('[data-editor]').map((e) => e.getAttribute('data-editor'))).toEqual(['p2']);
    expect(dialog()).toBeNull();
  });

  it('a before/after picture has the two edit entries of the menu, and the first opens the maker', async () => {
    await show([photo(0, { composite: { kind: 'beforeAfter', leftId: 'p1', rightId: 'p2', layout: {} as never } }), photo(1), photo(2)]);
    await open(0);
    expect(inDialog('Edit before/after')).toBeTruthy();
    expect(inDialog('Edit as a picture')).toBeTruthy();
    expect(inDialog('Before/after with this photo')).toBeUndefined(); // it is a made picture itself
    await click(inDialog('Edit as a picture'), SLIDE_AWAY);
    expect(q('[data-editor]').map((e) => e.getAttribute('data-editor'))).toEqual(['p0']);
    await open(0);
    await click(inDialog('Edit before/after'), SLIDE_AWAY);
    expect(q('[data-maker]')[0]!.getAttribute('data-editing')).toBe('p0');
  });

  it('"Before/after with this photo" opens the maker with the photo in the before slot', async () => {
    await show(five());
    await open(3);
    await click(inDialog('Before/after with this photo'), SLIDE_AWAY);
    expect(q('[data-maker]')[0]!.getAttribute('data-left')).toBe('p3');
    expect(dialog()).toBeNull();
  });

  it('it is not offered with a single photo', async () => {
    await show([photo(0)]);
    await open(0);
    expect(inDialog('Before/after with this photo')).toBeUndefined();
  });

  it('the preview opens the full-screen viewer on that photo', async () => {
    await show(five());
    await open(2);
    await click(inDialog('View: photo2.jpg'), SLIDE_AWAY);
    expect(useLightbox.getState().index).toBe(2);
    expect(dialog()).toBeNull();
  });

  it('Delete closes the panel and removes the photo at once; Undo brings it back with its roles and does not reopen the panel', async () => {
    await show(five(), { heroId: 'p1', beforeIds: ['p0', 'p1'], afterIds: ['p1'] });
    await open(1);
    await click(inDialog('Delete photo'), SLIDE_AWAY);
    expect(svc.deletePhoto).toHaveBeenCalledWith('p1');
    expect(gridIds()).toEqual(['p0', 'p2', 'p3', 'p4']);
    expect(roles()).toEqual({ hero: null, before: ['p0'], after: [] });
    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain('Photo removed');
    await click(q('button').filter((b) => b.textContent?.trim() === 'Undo').at(-1), SLIDE_AWAY);
    expect(svc.restorePhoto).toHaveBeenCalledTimes(1);
    expect(gridIds()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(roles()).toEqual({ hero: 'p1', before: ['p0', 'p1'], after: ['p1'] });
    expect(dialog()).toBeNull();
  });

  it('"Category" moves the photo (with the "learned" note) and the panel closes, because the tile is no longer here', async () => {
    await show([photo(0, { autoCategory: catA }), photo(1), photo(2)]);
    await open(0);
    const select = q('select', dialog()!)[0] as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, catB);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(SLIDE_AWAY);
    expect(svc.recategorize).toHaveBeenCalledTimes(1);
    expect(svc.recategorize.mock.calls[0]![1]).toBe(catB);
    expect(useEditor.getState().photos.find((p) => p.id === 'p0')!.category).toBe(catB);
    expect(document.body.textContent).toContain('similar photos will go to');
    expect(dialog()).toBeNull();
  });

  it('Escape closes it and focus goes back to the tile', async () => {
    await show(five());
    tileBtn(2).focus();
    await open(2);
    await keydown(document.activeElement ?? document.body, 'Escape');
    await settle(SLIDE_AWAY);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(tileBtn(2));
  });

  it('the close button closes it; focus returns to the tile even if the tap never focused it (some touch browsers)', async () => {
    await show(five());
    await open(2); // the tile was never focused
    await click(inDialog('Close'), SLIDE_AWAY);
    await settle(SLIDE_AWAY);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(tileBtn(2));
  });

  it('closes cleanly when the photo goes away behind it', async () => {
    await show(five());
    await open(4);
    await act(async () => {
      store.rows = store.rows.filter((p) => p.id !== 'p4');
      useEditor.setState({ photos: [...store.rows] });
    });
    await settle(SLIDE_AWAY);
    expect(dialog()).toBeNull();
    // and it does not come back when the same photo does
    await act(async () => {
      store.rows = five();
      useEditor.setState({ photos: [...store.rows] });
    });
    await settle(SLIDE_AWAY);
    expect(dialog()).toBeNull();
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.setAttribute('dir', 'rtl');
    await show(five(), { beforeIds: ['p0'] });
    expect(tileBtn(0).getAttribute('aria-label')).toBe('photo0.jpg (قبل). يفتح خيارات الصورة.');
    expect(tile(0).textContent).toBe('قبل');
    await open(0);
    expect(inDialog('قبل')!.getAttribute('aria-pressed')).toBe('true');
    expect(inDialog('بعد')!.getAttribute('aria-pressed')).toBe('false');
    expect(inDialog('حذف الصورة')).toBeTruthy();
    expect(inDialog('تعديل الصورة')).toBeTruthy();
    expect(dialog()!.textContent).toContain('اختر ما تريد فعله بهذه الصورة.');
  });
});

describe('reordering on the compact grid', () => {
  it('a drag moves the tile, saves once, and the click after the drop does not open the panel', async () => {
    await show(five());
    ptr(tileBtn(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 60, 50);
    expect(q('body > div.fixed')).toHaveLength(1);
    // the copy is the square picture at the tile's size, with no name under it
    const copy = q('body > div.fixed')[0]!;
    expect(copy.style.width).toBe('100px');
    expect(copy.textContent).toBe('');
    expect(q('p', copy)).toHaveLength(0);
    ptr(window, 'pointermove', 310, 50);
    expect(gridIds().slice(0, 3)).toEqual(['p1', 'p2', 'p0']);
    expect(tile(0).className).toContain('opacity-0');
    ptr(window, 'pointerup', 310, 50);
    await act(async () => tileBtn(0).dispatchEvent(new MouseEvent('click', { bubbles: true }))); // the click that follows the release
    await settle(SLIDE_AWAY);
    expect(svc.reorderPhotos).toHaveBeenCalledTimes(1);
    expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p2', 'p0', 'p3', 'p4']);
    expect(dialog()).toBeNull();
    // a plain tap afterwards does open it
    await click(tileBtn(0));
    expect(dialog()).not.toBeNull();
  });

  it('Escape while dragging puts everything back and opens nothing', async () => {
    await show(five());
    ptr(tileBtn(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 310, 50);
    await keydown(window, 'Escape');
    ptr(window, 'pointerup', 310, 50);
    await settle();
    expect(gridIds()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(svc.reorderPhotos).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('touch: hold about 350 ms to lift, a quick tap opens the panel', async () => {
    await show(five());
    vi.useFakeTimers();
    ptr(tileBtn(0), 'pointerdown', 50, 50, 'touch');
    act(() => void vi.advanceTimersByTime(400));
    expect(q('body > div.fixed')).toHaveLength(1);
    ptr(window, 'pointermove', 160, 50, 'touch');
    ptr(window, 'pointerup', 160, 50, 'touch');
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p0', 'p2', 'p3', 'p4']);
    ptr(tileBtn(2), 'pointerdown', 50, 50, 'touch');
    act(() => void vi.advanceTimersByTime(100));
    ptr(window, 'pointerup', 50, 50, 'touch');
    await act(async () => tileBtn(2).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    expect(dialog()).not.toBeNull();
  });

  it('Alt+Arrow moves the focused tile one place, says so, and keeps focus on it', async () => {
    await show(five());
    tileBtn(0).focus();
    await keydown(tileBtn(0), 'ArrowRight', { altKey: true });
    await settle();
    expect(svc.reorderPhotos).toHaveBeenCalledWith(['p1', 'p0', 'p2', 'p3', 'p4']);
    expect(gridIds()).toEqual(['p1', 'p0', 'p2', 'p3', 'p4']);
    expect(q('[aria-live="polite"]').some((e) => e.textContent === 'Moved to position 2 of 5')).toBe(true);
    expect(document.activeElement).toBe(tileBtn(0));
    // Alt+Down moves it a place too (the grid is two-dimensional)
    await keydown(tileBtn(0), 'ArrowDown', { altKey: true });
    await settle();
    expect(gridIds()).toEqual(['p1', 'p2', 'p0', 'p3', 'p4']);
    expect(dialog()).toBeNull();
  });

  it('right-to-left: Alt+Left moves a tile later', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.setAttribute('dir', 'rtl');
    await show(five());
    tileBtn(0).focus();
    await keydown(tileBtn(0), 'ArrowLeft', { altKey: true });
    await settle();
    expect(gridIds()).toEqual(['p1', 'p0', 'p2', 'p3', 'p4']);
    expect(q('[aria-live="polite"]').some((e) => e.textContent === 'تم النقل إلى الموضع 2 من 5')).toBe(true);
  });
});

describe('the shot checklist (the shared fold)', () => {
  it('is a real button with aria-expanded and aria-controls, closed on a phone, with how many shots are taken; opening it moves nothing above it', async () => {
    await show([photo(0)]);
    const section = q('[data-shot-list]')[0]!;
    const header = q('button[aria-expanded]', section)[0] as HTMLButtonElement;
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(header.className).toContain('min-h-14'); // every section header is 56 px or taller
    const body = document.getElementById(header.getAttribute('aria-controls')!)!;
    expect(body.hasAttribute('hidden')).toBe(true);
    const taken = Number(/(\d+) of \d+/.exec(header.textContent ?? '')![1]); // how many shots are done, said in the header
    const above = section.previousElementSibling?.outerHTML ?? '';
    await click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(body.hasAttribute('hidden')).toBe(false);
    expect(q('[data-shot-done="true"]', body).length).toBe(taken);
    expect(section.previousElementSibling?.outerHTML ?? '').toBe(above);
  });
});
