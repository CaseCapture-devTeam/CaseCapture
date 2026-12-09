import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ChipListApi } from '@/ui/ChipInput';
import { indexFromPoint, resolveSlot, type Rest } from '@/ui/chipReorder';
import { columnGapOf, type AwayOptions, type AwayRoute } from '@/ui/useReorderGesture';
import { inside, scrollBox } from './photoDrop';

/**
 * Dragging a treatment step into another stage. The gesture itself is `useReorderGesture` (it lives in the list the step came from, moves the floating copy, scrolls the page
 * and reads the pointer once per frame); this file is the part that knows about the OTHER stages: where each stage card and its list of steps sit, which of them the pointer is
 * over, and what that target looks like. One `StepZones` per journey screen, shared through context. It is `photoDrop.ts` for steps, and works the same way.
 *
 * What a drop on each place does (`route`):
 *  - the step's own stage (its list or any part of its card): the list's own reordering, exactly as without this file;
 *  - another stage's list of steps: the step goes where the dashed slot shows (the rows there make room);
 *  - another stage's header or any other part of its card, or a stage with no steps: the END of that stage;
 *  - anywhere else: nothing; a release cancels.
 *
 * Speed. The targets are found from rectangles read once per frame, and only when the pointer moved or the page scrolled (the hook decides that). The state below changes only
 * when the TARGET changes (stage or slot), never on a pointer move that stays on the same target, and every reader selects a primitive, so a stage redraws only when ITS
 * slot changes.
 */

/** Where a drop would put the step: `slot` is its position among the target stage's steps (0 = first; the count = last). */
export interface StepHit {
  stageId: string;
  slot: number;
}

/** The step that is dragged, as the stage it came from knows it. */
export interface DraggedStep {
  stageId: string;
  text: string;
}

export interface StepDropState {
  /** The step being dragged (its stage and size); null when nothing is dragged. */
  drag: { stageId: string; w: number; h: number } | null;
  over: StepHit | null;
}

const HERE: AwayRoute<StepHit> = { kind: 'here' };
const NOWHERE: AwayRoute<StepHit> = { kind: 'nowhere' };

/** How far (px) outside a stage card a pointer still counts as over it: a little more than half the space between two cards (16 px), so the gaps belong to a card. */
const GAP_REACH = 10;

/** A box made `by` px bigger on every side (a box with no size stays one: it is not on the screen). */
const grown = (r: DOMRect, by: number) =>
  by && r.width > 0 && r.height > 0 ? { left: r.left - by, right: r.right + by, top: r.top - by, bottom: r.bottom + by, width: r.width + 2 * by, height: r.height + 2 * by } : r;

export class StepZones {
  private state: StepDropState = { drag: null, over: null };
  private listeners = new Set<() => void>();
  private sections = new Map<string, () => HTMLElement | null>();
  private lists = new Map<string, ChipListApi>();
  private scroller: HTMLElement | null = null;
  private rest: Rest | null = null;
  /** Saves a drop on another stage (set by the screen that owns the steps). */
  mover: ((from: DraggedStep, hit: StepHit) => void) | null = null;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  get = () => this.state;
  private set(next: StepDropState) {
    this.state = next;
    for (const l of [...this.listeners]) l();
  }

  /** A stage's card (its header, its steps and everything else in it): a function that finds the element, or null when the stage goes away. */
  setSection(stageId: string, find: (() => HTMLElement | null) | null) {
    if (find) this.sections.set(stageId, find);
    else this.sections.delete(stageId);
  }
  /** A stage's list of steps (what `ChipInput`'s `register` gives), or null when it goes away. */
  setList(stageId: string, api: ChipListApi | null) {
    if (api) this.lists.set(stageId, api);
    else this.lists.delete(stageId);
  }

  /** The hooks the dragging list gives `useReorderGesture` (it adds `begin` and `drop`, which need to know which step it is). */
  readonly away: Pick<AwayOptions<StepHit>, 'route' | 'end'> = {
    route: (x, y, rtl) => this.route(x, y, rtl),
    end: () => this.end(),
  };

  begin(stageId: string, size: { w: number; h: number }) {
    this.rest = null;
    this.scroller = scrollBox(this.lists.get(stageId)?.list() ?? null);
    this.set({ drag: { stageId, ...size }, over: null });
  }
  end() {
    this.scroller = null;
    if (this.state.drag || this.state.over) this.set({ drag: null, over: null });
  }
  drop(from: DraggedStep, hit: StepHit) {
    this.mover?.(from, hit);
  }

  /** Change what is targeted. Nothing is notified unless the target really changed. */
  private over(next: StepHit | null): void {
    const cur = this.state.over;
    if (cur === next || (cur && next && cur.stageId === next.stageId && cur.slot === next.slot)) return;
    if (!cur || !next || cur.stageId !== next.stageId) this.rest = null;
    this.set({ ...this.state, over: next });
  }

  private route(x: number, y: number, rtl: boolean): AwayRoute<StepHit> {
    const drag = this.state.drag;
    if (!drag) return HERE;
    // First the cards themselves, then the thin space around each one: a finger that lets go in the gap between two stages means the nearer one, not "nothing"
    // (a release there used to put the step in its own list, and must not be thrown away now).
    return this.routeWithin(drag.stageId, x, y, rtl, 0) ?? this.routeWithin(drag.stageId, x, y, rtl, GAP_REACH) ?? (this.over(null), NOWHERE);
  }

  /** Where the pointer is, counting every card as `reach` px bigger on each side; undefined when it is over none of them. */
  private routeWithin(ownId: string, x: number, y: number, rtl: boolean, reach: number): AwayRoute<StepHit> | undefined {
    // The step's own stage: its list reorders it as it always did (the whole card counts, so the header is not "nothing").
    const own = this.sections.get(ownId)?.();
    if (own && inside(grown(own.getBoundingClientRect(), reach), x, y)) {
      this.over(null);
      return HERE;
    }

    // Another stage's card. Only the part the person can see counts: a card partly under the page's header is not a target there.
    const clip = this.scroller ? this.scroller.getBoundingClientRect() : null;
    if (clip && !inside(clip, x, y)) return undefined;
    for (const [stageId, find] of this.sections) {
      const api = this.lists.get(stageId);
      const section = find();
      if (stageId === ownId || !api || !section || !inside(grown(section.getBoundingClientRect(), reach), x, y)) continue;
      const list = api.list();
      const box = list?.getBoundingClientRect();
      const slot = list && box && inside(box, x, y) ? this.slotIn(stageId, api, list, box, x, y, rtl) : api.count();
      const hit: StepHit = { stageId, slot };
      this.over(hit);
      return { kind: 'away', hit, vacate: true };
    }
    return undefined;
  }

  /** The slot the step would take among the rows of another stage's list: the same maths as inside its own list (`chipReorder`). */
  private slotIn(stageId: string, api: ChipListApi, list: HTMLElement, box: DOMRect, x: number, y: number, rtl: boolean) {
    const count = api.count();
    const rects: DOMRect[] = [];
    for (let i = 0; i < count; i++) {
      const el = api.item(i);
      if (el) rects.push(el.getBoundingClientRect());
    }
    // The dashed slot, once the list has one, is the "self" of the maths: the rows have already made room around it. On the first frame over this list it is not drawn yet; the
    // step then counts as sitting just below the last row (alone on its own row), so that rows are told apart by their vertical middle from the very first frame, as they are
    // after it, and the slot does not jump once the dashed slot appears.
    const last = rects[rects.length - 1];
    const drag = this.state.drag;
    const self =
      api.placeholder()?.getBoundingClientRect() ??
      (last && drag ? { left: box.left, right: box.left + drag.w, top: last.bottom + 1, bottom: last.bottom + 1 + drag.h } : undefined);
    const proposed = indexFromPoint(rects, x, y, rtl, self, box.width, columnGapOf(list));
    const cur = this.state.over;
    const same = cur?.stageId === stageId;
    const settled = resolveSlot(same ? cur.slot : proposed, proposed, { x: x - box.left, y: y - box.top }, same ? this.rest : null);
    this.rest = settled.rest;
    return settled.slot;
  }
}

export const StepZonesContext = createContext<StepZones | null>(null);

export const useStepZones = () => useContext(StepZonesContext);

const noSubscribe = () => () => undefined;

/**
 * Read one value out of the drop state. `select` must return a primitive (or something that is the same object while nothing changed): the reader is redrawn only when that
 * value changes. Without zones (a stage used on its own) it is always `idle`.
 */
export function useStepZoneValue<T>(zones: StepZones | null, select: (s: StepDropState) => T, idle: T): T {
  return useSyncExternalStore(
    zones ? zones.subscribe : noSubscribe,
    () => (zones ? select(zones.get()) : idle),
    () => idle,
  );
}
