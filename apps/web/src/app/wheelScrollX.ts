/**
 * A row that scrolls sideways with its scroll bar hidden (the photo strip, the step tabs, chip rows: the `no-scrollbar` class) can only be moved by a finger or a trackpad;
 * a mouse wheel turns up and down, so on a PC the pictures past the edge cannot be reached. One listener for the whole page fixes every such row: over a row that has more to show
 * sideways and nothing to show up or down, the wheel moves it sideways. At the row's end the wheel goes back to scrolling the page, so nothing ever traps it.
 */
export function wheelTarget(start: EventTarget | null): HTMLElement | null {
  let el = start instanceof Element ? start : null;
  while (el && el !== document.body) {
    if (el instanceof HTMLElement && el.classList.contains('no-scrollbar') && el.scrollWidth > el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return el;
    el = el.parentElement;
  }
  return null;
}

/** How far to move a row for one wheel turn, or 0 when the wheel should go on to the page (a sideways turn, or the row is already at that end). */
export function wheelStep(el: { scrollLeft: number; scrollWidth: number; clientWidth: number }, e: { deltaX: number; deltaY: number; deltaMode: number }): number {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return 0;
  const d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
  const max = el.scrollWidth - el.clientWidth;
  // Right-to-left rows count their position from the right (zero at the start, negative after): the same test works with the sign taken into account.
  const pos = Math.abs(el.scrollLeft);
  if ((d > 0 && pos >= max - 1) || (d < 0 && pos <= 0)) return 0;
  return d;
}

export function startWheelScrollX(): () => void {
  const onWheel = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey) return;
    const el = wheelTarget(e.target);
    if (!el) return;
    const d = wheelStep(el, e);
    if (!d) return;
    // In right-to-left the start is on the right: a turn down moves toward the end, which is to the left.
    const rtl = getComputedStyle(el).direction === 'rtl';
    el.scrollBy({ left: rtl ? -d : d });
    e.preventDefault();
  };
  document.addEventListener('wheel', onWheel, { passive: false });
  return () => document.removeEventListener('wheel', onWheel);
}
