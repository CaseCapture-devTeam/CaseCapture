/**
 * Test-only model of the photos page while a photo is dragged: jsdom has no layout, so the boxes the drag reads (sections, grids,
 * tiles, the dashed slot, the chip bar and its chips) are computed here from the DOM. Sections are stacked one under the other
 * (header, then a grid of equally sized tiles flowing left to right, mirrored in right-to-left), the dashed slot of a target grid
 * takes a cell like a tile does, and a tile that has left its grid (`absolute`) takes none, as in the real page. The bar is pinned
 * to the bottom of an 800px-high screen.
 */
export interface PhotoLayout {
  tileW: number;
  tileH: number;
  gap: number;
  cols: number;
  gridW: number;
  /** Top of the first section. */
  top?: number;
  header?: number;
  sectionGap?: number;
  /** Top of the chip bar; it runs to the bottom of the screen. */
  barTop?: number;
}

const box = (left: number, top: number, w: number, h: number) => ({ left, right: left + w, top, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

export function installPhotoLayout(o: PhotoLayout) {
  const orig = Element.prototype.getBoundingClientRect;
  const { tileW, tileH, gap, cols, gridW } = o;
  const header = o.header ?? 40;
  const sectionGap = o.sectionGap ?? 24;
  const barTop = o.barTop ?? 640;
  const barH = 768 - barTop;
  const rtl = (el: Element) => el.closest('[dir]')?.getAttribute('dir') === 'rtl' || document.documentElement.getAttribute('dir') === 'rtl';
  const isGrid = (el: Element) => !!el.parentElement?.hasAttribute('data-photo-section') && el.className.toString().includes('grid-cols');
  const inFlow = (grid: Element) => [...grid.children].filter((c) => !c.className.toString().includes('absolute'));

  /** Where each section and grid is right now. */
  const sections = () => {
    const out = new Map<Element, DOMRect>();
    let y = o.top ?? 100;
    for (const s of document.querySelectorAll('[data-photo-section]')) {
      const grid = [...s.children].find(isGrid);
      const rows = Math.max(1, Math.ceil((grid ? inFlow(grid).length : 0) / cols));
      const gh = rows * tileH + (rows - 1) * gap;
      out.set(s, box(0, y, gridW, header + gh));
      if (grid) out.set(grid, box(0, y + header, gridW, gh));
      y += header + gh + sectionGap;
    }
    return out;
  };

  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.hasAttribute('data-photo-section') || isGrid(this)) return sections().get(this) ?? orig.call(this);
    const parent = this.parentElement;
    if (parent && isGrid(parent)) {
      const grid = sections().get(parent)!;
      const flow = inFlow(parent);
      const n = flow.indexOf(this);
      if (n < 0) return box(grid.left, grid.top, 0, 0); // it has left the grid
      const col = n % cols;
      const left = rtl(this) ? gridW - col * (tileW + gap) - tileW : col * (tileW + gap);
      return box(left, grid.top + Math.floor(n / cols) * (tileH + gap), tileW, this.hasAttribute('data-drop-slot') ? ((this as HTMLElement).style.height ? Number.parseFloat((this as HTMLElement).style.height) : tileH) : tileH);
    }
    if (this.hasAttribute('data-drop-bar')) return box(0, barTop, gridW, barH);
    if (this.hasAttribute('data-drop-strip')) return box(8, barTop + 28, gridW - 16, barH - 36);
    if (this.hasAttribute('data-drop-chip')) {
      const chips = [...document.querySelectorAll('[data-drop-chip]')];
      const rows = chips.length <= 3 ? 1 : 2;
      const k = chips.indexOf(this);
      return box(8 + Math.floor(k / rows) * 52, barTop + 28 + (k % rows) * 52, 48, 44);
    }
    return orig.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = orig;
  };
}
