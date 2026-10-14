import { clamp01 } from './ease';

/**
 * HOW A PHOTO SITS IN THE FILM. A picture is never cut: it is fitted whole inside its frame (the "contain" fit the slides use, `fitImage` in export/pptx/deck.ts), and
 * the rest of the frame is a soft, blurred, colour-matched copy of the same picture (drawn by `draw.ts`). The frame itself is sized from the picture's own width and
 * height, so a tall photo, a wide X-ray and a square one each get a frame that hugs them. A slow camera move is a zoom of the whole picture around its centre of at most
 * `MAX_ZOOM`, and the picture is fitted so that at the top of that zoom it just fills the frame's inner area: it can never reach an edge, so nothing is ever cut.
 * Pure geometry, no browser.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}

/** The most a picture is magnified by the slow camera move. */
export const MAX_ZOOM = 1.06;
/** A frame is never narrower or wider than this (width over height): a very wide panorama still gets a frame with some height, with the soft fill above and below it. */
export const MIN_FRAME_ASPECT = 0.62;
export const MAX_FRAME_ASPECT = 1.85;
/** What a picture without known size is taken to be (a camera photo, 4:3). */
export const DEFAULT_ASPECT = 4 / 3;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** The width over height of a picture, or the default when its size is not known. */
export const aspectOf = (w: number, h: number): number => (w > 0 && h > 0 && Number.isFinite(w / h) ? w / h : DEFAULT_ASPECT);

/** The biggest size with the shape `aw : ah` that fits inside `bw x bh`. Never stretches. */
export function containFit(aw: number, ah: number, bw: number, bh: number): Size {
  if (!(aw > 0) || !(ah > 0)) return { w: Math.max(0, bw), h: Math.max(0, bh) };
  const k = Math.min(bw / aw, bh / ah);
  return { w: aw * k, h: ah * k };
}

/** `containFit`, centred in a box. */
export function containRect(aspect: number, box: Rect): Rect {
  const s = containFit(aspect, 1, box.w, box.h);
  return { x: box.x + (box.w - s.w) / 2, y: box.y + (box.h - s.h) / 2, w: s.w, h: s.h };
}

/** The frame for a picture of this shape inside at most `maxW x maxH`: the shape of the picture, kept between the narrowest and the widest frame the film uses. */
export function frameFor(aspect: number, maxW: number, maxH: number, minA = MIN_FRAME_ASPECT, maxA = MAX_FRAME_ASPECT): Size {
  return containFit(clamp(aspect, minA, maxA), 1, maxW, maxH);
}

/** The room kept between the frame's edge and its picture, so the rounded corners of the frame can never touch the picture. */
export const framePad = (radius: number): number => Math.max(8, Math.round(radius * 0.34));

export interface Placement {
  /** The whole frame (its corners are rounded by the caller). */
  frame: Rect;
  /** The area the picture may use, at the very top of the zoom. */
  inner: Rect;
  /** Where the whole picture is drawn now. Always inside `inner`. */
  dest: Rect;
  /** 1 .. MAX_ZOOM */
  zoom: number;
}

/**
 * Where a picture of this shape is drawn in a frame, at `ken` (0..1) of its slow camera move. The source is ALWAYS the whole picture; only the destination moves.
 */
export function photoPlacement(aspect: number, frame: Rect, radius: number, ken: number): Placement {
  const pad = framePad(radius);
  const inner: Rect = { x: frame.x + pad, y: frame.y + pad, w: Math.max(1, frame.w - 2 * pad), h: Math.max(1, frame.h - 2 * pad) };
  const base = containFit(aspect, 1, inner.w / MAX_ZOOM, inner.h / MAX_ZOOM);
  const zoom = 1 + (MAX_ZOOM - 1) * clamp01(ken);
  const w = base.w * zoom;
  const h = base.h * zoom;
  return { frame, inner, dest: { x: inner.x + (inner.w - w) / 2, y: inner.y + (inner.h - h) / 2, w, h }, zoom };
}

export interface ArrangeOptions {
  /** The room kept between two frames. */
  gap: number;
  minAspect?: number;
  maxAspect?: number;
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

interface Candidate {
  rects: Rect[];
  area: number;
}

/**
 * Frames for several pictures inside a region: each frame has its picture's shape; the pictures are put in one row, in one column, or (three or four of them) in two rows,
 * whichever uses the region best. The frames are centred in the region and come back in the order of `aspects` (left to right, top to bottom). One picture gets the biggest
 * frame of its shape that fits.
 */
export function arrange(region: Rect, aspects: readonly number[], o: ArrangeOptions): Rect[] {
  const n = aspects.length;
  if (n === 0) return [];
  const lo = o.minAspect ?? MIN_FRAME_ASPECT;
  const hi = o.maxAspect ?? MAX_FRAME_ASPECT;
  const a = aspects.map((x) => clamp(x, lo, hi));
  const centred = (rows: Rect[][]): Candidate => {
    const all = rows.flat();
    const minX = Math.min(...all.map((r) => r.x));
    const maxX = Math.max(...all.map((r) => r.x + r.w));
    const minY = Math.min(...all.map((r) => r.y));
    const maxY = Math.max(...all.map((r) => r.y + r.h));
    const dx = region.x + (region.w - (maxX - minX)) / 2 - minX;
    const dy = region.y + (region.h - (maxY - minY)) / 2 - minY;
    const rects = all.map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
    return { rects, area: sum(rects.map((r) => r.w * r.h)) };
  };

  if (n === 1) {
    const s = containFit(a[0]!, 1, region.w, region.h);
    return centred([[{ x: 0, y: 0, ...s }]]).rects;
  }

  const gaps = o.gap * (n - 1);
  // one row
  const rowH = Math.min(region.h, (region.w - gaps) / sum(a));
  const row = centred([a.map((x, i) => ({ x: sum(a.slice(0, i)) * rowH + i * o.gap, y: 0, w: x * rowH, h: rowH }))]);
  // one column
  const colW = Math.min(region.w, (region.h - gaps) / sum(a.map((x) => 1 / x)));
  const col = centred(a.map((x, i) => [{ x: 0, y: sum(a.slice(0, i).map((y) => colW / y)) + i * o.gap, w: colW, h: colW / x }]));
  const cands = [row, col];
  if (n >= 3) {
    // two rows, as even as possible
    const first = Math.ceil(n / 2);
    const groups = [a.slice(0, first), a.slice(first)];
    const widthAt = (g: readonly number[], h: number) => sum(g) * h + o.gap * (g.length - 1);
    // both rows share one height: the widest row decides
    let h = Math.min(...groups.map((g) => (region.w - o.gap * (g.length - 1)) / sum(g)));
    h = Math.min(h, (region.h - o.gap) / 2);
    const rows: Rect[][] = groups.map((g, ri) => {
      const rowW = widthAt(g, h);
      let x = (Math.max(...groups.map((gg) => widthAt(gg, h))) - rowW) / 2;
      return g.map((v) => {
        const r = { x, y: ri * (h + o.gap), w: v * h, h };
        x += v * h + o.gap;
        return r;
      });
    });
    cands.push(centred(rows));
  }
  return cands.reduce((best, c) => (c.area > best.area + 1e-6 ? c : best)).rects;
}
