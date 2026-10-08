/** Finding the real elements the tour points at (`data-tour="..."` on the page), and the pure geometry for the little card beside them. */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Is the element on screen at all (not display:none, not zero-sized)? */
export function isShown(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * The element to point at for an anchor name. Several elements can carry the same name (one "Add photo" per stage card): the one inside the
 * viewer's own stage wins, otherwise the first one that is visible. Null when the page has none (a hidden tab, a role without that control).
 */
export function findAnchor(name: string, root: ParentNode = document): HTMLElement | null {
  const all = Array.from(root.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)).filter(isShown);
  if (all.length === 0) return null;
  if (name !== 'my-stage') {
    const mine = Array.from(root.querySelectorAll<HTMLElement>('[data-tour="my-stage"]')).find(isShown);
    const inside = mine ? all.find((el) => el !== mine && mine.contains(el)) : undefined;
    if (inside) return inside;
  }
  return all[0] ?? null;
}

export const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

export const sameBox = (a: Box | null, b: Box | null): boolean =>
  a === b || (!!a && !!b && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5);

/** Below this width (px) the card is docked at the bottom of the screen (the same break as Tailwind's `sm`). */
export const PHONE_MAX = 640;
export const CARD_WIDTH = 352;
export const EDGE = 12;
export const GAP = 14;

export type Placement = 'below' | 'above' | 'end' | 'start' | 'over';

/**
 * Where the card goes on a screen wide enough to float it: below the target, else above, else beside it (the side the text ends on first), and when
 * nothing fits whole, the place with the most room, kept inside the screen. Positions are physical pixels from the screen's top-left corner.
 */
export function placeCard(target: Box, card: { width: number; height: number }, view: { width: number; height: number }, rtl: boolean): { left: number; top: number; placement: Placement } {
  const clampX = (x: number) => Math.min(Math.max(x, EDGE), Math.max(EDGE, view.width - card.width - EDGE));
  const clampY = (y: number) => Math.min(Math.max(y, EDGE), Math.max(EDGE, view.height - card.height - EDGE));
  const centreX = clampX(target.left + target.width / 2 - card.width / 2);
  const roomBelow = view.height - (target.top + target.height) - GAP - EDGE;
  const roomAbove = target.top - GAP - EDGE;
  const roomEnd = rtl ? target.left - GAP - EDGE : view.width - (target.left + target.width) - GAP - EDGE;
  const roomStart = rtl ? view.width - (target.left + target.width) - GAP - EDGE : target.left - GAP - EDGE;
  const sideTop = clampY(target.top + target.height / 2 - card.height / 2);
  const at = (p: 'below' | 'above' | 'end' | 'start') => {
    if (p === 'below') return { left: centreX, top: target.top + target.height + GAP, placement: p as Placement };
    if (p === 'above') return { left: centreX, top: target.top - GAP - card.height, placement: p as Placement };
    const toRight = (p === 'end') !== rtl;
    return { left: toRight ? target.left + target.width + GAP : target.left - GAP - card.width, top: sideTop, placement: p as Placement };
  };
  if (roomBelow >= card.height) return at('below');
  if (roomAbove >= card.height) return at('above');
  if (roomEnd >= card.width) return at('end');
  if (roomStart >= card.width) return at('start');
  // Nothing fits whole (a very tall target): sit over the part of the screen with the most room, inside the edges.
  const top = roomBelow >= roomAbove ? target.top + target.height + GAP : target.top - GAP - card.height;
  return { left: centreX, top: clampY(top), placement: 'over' };
}
