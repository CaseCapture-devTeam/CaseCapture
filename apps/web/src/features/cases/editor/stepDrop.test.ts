import { describe, expect, it, vi } from 'vitest';
import type { ChipListApi } from '@/ui/ChipInput';
import type { AwayRoute } from '@/ui/useReorderGesture';
import { StepZones, type StepHit } from './stepDrop';

/**
 * Where a step dragged out of its stage would land: the stage under the pointer, the slot among its rows, the end of a stage, nothing.
 * The page is three stage cards one under the other (jsdom has no layout, so every box is given):
 *
 *   A   0-200   (the step's own stage)   rows 40-80, 90-130, 140-180
 *   B 220-520   header 220-260           rows 270-310, 320-360, 370-410, then the add field
 *   C 540-640   a stage with no steps    (no list at all)
 *
 * Rows are 40 px tall and 10 px apart. Stage B's rows make room around its dashed slot once the zones have set one, as the real list does.
 */
const ROW = 40;
const GAP = 10;
const box = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const el = (rect: () => DOMRect) => {
  const e = document.createElement('div');
  e.getBoundingClientRect = rect;
  return e;
};

function world(opts: { rows?: number } = {}) {
  const zones = new StepZones();
  const rowsB = opts.rows ?? 3;
  const slotNow = () => zones.get().over?.stageId === 'B' ? zones.get().over!.slot : -1;
  /** The rows of B in the layout with its dashed slot (if any) in: row i sits after the slot when i >= slot. */
  const rowTop = (i: number) => 270 + (i + (slotNow() >= 0 && i >= slotNow() ? 1 : 0)) * (ROW + GAP);
  const rowEls = Array.from({ length: rowsB }, (_, i) => el(() => box(0, rowTop(i), 300, rowTop(i) + ROW)));
  const slotEl = el(() => box(0, 270 + slotNow() * (ROW + GAP), 300, 270 + slotNow() * (ROW + GAP) + ROW));
  const listB = el(() => box(0, 270, 300, 270 + (rowsB + (slotNow() >= 0 ? 1 : 0)) * (ROW + GAP) - GAP));
  const apiB: ChipListApi = { list: () => listB, item: (i) => rowEls[i] ?? null, placeholder: () => (slotNow() >= 0 ? slotEl : null), count: () => rowsB };
  const rowsA = [0, 1, 2].map((i) => el(() => box(0, 40 + i * (ROW + GAP), 300, 40 + i * (ROW + GAP) + ROW)));
  const listA = el(() => box(0, 40, 300, 180));
  const apiA: ChipListApi = { list: () => listA, item: (i) => rowsA[i] ?? null, placeholder: () => null, count: () => 3 };
  const apiC: ChipListApi = { list: () => null, item: () => null, placeholder: () => null, count: () => 0 };
  zones.setSection('A', () => el(() => box(0, 0, 300, 200)));
  zones.setSection('B', () => el(() => box(0, 220, 300, 520)));
  zones.setSection('C', () => el(() => box(0, 540, 300, 640)));
  zones.setList('A', apiA);
  zones.setList('B', apiB);
  zones.setList('C', apiC);
  const route = (x: number, y: number, rtl = false): AwayRoute<StepHit> => zones.away.route(x, y, rtl);
  const hit = (r: AwayRoute<StepHit>) => (r.kind === 'away' ? r.hit : null);
  zones.begin('A', { w: 300, h: ROW });
  return { zones, route, hit };
}

describe('StepZones: where a dragged step would land', () => {
  it('over its own stage (list, header or any gap of the card) the list\'s own reordering decides, and nothing is targeted', () => {
    const { zones, route } = world();
    for (const [x, y] of [[100, 100], [100, 10], [100, 195], [5, 60]] as const) {
      expect(route(x, y)).toEqual({ kind: 'here' });
      expect(zones.get().over).toBeNull();
    }
  });

  it('over another stage\'s rows it names the slot the dashed slot would take, from the vertical middle of the row under the pointer', () => {
    // (each question on a fresh page: once a slot is set the rows make room around it, as they do on screen)
    expect(world().hit(world().route(150, 275))).toEqual({ stageId: 'B', slot: 0 }); // upper half of the first row
    for (const x of [20, 150, 290]) {
      const w = world();
      expect(w.hit(w.route(x, 345))).toEqual({ stageId: 'B', slot: 2 }); // lower half of the second row: left or right makes no difference
      expect(w.zones.get().over).toEqual({ stageId: 'B', slot: 2 });
    }
    const { route } = world();
    expect(route(150, 275)).toMatchObject({ kind: 'away', vacate: true }); // the step leaves its own list as soon as it is over another stage
  });

  it('works the same right to left', () => {
    const [one, two] = [world(), world()];
    expect(one.hit(one.route(280, 275, true))).toEqual({ stageId: 'B', slot: 0 });
    expect(two.hit(two.route(20, 405, true))).toEqual({ stageId: 'B', slot: 3 });
  });

  it('on a stage\'s header, below its rows or anywhere else on its card it is the END of that stage; on a stage with no steps it is the first place', () => {
    const { route, hit } = world();
    expect(hit(route(100, 235))).toEqual({ stageId: 'B', slot: 3 }); // header
    expect(hit(route(100, 480))).toEqual({ stageId: 'B', slot: 3 }); // under the rows (the add field)
    expect(hit(route(100, 600))).toEqual({ stageId: 'C', slot: 0 });
  });

  it('the thin gap between two cards belongs to the nearer card, so a release there is never thrown away', () => {
    const { zones, route, hit } = world();
    expect(route(100, 205)).toEqual({ kind: 'here' }); // just under the step's own stage: its own list decides, as before
    expect(zones.get().over).toBeNull();
    expect(hit(route(100, 215))).toEqual({ stageId: 'B', slot: 3 }); // just above B: the end of B, like its header
    expect(hit(route(100, 527))).toEqual({ stageId: 'B', slot: 3 }); // between B and C, nearer B
  });

  it('well outside all the cards there is no target: a release cancels', () => {
    const { zones, route, hit } = world();
    expect(hit(route(100, 275))).not.toBeNull();
    expect(route(400, 275)).toEqual({ kind: 'nowhere' }); // beside the cards
    expect(zones.get().over).toBeNull();
    expect(route(100, 700)).toEqual({ kind: 'nowhere' }); // under the last card
  });

  it('only the part of a card the person can see counts: under the edge of the scrolled area it is nothing', () => {
    const zones = new StepZones();
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    scroller.getBoundingClientRect = () => box(0, 100, 300, 600);
    document.body.appendChild(scroller);
    const listA = el(() => box(0, 40, 300, 180));
    scroller.appendChild(listA);
    zones.setSection('A', () => el(() => box(0, 0, 300, 50)));
    zones.setSection('B', () => el(() => box(0, 60, 300, 400)));
    zones.setList('A', { list: () => listA, item: () => null, placeholder: () => null, count: () => 1 });
    zones.setList('B', { list: () => null, item: () => null, placeholder: () => null, count: () => 0 });
    zones.begin('A', { w: 300, h: ROW });
    expect(zones.away.route(100, 80, false)).toEqual({ kind: 'nowhere' }); // B's card is there, but above the top edge of the scrolled area
    expect(zones.away.route(100, 300, false)).toMatchObject({ kind: 'away', hit: { stageId: 'B', slot: 0 } });
    scroller.remove();
  });

  it('without a drag in progress it answers "here" and keeps no state', () => {
    const zones = new StepZones();
    expect(zones.away.route(1, 1, false)).toEqual({ kind: 'here' });
    expect(zones.get()).toEqual({ drag: null, over: null });
  });
});

describe('StepZones: state changes only when the target changes', () => {
  it('a pointer that stays on the same slot notifies nobody; a new slot, a new stage and leaving each notify once', () => {
    const { zones, route } = world();
    const seen = vi.fn();
    zones.subscribe(seen);
    route(150, 275);
    expect(seen).toHaveBeenCalledTimes(1);
    route(151, 276);
    route(160, 278);
    route(150, 275);
    expect(seen).toHaveBeenCalledTimes(1);
    route(150, 475); // end of B, a new slot
    expect(seen).toHaveBeenCalledTimes(2);
    route(100, 600); // stage C
    expect(seen).toHaveBeenCalledTimes(3);
    route(100, 100); // back in its own stage
    expect(seen).toHaveBeenCalledTimes(4);
    route(100, 120);
    expect(seen).toHaveBeenCalledTimes(4);
    expect(zones.get().over).toBeNull();
  });

  it('a pointer that rests (or trembles by a pixel) on a row never makes the slot flip, although the rows move to make room', () => {
    const { route, hit } = world();
    const slots: number[] = [];
    // on the boundary of the first row: the middle of the row is y = 290
    for (let n = 0; n < 12; n++) slots.push(hit(route(150, 290 + (n % 2)))!.slot);
    expect(new Set(slots.slice(3)).size).toBe(1);
    // and in the lower half of the second row
    const more: number[] = [];
    for (let n = 0; n < 12; n++) more.push(hit(route(150, 352 + (n % 3)))!.slot);
    expect(new Set(more.slice(3)).size).toBe(1);
  });

  it('begin sets the drag and no target, end clears both, and a drop is handed to the mover with the step and the target', () => {
    const { zones, route, hit } = world();
    expect(zones.get().drag).toEqual({ stageId: 'A', w: 300, h: ROW });
    expect(zones.get().over).toBeNull();
    const mover = vi.fn();
    zones.mover = mover;
    const target = hit(route(150, 275))!;
    zones.drop({ stageId: 'A', text: 'Scale' }, target);
    expect(mover).toHaveBeenCalledWith({ stageId: 'A', text: 'Scale' }, { stageId: 'B', slot: 0 });
    const seen = vi.fn();
    zones.subscribe(seen);
    zones.away.end?.();
    expect(zones.get()).toEqual({ drag: null, over: null });
    expect(seen).toHaveBeenCalledTimes(1);
    zones.away.end?.(); // already idle: nobody is told again
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('a stage that went away (its card is gone) is not a target any more', () => {
    const { zones, route } = world();
    zones.setSection('B', null);
    zones.setList('B', null);
    expect(route(150, 275)).toEqual({ kind: 'nowhere' });
  });
});
