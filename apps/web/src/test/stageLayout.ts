/**
 * Test-only boxes for the stage cards of the journey screens. jsdom has no layout, so a card (the element with `data-stage`) has no size, and the zones that route a dragged step
 * (`stepDrop.ts`) would see every drop as "over nothing". Rows (`li`) get their boxes from each test, as before.
 *
 * `boxes` gives the card of a stage its box; a card without one is as wide and tall as the page, so a test with one stage needs nothing. Returns the function that puts things back.
 */
export interface StageBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const PAGE: StageBox = { left: -10000, right: 10000, top: -10000, bottom: 10000 };

export function installStageLayout(boxes: Record<string, StageBox> = {}): () => void {
  const had = Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'getBoundingClientRect');
  const orig = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const id = this.getAttribute('data-stage');
    if (id === null) return orig.call(this);
    const b = boxes[id] ?? PAGE;
    return { ...b, width: b.right - b.left, height: b.bottom - b.top, x: b.left, y: b.top, toJSON: () => ({}) } as DOMRect;
  };
  return () => {
    if (had) HTMLElement.prototype.getBoundingClientRect = orig;
    else delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
  };
}
