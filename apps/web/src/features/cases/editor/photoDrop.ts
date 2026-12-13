import { createContext, useContext, useSyncExternalStore } from 'react';
import { autoScrollDelta, indexFromPoint, resolveSlot, type Rest } from '@/ui/chipReorder';
import { columnGapOf, type AwayOptions, type AwayRoute } from '@/ui/useReorderGesture';

/**
 * Dragging a photo to another category. The gesture itself is `useReorderGesture` (it lives in the grid the photo came from and
 * moves the floating copy, scrolls the page and reads the pointer once per frame); this file is the part that knows about the
 * OTHER categories: where each section, grid and chip sits, which of them the pointer is over, and what that target looks like.
 * One `DropZones` per photos page, shared through context.
 *
 * What a drop on each place does (`route`):
 *  - a chip of the bar (every category but the photo's own, empty ones included): the photo goes to the END of that category;
 *  - another category's grid: the photo goes where the dashed slot shows (the tiles there make room);
 *  - another category's header, hint or any empty space of its section: the END of that category;
 *  - its own category (grid or section): the grid's own reordering, exactly as without this file;
 *  - anywhere else: nothing; a release cancels.
 *
 * Speed. The targets are found from rectangles read once per frame, and only when the pointer moved or the page scrolled (the hook
 * decides that). The state below changes only when the TARGET changes (category, slot, chip), never on a pointer move that stays
 * on the same target, and every reader selects a primitive, so a grid redraws only when ITS slot changes and the memoised tiles never do.
 */

/** Where a drop would put the photo: `slot` is its position among the target category's photos (0 = first; the count = last). */
export interface DropHit {
  category: string;
  slot: number;
  /** On a tile or header of a section (`grid`), or on a chip of the bar (`chip`). */
  via: 'grid' | 'chip';
}

export interface DropState {
  /** The photo being dragged; null when nothing is dragged (the bar is then not drawn at all). */
  drag: { photoId: string; category: string; w: number; h: number } | null;
  over: DropHit | null;
}

/** What a category's grid shows the zones: its element, its tiles (in list order), the dashed slot (while it has one) and how many photos it holds. */
export interface GridApi {
  grid: () => HTMLElement | null;
  item: (i: number) => HTMLElement | null;
  placeholder: () => HTMLElement | null;
  count: () => number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const inside = (r: Box & { width?: number; height?: number }, x: number, y: number) =>
  (r.width === undefined || r.width > 0) && (r.height === undefined || r.height > 0) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/** The nearest ancestor that scrolls (whether or not its content overflows right now), else null for the page itself. */
export function scrollBox(el: Element | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    if (p === document.body || p === document.documentElement) break;
    if (/(auto|scroll|overlay)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** Pixels per frame the chip strip scrolls sideways while the pointer rests at one of its ends, and how wide that zone is. */
const STRIP_EDGE = 48;
const STRIP_SPEED = 12;

const HERE: AwayRoute<DropHit> = { kind: 'here' };
const NOWHERE: AwayRoute<DropHit> = { kind: 'nowhere' };

export class DropZones {
  private state: DropState = { drag: null, over: null };
  private listeners = new Set<() => void>();
  private sections = new Map<string, HTMLElement>();
  private sectionRefs = new Map<string, (el: HTMLElement | null) => void>();
  private grids = new Map<string, GridApi>();
  private bar: HTMLElement | null = null;
  /** The bar's box and how far it covers the bottom of the scrolled area, read once and kept (it is pinned: only a resize moves it). */
  private barBox: (Box & { width: number; height: number; cover: number }) | null = null;
  private scroller: HTMLElement | null = null;
  private rest: Rest | null = null;
  /** Saves a drop on another category (set by the page that owns the photos). */
  mover: ((photoId: string, hit: DropHit) => void) | null = null;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  get = () => this.state;
  private set(next: DropState) {
    this.state = next;
    for (const l of [...this.listeners]) l();
  }

  /** A ref callback for a category's section element (its header, hint and grid); stable per category. */
  sectionRef(category: string) {
    let ref = this.sectionRefs.get(category);
    if (!ref) {
      ref = (el) => void (el ? this.sections.set(category, el) : this.sections.delete(category));
      this.sectionRefs.set(category, ref);
    }
    return ref;
  }
  setGrid(category: string, api: GridApi | null) {
    if (api) this.grids.set(category, api);
    else this.grids.delete(category);
  }
  /** The bar element (null when it goes away). Called again when the bar has moved. */
  setBar(el: HTMLElement | null) {
    this.bar = el;
    this.barBox = null;
  }

  /** Where the bar is pinned: the edges of the scrolled area it sits over, as distances from the screen's edges (all 0 for a page that scrolls itself). */
  scrollerBox() {
    const el = this.scroller;
    if (!el) return { left: 0, right: 0, bottom: 0 };
    const r = el.getBoundingClientRect();
    return { left: r.left, right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom };
  }

  private barRect() {
    if (!this.bar) return null;
    if (!this.barBox) {
      const r = this.bar.getBoundingClientRect();
      const bottom = this.scroller ? this.scroller.getBoundingClientRect().bottom : window.innerHeight;
      this.barBox = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cover: Math.max(0, bottom - r.top) };
    }
    return this.barBox;
  }

  /** The hooks the dragging grid gives `useReorderGesture` (it adds `begin` and `drop`, which need to know which photo it is). */
  readonly away: Pick<AwayOptions<DropHit>, 'route' | 'hover' | 'cover' | 'end'> = {
    route: (x, y, rtl) => this.route(x, y, rtl),
    hover: (x, y) => this.hover(x, y),
    cover: () => this.barRect()?.cover ?? 0,
    end: () => this.end(),
  };

  begin(photoId: string, category: string, size: { w: number; h: number }) {
    this.rest = null;
    this.barBox = null;
    this.scroller = scrollBox(this.grids.get(category)?.grid() ?? null);
    this.set({ drag: { photoId, category, ...size }, over: null });
  }
  end() {
    this.scroller = null;
    this.barBox = null;
    if (this.state.drag || this.state.over) this.set({ drag: null, over: null });
  }
  drop(photoId: string, hit: DropHit) {
    this.mover?.(photoId, hit);
  }

  /** The pointer is over the bar: the page's edge scroll stays off, and a pointer resting at either end of the chip strip scrolls it sideways. */
  private hover(x: number, y: number) {
    const bar = this.barRect();
    if (!bar || !inside(bar, x, y)) return false;
    const strip = this.bar!.querySelector<HTMLElement>('[data-drop-strip]');
    if (strip) {
      const r = strip.getBoundingClientRect();
      const d = autoScrollDelta(x, r.left, r.right, STRIP_EDGE, STRIP_SPEED);
      if (d) strip.scrollLeft += d;
    }
    return true;
  }

  /** Change what is targeted. Nothing is notified unless the target really changed. */
  private over(next: DropHit | null): void {
    const cur = this.state.over;
    if (cur === next || (cur && next && cur.category === next.category && cur.slot === next.slot && cur.via === next.via)) return;
    if (!cur || !next || cur.category !== next.category || cur.via !== next.via) this.rest = null;
    this.set({ ...this.state, over: next });
  }

  private route(x: number, y: number, rtl: boolean): AwayRoute<DropHit> {
    const drag = this.state.drag;
    if (!drag) return HERE;

    // The bar is on top of everything: over a chip is that category (at its end); over the rest of the bar is nothing.
    const bar = this.barRect();
    if (bar && inside(bar, x, y)) {
      for (const chip of this.bar!.querySelectorAll<HTMLElement>('[data-drop-chip]')) {
        if (!inside(chip.getBoundingClientRect(), x, y)) continue;
        const category = chip.dataset.dropChip!;
        const hit: DropHit = { category, slot: this.grids.get(category)?.count() ?? 0, via: 'chip' };
        this.over(hit);
        return { kind: 'away', hit, vacate: false };
      }
      this.over(null);
      return NOWHERE;
    }

    // The photo's own category: the grid reorders it as it always did (its section counts, so the header and the gaps are not "nothing").
    const own = this.grids.get(drag.category);
    const ownSection = this.sections.get(drag.category);
    if ((own?.grid() && inside(own.grid()!.getBoundingClientRect(), x, y)) || (ownSection && inside(ownSection.getBoundingClientRect(), x, y))) {
      this.over(null);
      return HERE;
    }

    // Another category's section. Only the part the person can see counts: a section partly under the page's header is not a target there.
    const clip = this.scroller ? this.scroller.getBoundingClientRect() : null;
    if (!clip || inside(clip, x, y)) {
      for (const [category, section] of this.sections) {
        const api = this.grids.get(category);
        if (category === drag.category || !api || !inside(section.getBoundingClientRect(), x, y)) continue;
        const grid = api.grid();
        const box = grid?.getBoundingClientRect();
        const slot = grid && box && inside(box, x, y) ? this.slotIn(category, api, grid, box, x, y, rtl) : api.count();
        const hit: DropHit = { category, slot, via: 'grid' };
        this.over(hit);
        return { kind: 'away', hit, vacate: true };
      }
    }
    this.over(null);
    return NOWHERE;
  }

  /** The slot the photo would take among the tiles of another category's grid: the same maths as inside its own grid (`chipReorder`). */
  private slotIn(category: string, api: GridApi, grid: HTMLElement, box: DOMRect, x: number, y: number, rtl: boolean) {
    const count = api.count();
    const rects: DOMRect[] = [];
    for (let i = 0; i < count; i++) {
      const el = api.item(i);
      if (el) rects.push(el.getBoundingClientRect());
    }
    // The dashed slot, once the grid has one, is the "self" of the maths: the tiles have already made room around it.
    const self = api.placeholder()?.getBoundingClientRect();
    const proposed = indexFromPoint(rects, x, y, rtl, self, box.width, columnGapOf(grid));
    const cur = this.state.over;
    const same = cur?.via === 'grid' && cur.category === category;
    const settled = resolveSlot(same ? cur.slot : proposed, proposed, { x: x - box.left, y: y - box.top }, same ? this.rest : null);
    this.rest = settled.rest;
    return settled.slot;
  }
}

export const DropZonesContext = createContext<DropZones | null>(null);

export const useDropZones = () => useContext(DropZonesContext);

const noSubscribe = () => () => undefined;

/**
 * Read one value out of the drop state. `select` must return a primitive (or something that is the same object while nothing
 * changed): the reader is redrawn only when that value changes. Without zones (a grid used on its own) it is always `idle`.
 */
export function useDropValue<T>(zones: DropZones | null, select: (s: DropState) => T, idle: T): T {
  return useSyncExternalStore(
    zones ? zones.subscribe : noSubscribe,
    () => (zones ? select(zones.get()) : idle),
    () => idle,
  );
}
