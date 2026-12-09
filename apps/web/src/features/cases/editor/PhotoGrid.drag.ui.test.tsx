import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { moveItem } from '@/ui/chipReorder';
import { PHONE_QUERY } from '@/lib/hooks';
import { PhotoGrid } from './PhotoGrid';

/**
 * What it costs to drag a photo. Every render of a tile draws a card (a `Card` from the shared primitives), so counting the
 * cards counts the tiles drawn. A grid that redraws all of its tiles on every pointer move is what made dragging jerky on a phone.
 */
const seen = vi.hoisted(() => ({ cards: {} as Record<string, number>, urls: {} as Record<string, number> }));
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
// (A compact tile has no Card: it draws its picture through objectUrl, so counting those calls per photo counts its renders.)
vi.mock('@/lib/hooks', async (orig) => ({
  ...(await orig<typeof import('@/lib/hooks')>()),
  objectUrl: (b?: { size: number }) => {
    if (b) seen.urls[`blob:${b.size}`] = (seen.urls[`blob:${b.size}`] ?? 0) + 1;
    return b ? `blob:${b.size}` : undefined;
  },
}));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const cat = cats[0]!.id;
const photo = (n: number): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: cat, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
let reorders: [number, number][] = [];
let order: string[] = [];
const origDiv = HTMLDivElement.prototype.getBoundingClientRect;
let gridReads = 0;
/** Tiles in a grid of three per row (200x180, 12px gaps); the grid is 640px wide. */
function layoutGrid() {
  HTMLDivElement.prototype.getBoundingClientRect = function (this: HTMLDivElement) {
    const box = (left: number, top: number, w: number, h: number) => ({ left, right: left + w, top, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    if (this.className.includes('grid-cols')) {
      gridReads++;
      return box(0, 0, 640, 400);
    }
    if (this.parentElement?.className.includes('grid-cols')) {
      const n = [...this.parentElement.children].indexOf(this);
      return box((n % 3) * 212, Math.floor(n / 3) * 192, 200, 180);
    }
    return origDiv.call(this);
  };
}

const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1' };
const noop = () => undefined;
const stable = { onOpen: noop, onEdit: noop, onEditPicture: noop, onBeforeAfter: noop };
function Harness() {
  const [list, setList] = useState(() => [0, 1, 2, 3, 4].map(photo));
  order = list.map((p) => p.id);
  return (
    <PhotoGrid
      list={list}
      c={c}
      cats={cats}
      flashId={null}
      canPair
      {...stable}
      onReorder={(from, to) => {
        reorders.push([from, to]);
        setList((cur) => moveItem(cur, from, to));
      }}
    />
  );
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  seen.cards = {};
  seen.urls = {};
  reorders = [];
  gridReads = 0;
  layoutGrid();
  installFrames();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Harness />));
});
afterEach(() => {
  removeFrames();
  HTMLDivElement.prototype.getBoundingClientRect = origDiv;
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const handle = (n: number) => document.body.querySelector<HTMLElement>(`#photo-p${n} [data-reorder-main]`)!.parentElement!;
const shown = () => [...document.body.querySelectorAll('[id^=photo-]')].map((e) => e.id.slice(6));
const floating = () => document.body.querySelector<HTMLElement>('body > div.fixed');
const move = (x: number, y: number) =>
  new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
const ptr = (target: EventTarget, type: string, x: number, y: number) =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });
/** Cards drawn since the last reset, per photo. */
const drawn = () => Object.fromEntries(Object.entries(seen.cards).filter(([, n]) => n > 0));

describe('dragging a photo is cheap', () => {
  it('moving the pointer inside the same slot redraws no tile at all, and the floating copy follows through a transform', () => {
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 60, 50); // past 4px: picked up
    expect(floating()).not.toBeNull();
    seen.cards = {};
    for (const [x, y] of [[70, 55], [80, 60], [90, 62], [100, 70]] as const) ptr(window, 'pointermove', x, y);
    expect(drawn()).toEqual({});
    // grabbed at (50, 50) on a tile whose corner is (0, 0): the copy sits at pointer - grab offset
    expect(floating()!.style.transform).toBe('translate3d(50px, 20px, 0)');
    expect(floating()!.style.left).toBe('');
    expect(floating()!.style.top).toBe('');
    ptr(window, 'pointerup', 100, 70);
    expect(reorders).toEqual([]); // still over its own slot
  });

  it('a change of slot redraws no other tile (at most the tile that was lifted)', () => {
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 60, 50);
    seen.cards = {};
    ptr(window, 'pointermove', 560, 60); // past the last tile of the row: the dragged tile makes room there
    expect(shown().slice(0, 3)).toEqual(['p1', 'p2', 'p0']); // the grid did change
    const redrawn = drawn();
    expect(Object.keys(redrawn).filter((id) => id !== 'photo-p0')).toEqual([]);
    expect(redrawn['photo-p0'] ?? 0).toBeLessThanOrEqual(1);
    seen.cards = {};
    ptr(window, 'pointermove', 565, 65); // same slot again
    expect(drawn()).toEqual({});
    ptr(window, 'pointerup', 565, 65);
  });

  it('picking up redraws only the tile that is lifted', () => {
    ptr(handle(1), 'pointerdown', 260, 50);
    seen.cards = {};
    ptr(window, 'pointermove', 270, 50);
    expect(Object.keys(drawn())).toEqual(['photo-p1']);
    ptr(window, 'pointerup', 270, 50);
  });

  it('several pointer moves inside one frame work out the slot once', () => {
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 60, 50);
    gridReads = 0;
    // The grid's box is read once each time the slot is worked out.
    for (const x of [100, 200, 300, 400, 500]) {
      const e = move(x, 50);
      Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
      act(() => void window.dispatchEvent(e));
    }
    expect(gridReads).toBe(0);
    expect(floating()!.style.transform).toBe('translate3d(10px, 0px, 0)'); // not even the copy has moved yet
    act(() => flushFrame());
    expect(gridReads).toBe(1);
    expect(floating()!.style.transform).toBe('translate3d(450px, 0px, 0)');
    ptr(window, 'pointerup', 500, 50);
  });

  it('a drop saves once with the right places, and the click that follows it is swallowed', () => {
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    ptr(window, 'pointerup', 560, 60);
    expect(reorders).toEqual([[0, 2]]);
    expect(order).toEqual(['p1', 'p2', 'p0', 'p3', 'p4']);
    expect(floating()).toBeNull();
    const opened = vi.fn();
    document.body.addEventListener('click', opened);
    act(() => document.body.querySelector<HTMLElement>('#photo-p0 [data-reorder-main]')!.click());
    document.body.removeEventListener('click', opened);
    expect(opened).not.toHaveBeenCalled();
  });

  it('Escape puts everything back and saves nothing', () => {
    ptr(handle(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 560, 60);
    expect(shown().slice(0, 3)).toEqual(['p1', 'p2', 'p0']);
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(shown()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(floating()).toBeNull();
    ptr(window, 'pointerup', 560, 60);
    expect(reorders).toEqual([]);
  });
});

describe('dragging a compact photo tile (phone) is just as cheap', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q === PHONE_QUERY, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
    act(() => root!.unmount());
    root = createRoot(host!);
    act(() => root!.render(<Harness />));
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });
  const tileBtn = (n: number) => document.body.querySelector<HTMLElement>(`#photo-p${n} [data-reorder-main]`)!;
  /** Times the picture of photo `n` was asked for (its thumbnail is `10 + n` bytes in this test). */
  const pictureCalls = (n: number) => seen.urls[`blob:${10 + n}`] ?? 0;

  it('renders the compact tiles', () => {
    expect(document.body.querySelector('#photo-p0 select')).toBeNull();
    expect(tileBtn(0).className).toContain('aspect-square');
  });

  it('moving inside one slot redraws nothing; a change of slot redraws no other tile', () => {
    ptr(tileBtn(0), 'pointerdown', 50, 50);
    ptr(window, 'pointermove', 60, 50);
    expect(floating()).not.toBeNull();
    seen.urls = {};
    for (const [x, y] of [[70, 55], [80, 60], [100, 70]] as const) ptr(window, 'pointermove', x, y);
    expect(seen.urls).toEqual({});
    expect(floating()!.style.transform).toBe('translate3d(50px, 20px, 0)');
    ptr(window, 'pointermove', 560, 60); // the slot changes
    expect(shown().slice(0, 3)).toEqual(['p1', 'p2', 'p0']);
    for (const n of [1, 2, 3, 4]) expect(pictureCalls(n)).toBe(0);
    seen.urls = {};
    ptr(window, 'pointermove', 565, 65);
    expect(seen.urls).toEqual({});
    ptr(window, 'pointerup', 565, 65);
    expect(reorders).toEqual([[0, 2]]);
  });

  it('picking a tile up redraws only that tile', () => {
    ptr(tileBtn(1), 'pointerdown', 260, 50);
    seen.urls = {};
    ptr(window, 'pointermove', 270, 50);
    for (const n of [0, 2, 3, 4]) expect(pictureCalls(n)).toBe(0);
    ptr(window, 'pointerup', 270, 50);
  });
});
