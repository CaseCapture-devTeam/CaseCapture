// (Only the dependency-free part of the shared recipe: this file is also loaded by the image worker.)
import { FULL_CROP } from '@casecapture/shared/photoEditCore';
import type { Annotation, CropRect, EditRecipe } from '@casecapture/shared';

const identityRecipe = (): EditRecipe => ({ v: 1, rotate90: 0, flipH: false, straighten: 0, crop: { ...FULL_CROP }, brightness: 0, contrast: 0, annotations: [] });

/**
 * The geometry and arithmetic of the photo editor, with no screen and no canvas in it (so it can be tested to the pixel).
 *
 * Words used here:
 *  - SOURCE: the untouched picture (`orig`), `src.w` x `src.h` pixels.
 *  - FRAME: the source after the quarter turns (and mirror). Its size is `frameSize`. The straighten angle then turns the picture
 *    inside that same frame (its corners may go empty).
 *  - CROP: the kept part, normalised (0..1) to the frame.
 *  - OUTPUT: the cropped picture. Annotations are normalised (0..1) to it.
 */

export { FULL_CROP, identityRecipe };
export type { Annotation, CropRect, EditRecipe };
import { EXPORT_MAX } from '../process';
export { EXPORT_MAX, THUMB_MAX } from '../process';

export interface Size {
  w: number;
  h: number;
}
export interface Pt {
  x: number;
  y: number;
}

export const STRAIGHTEN_LIMIT = 15;
/** The smallest crop, as a share of the frame side. */
export const MIN_CROP = 0.05;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const rad = (deg: number) => (deg * Math.PI) / 180;

/* ------------------------------ identity, equality ------------------------------ */

export const cloneRecipe = (r: EditRecipe): EditRecipe => structuredClone(r);

const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

/** Does this recipe leave the picture exactly as it was? (Then saving it simply puts the original back.) */
export function isIdentityRecipe(r: EditRecipe): boolean {
  return (
    r.rotate90 === 0 &&
    !r.flipH &&
    near(r.straighten, 0, 0.05) &&
    near(r.crop.x, 0, 1e-3) &&
    near(r.crop.y, 0, 1e-3) &&
    near(r.crop.w, 1, 1e-3) &&
    near(r.crop.h, 1, 1e-3) &&
    r.brightness === 0 &&
    r.contrast === 0 &&
    r.annotations.length === 0
  );
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** A text that is the same for two recipes that mean the same thing (numbers rounded, ids ignored). */
export function recipeKey(r: EditRecipe): string {
  return JSON.stringify(r, (k, v) => (k === 'id' ? undefined : typeof v === 'number' ? round6(v) : v));
}
export const recipesEqual = (a: EditRecipe, b: EditRecipe): boolean => recipeKey(a) === recipeKey(b);

/* ------------------------------ sizes ------------------------------ */

/** The frame after the quarter turns: width and height swap on an odd number of turns. */
export function frameSize(src: Size, rotate90: number): Size {
  return rotate90 % 2 === 1 ? { w: src.h, h: src.w } : { w: src.w, h: src.h };
}

/** Pixel size of the cropped part, before any scaling down. */
export function cropPixels(frame: Size, crop: CropRect): Size {
  return { w: crop.w * frame.w, h: crop.h * frame.h };
}

/**
 * The size the edited picture is rendered at: the crop in source pixels, scaled DOWN so the long side is at most `max`. A picture
 * is never scaled up.
 */
export function outputSize(src: Size, r: EditRecipe, max: number = EXPORT_MAX): Size & { scale: number } {
  const frame = frameSize(src, r.rotate90);
  const c = cropPixels(frame, r.crop);
  const scale = Math.min(1, max / Math.max(c.w, c.h, 1));
  return { w: Math.max(1, Math.round(c.w * scale)), h: Math.max(1, Math.round(c.h * scale)), scale };
}

/* ------------------------------ moving between the picture and the crop ------------------------------ */

function rot(x: number, y: number, a: number): Pt {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** A point of the cropped output (0..1) to the same spot on the source picture (pixels). */
export function outputToSource(src: Size, r: EditRecipe, nx: number, ny: number): Pt {
  const frame = frameSize(src, r.rotate90);
  const fx = (r.crop.x + nx * r.crop.w) * frame.w - frame.w / 2;
  const fy = (r.crop.y + ny * r.crop.h) * frame.h - frame.h / 2;
  let p = rot(fx, fy, -rad(r.straighten));
  if (r.flipH) p = { x: -p.x, y: p.y };
  p = rot(p.x, p.y, -r.rotate90 * (Math.PI / 2));
  return { x: p.x + src.w / 2, y: p.y + src.h / 2 };
}

/** A source pixel to its place in the cropped output (0..1; outside 0..1 when it was cropped away). */
export function sourceToOutput(src: Size, r: EditRecipe, sx: number, sy: number): Pt {
  const frame = frameSize(src, r.rotate90);
  let p = rot(sx - src.w / 2, sy - src.h / 2, r.rotate90 * (Math.PI / 2));
  if (r.flipH) p = { x: -p.x, y: p.y };
  p = rot(p.x, p.y, rad(r.straighten));
  return { x: ((p.x + frame.w / 2) / frame.w - r.crop.x) / r.crop.w, y: ((p.y + frame.h / 2) / frame.h - r.crop.y) / r.crop.h };
}

/* ------------------------------ straighten: how much of the picture is left ------------------------------ */

/** Is this point of the frame (pixels) covered by the straightened picture? (A little slack for rounding.) */
export function insideRotated(frame: Size, straightenDeg: number, px: number, py: number): boolean {
  const p = rot(px - frame.w / 2, py - frame.h / 2, -rad(straightenDeg));
  return Math.abs(p.x) <= frame.w / 2 + 1e-6 && Math.abs(p.y) <= frame.h / 2 + 1e-6;
}

/** Does the crop lie entirely on the picture (no empty corners)? The four corners decide: the picture is convex. */
export function cropFits(crop: CropRect, frame: Size, straightenDeg: number): boolean {
  if (crop.x < -1e-9 || crop.y < -1e-9 || crop.x + crop.w > 1 + 1e-9 || crop.y + crop.h > 1 + 1e-9) return false;
  const xs = [crop.x * frame.w, (crop.x + crop.w) * frame.w];
  const ys = [crop.y * frame.h, (crop.y + crop.h) * frame.h];
  return xs.every((x) => ys.every((y) => insideRotated(frame, straightenDeg, x, y)));
}

/**
 * The largest rectangle of a given shape that fits inside the straightened picture, centred. `ratio` is width / height in pixels
 * (default: the shape of the frame itself). Returned normalised to the frame.
 */
export function largestInscribed(frame: Size, straightenDeg: number, ratio: number = frame.w / frame.h): CropRect {
  const a = Math.abs(rad(straightenDeg));
  const c = Math.cos(a);
  const s = Math.sin(a);
  // Half-sizes (A*k, B*k) with A:B = ratio:1. The corner (A k, B k) turned by the angle must stay inside half the frame.
  const A = ratio / Math.hypot(ratio, 1);
  const B = 1 / Math.hypot(ratio, 1);
  const k = Math.min(frame.w / 2 / (A * c + B * s), frame.h / 2 / (A * s + B * c));
  const w = Math.min(frame.w, 2 * A * k);
  const h = Math.min(frame.h, 2 * B * k);
  return { x: (frame.w - w) / 2 / frame.w, y: (frame.h - h) / 2 / frame.h, w: w / frame.w, h: h / frame.h };
}

/**
 * Moves from a crop that is valid (`from`) towards the wanted one (`to`) and stops at the last valid shape. Validity is convex, so
 * a simple search along the way is exact enough (a hundredth of a pixel).
 */
export function constrainCrop(from: CropRect, to: CropRect, frame: Size, straightenDeg: number): CropRect {
  const inBounds = clampToFrame(to);
  if (cropFits(inBounds, frame, straightenDeg)) return inBounds;
  if (!cropFits(from, frame, straightenDeg)) return fitCropToRotation(inBounds, frame, straightenDeg);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (cropFits(lerpCrop(from, inBounds, mid), frame, straightenDeg)) lo = mid;
    else hi = mid;
  }
  return lerpCrop(from, inBounds, lo);
}

const lerpCrop = (a: CropRect, b: CropRect, t: number): CropRect => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

/** Keep a crop inside the frame (size first, then position). */
export function clampToFrame(c: CropRect): CropRect {
  const w = clamp(c.w, MIN_CROP, 1);
  const h = clamp(c.h, MIN_CROP, 1);
  return { x: clamp(c.x, 0, 1 - w), y: clamp(c.y, 0, 1 - h), w, h };
}

/**
 * After the straighten angle changed, a crop that now reaches an empty corner is shrunk towards the middle of the picture
 * (keeping its shape) until it fits.
 */
export function fitCropToRotation(crop: CropRect, frame: Size, straightenDeg: number): CropRect {
  const base = clampToFrame(crop);
  if (cropFits(base, frame, straightenDeg)) return base;
  const cx = base.x + base.w / 2;
  const cy = base.y + base.h / 2;
  const at = (t: number): CropRect => {
    const w = base.w * t;
    const h = base.h * t;
    // Slide the centre towards the middle of the frame as it shrinks.
    const mx = cx + (0.5 - cx) * (1 - t);
    const my = cy + (0.5 - cy) * (1 - t);
    return { x: mx - w / 2, y: my - h / 2, w, h };
  };
  let lo = 0.01;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (cropFits(at(mid), frame, straightenDeg)) lo = mid;
    else hi = mid;
  }
  return clampToFrame(at(lo));
}

/* ------------------------------ crop shapes and dragging ------------------------------ */

export type AspectPreset = 'free' | 'original' | '1:1' | '4:3' | '3:2' | '16:9';
export const ASPECT_PRESETS: AspectPreset[] = ['free', 'original', '1:1', '4:3', '3:2', '16:9'];

/**
 * Width / height of a preset (null = free). A preset follows the current orientation (`portrait`), so 4:3 means 3:4 on a tall crop.
 * `original` is the shape of the source picture after the quarter turns.
 */
export function aspectRatio(preset: AspectPreset, frame: Size, portrait = false): number | null {
  if (preset === 'free') return null;
  if (preset === 'original') return frame.w / frame.h;
  const [a, b] = preset.split(':').map(Number) as [number, number];
  const wide = Math.max(a, b) / Math.min(a, b);
  return portrait ? 1 / wide : wide;
}

/** The crop that has the wanted shape, as big as possible around the middle of the picture. */
export function cropForRatio(frame: Size, straightenDeg: number, ratio: number | null): CropRect {
  return largestInscribed(frame, straightenDeg, ratio ?? frame.w / frame.h);
}

/** The same crop re-shaped to `ratio`, keeping its middle and as much of its area as the picture allows. */
export function reshapeCrop(crop: CropRect, frame: Size, straightenDeg: number, ratio: number): CropRect {
  const cx = (crop.x + crop.w / 2) * frame.w;
  const cy = (crop.y + crop.h / 2) * frame.h;
  const area = crop.w * frame.w * crop.h * frame.h;
  let w = Math.min(Math.sqrt(area * ratio), frame.w);
  let h = w / ratio;
  if (h > frame.h) {
    h = frame.h;
    w = h * ratio;
  }
  const want: CropRect = { x: clamp(cx - w / 2, 0, frame.w - w) / frame.w, y: clamp(cy - h / 2, 0, frame.h - h) / frame.h, w: w / frame.w, h: h / frame.h };
  if (cropFits(want, frame, straightenDeg)) return want;
  // Too big for the straightened picture: take the biggest one of that shape that fits around the middle of the picture.
  const full = largestInscribed(frame, straightenDeg, ratio);
  const t = Math.min(1, want.w / full.w);
  const sw = full.w * Math.min(1, t);
  const sh = full.h * Math.min(1, t);
  const out = { x: full.x + (full.w - sw) / 2, y: full.y + (full.h - sh) / 2, w: sw, h: sh };
  return cropFits(out, frame, straightenDeg) ? out : full;
}

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const CROP_HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Move the whole crop by a normalised amount (stays inside the picture). */
export function moveCrop(crop: CropRect, dx: number, dy: number, frame: Size, straightenDeg: number): CropRect {
  return constrainCrop(crop, { ...crop, x: crop.x + dx, y: crop.y + dy }, frame, straightenDeg);
}

/**
 * Drag one handle by a normalised amount. `ratio` (width / height in pixels) locks the shape; the opposite corner or edge stays
 * where it is. The result always lies on the picture.
 */
export function resizeCrop(crop: CropRect, handle: CropHandle, dx: number, dy: number, ratio: number | null, frame: Size, straightenDeg: number): CropRect {
  const W = frame.w;
  const H = frame.h;
  let l = crop.x * W;
  let t = crop.y * H;
  let r = (crop.x + crop.w) * W;
  let b = (crop.y + crop.h) * H;
  const dxp = dx * W;
  const dyp = dy * H;
  const minW = MIN_CROP * W;
  const minH = MIN_CROP * H;
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');

  if (ratio === null) {
    if (west) l = clamp(l + dxp, 0, r - minW);
    if (east) r = clamp(r + dxp, l + minW, W);
    if (north) t = clamp(t + dyp, 0, b - minH);
    if (south) b = clamp(b + dyp, t + minH, H);
  } else {
    const corner = (west || east) && (north || south);
    if (corner) {
      // The opposite corner is the anchor; the width decides, the height follows the shape.
      const anchorX = west ? r : l;
      const anchorY = north ? b : t;
      const w0 = r - l;
      // The width can be asked for along x or along y (the shape is locked): follow whichever the finger (or key) moved most.
      const byX = w0 + (west ? -dxp : dxp);
      const byY = (b - t + (north ? -dyp : dyp)) * ratio;
      let w = Math.abs(byX - w0) >= Math.abs(byY - w0) ? byX : byY;
      const maxW = Math.min(west ? anchorX : W - anchorX, (north ? anchorY : H - anchorY) * ratio);
      w = clamp(w, Math.max(minW, minH * ratio), Math.max(minW, maxW));
      const h = w / ratio;
      l = west ? anchorX - w : anchorX;
      r = l + w;
      t = north ? anchorY - h : anchorY;
      b = t + h;
    } else if (west || east) {
      const anchor = west ? r : l;
      const cy = (t + b) / 2;
      const maxW = Math.min(west ? anchor : W - anchor, H * ratio);
      const w = clamp(west ? r - l - dxp : r - l + dxp, Math.max(minW, minH * ratio), Math.max(minW, maxW));
      const h = w / ratio;
      l = west ? anchor - w : anchor;
      r = l + w;
      t = clamp(cy - h / 2, 0, H - h);
      b = t + h;
    } else {
      const anchor = north ? b : t;
      const cx = (l + r) / 2;
      const maxH = Math.min(north ? anchor : H - anchor, W / ratio);
      const h = clamp(north ? b - t - dyp : b - t + dyp, Math.max(minH, minW / ratio), Math.max(minH, maxH));
      const w = h * ratio;
      t = north ? anchor - h : anchor;
      b = t + h;
      l = clamp(cx - w / 2, 0, W - w);
      r = l + w;
    }
  }
  const want: CropRect = { x: l / W, y: t / H, w: (r - l) / W, h: (b - t) / H };
  return constrainCrop(crop, want, frame, straightenDeg);
}

/* ------------------------------ brightness and contrast ------------------------------ */

/**
 * The 256-step lookup table for brightness and contrast (-100..100 each): contrast tilts the line around mid grey, brightness lifts it.
 * Done by hand (not with the canvas `filter`, which Safari on iPhone does not support) so the result is the same everywhere.
 */
export function adjustLut(brightness: number, contrast: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256);
  const C = clamp(contrast, -100, 100) * 1.28;
  const f = (259 * (C + 255)) / (255 * (259 - C));
  const offset = clamp(brightness, -100, 100) * 0.8;
  for (let i = 0; i < 256; i++) lut[i] = Math.round(f * (i - 128) + 128 + offset);
  return lut;
}

export const isIdentityAdjust = (r: Pick<EditRecipe, 'brightness' | 'contrast'>): boolean => r.brightness === 0 && r.contrast === 0;

/* ------------------------------ annotations: ids, bounds, hits, moving ------------------------------ */

let idSeq = 0;
export const newAnnotationId = (): string => `m${Date.now().toString(36)}${(idSeq++).toString(36)}`;

/** Rough size of a text mark in pixels of an output whose long side is `long` (the canvas measures exactly when drawing). */
export function textBox(a: Extract<Annotation, { type: 'text' }>, out: Size): { x: number; y: number; w: number; h: number } {
  const long = Math.max(out.w, out.h);
  const px = a.size * long;
  const lines = a.text.split('\n');
  const widest = Math.max(...lines.map((l) => l.length), 1);
  const pad = px * 0.3;
  return { x: a.x * out.w - pad, y: a.y * out.h - pad, w: widest * px * 0.58 + pad * 2, h: lines.length * px * 1.2 + pad * 2 };
}

/** The box around a mark, in output pixels. */
export function annotationBounds(a: Annotation, out: Size): { x: number; y: number; w: number; h: number } {
  const long = Math.max(out.w, out.h);
  const pad = a.type === 'text' ? 0 : a.width * long;
  let x0: number;
  let y0: number;
  let x1: number;
  let y1: number;
  switch (a.type) {
    case 'arrow':
      x0 = Math.min(a.from.x, a.to.x) * out.w;
      x1 = Math.max(a.from.x, a.to.x) * out.w;
      y0 = Math.min(a.from.y, a.to.y) * out.h;
      y1 = Math.max(a.from.y, a.to.y) * out.h;
      break;
    case 'ellipse':
      x0 = (a.cx - a.rx) * out.w;
      x1 = (a.cx + a.rx) * out.w;
      y0 = (a.cy - a.ry) * out.h;
      y1 = (a.cy + a.ry) * out.h;
      break;
    case 'pen':
      x0 = Math.min(...a.points.map((p) => p[0])) * out.w;
      x1 = Math.max(...a.points.map((p) => p[0])) * out.w;
      y0 = Math.min(...a.points.map((p) => p[1])) * out.h;
      y1 = Math.max(...a.points.map((p) => p[1])) * out.h;
      break;
    case 'text': {
      const b = textBox(a, out);
      return b;
    }
  }
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Is the point (output pixels) on this mark, give or take `tolerance` pixels? */
export function hitAnnotation(a: Annotation, out: Size, px: number, py: number, tolerance: number): boolean {
  const long = Math.max(out.w, out.h);
  switch (a.type) {
    case 'arrow':
      return distToSegment(px, py, a.from.x * out.w, a.from.y * out.h, a.to.x * out.w, a.to.y * out.h) <= tolerance + (a.width * long) / 2;
    case 'ellipse': {
      // On the outline, or inside (a filled hit area is easier to grab with a finger).
      const rx = a.rx * out.w + tolerance;
      const ry = a.ry * out.h + tolerance;
      const nx = (px - a.cx * out.w) / rx;
      const ny = (py - a.cy * out.h) / ry;
      return nx * nx + ny * ny <= 1;
    }
    case 'pen': {
      const pts = a.points;
      const tol = tolerance + (a.width * long) / 2;
      if (pts.length === 1) return Math.hypot(px - pts[0]![0] * out.w, py - pts[0]![1] * out.h) <= tol;
      for (let i = 1; i < pts.length; i++) {
        if (distToSegment(px, py, pts[i - 1]![0] * out.w, pts[i - 1]![1] * out.h, pts[i]![0] * out.w, pts[i]![1] * out.h) <= tol) return true;
      }
      return false;
    }
    case 'text': {
      const b = textBox(a, out);
      return px >= b.x - tolerance && px <= b.x + b.w + tolerance && py >= b.y - tolerance && py <= b.y + b.h + tolerance;
    }
  }
}

/** The topmost mark under a point, or null. */
export function annotationAt(list: readonly Annotation[], out: Size, px: number, py: number, tolerance: number): Annotation | null {
  for (let i = list.length - 1; i >= 0; i--) if (hitAnnotation(list[i]!, out, px, py, tolerance)) return list[i]!;
  return null;
}

/** The same mark moved by a normalised amount. */
export function translateAnnotation<T extends Annotation>(a: T, dx: number, dy: number): T {
  switch (a.type) {
    case 'arrow':
      return { ...a, from: { x: a.from.x + dx, y: a.from.y + dy }, to: { x: a.to.x + dx, y: a.to.y + dy } };
    case 'ellipse':
      return { ...a, cx: a.cx + dx, cy: a.cy + dy };
    case 'pen':
      return { ...a, points: a.points.map(([x, y]) => [x + dx, y + dy] as [number, number]) };
    case 'text':
      return { ...a, x: a.x + dx, y: a.y + dy };
  }
}

/* ------------------------------ keeping marks on the picture when the geometry changes ------------------------------ */

/**
 * Re-expresses marks made against one recipe's output frame for another recipe, so they stay on the same part of the picture when
 * the crop, the quarter turns, the mirror or the straighten angle change. Sizes follow the pixels of the picture.
 */
export function reprojectAnnotations(list: readonly Annotation[], src: Size, from: EditRecipe, to: EditRecipe): Annotation[] {
  if (list.length === 0) return [];
  const fo = cropPixels(frameSize(src, from.rotate90), from.crop);
  const tt = cropPixels(frameSize(src, to.rotate90), to.crop);
  const swap = from.rotate90 % 2 !== to.rotate90 % 2;
  const move = (x: number, y: number): Pt => {
    const s = outputToSource(src, from, x, y);
    return sourceToOutput(src, to, s.x, s.y);
  };
  const longFrom = Math.max(fo.w, fo.h);
  const longTo = Math.max(tt.w, tt.h);
  const k = longFrom / longTo;
  return list.map((a): Annotation => {
    switch (a.type) {
      case 'arrow': {
        const f = move(a.from.x, a.from.y);
        const t = move(a.to.x, a.to.y);
        return { ...a, from: f, to: t, width: a.width * k };
      }
      case 'ellipse': {
        const c = move(a.cx, a.cy);
        const rxPx = a.rx * fo.w;
        const ryPx = a.ry * fo.h;
        const [nrx, nry] = swap ? [ryPx, rxPx] : [rxPx, ryPx];
        return { ...a, cx: c.x, cy: c.y, rx: nrx / tt.w, ry: nry / tt.h, width: a.width * k };
      }
      case 'pen':
        return { ...a, points: a.points.map(([x, y]) => {
          const p = move(x, y);
          return [p.x, p.y] as [number, number];
        }), width: a.width * k };
      case 'text': {
        const p = move(a.x, a.y);
        return { ...a, x: p.x, y: p.y, size: a.size * k };
      }
    }
  });
}

/**
 * Change the geometry part of a recipe and keep the marks where they were on the picture. `change` receives a copy to edit; the
 * crop is re-fitted when a new straighten angle left an empty corner.
 */
export function withGeometry(r: EditRecipe, src: Size, change: (draft: EditRecipe) => void): EditRecipe {
  const next = cloneRecipe(r);
  change(next);
  const frame = frameSize(src, next.rotate90);
  next.crop = fitCropToRotation(next.crop, frame, next.straighten);
  next.annotations = reprojectAnnotations(r.annotations, src, r, next);
  return next;
}

/**
 * Quarter turn of what the dentist SEES (clockwise `+1`, anticlockwise `-1`): the picture, the crop and the marks turn together.
 * With the mirror on, a clockwise turn on screen is one step the other way in the recipe (the mirror reverses the turns).
 */
export function rotateQuarter(r: EditRecipe, src: Size, dir: 1 | -1): EditRecipe {
  return withGeometry(r, src, (d) => {
    const step = r.flipH ? -dir : dir;
    d.rotate90 = ((((r.rotate90 + step) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
    // A clockwise turn sends (x, y) of the old frame to (1 - y, x) of the new one.
    const c = r.crop;
    d.crop = dir === 1 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w };
  });
}

/** Mirror what the dentist sees, left to right (the crop and the marks follow; the straighten angle changes sign, as it must). */
export function flipHorizontal(r: EditRecipe, src: Size): EditRecipe {
  return withGeometry(r, src, (d) => {
    d.flipH = !r.flipH;
    d.straighten = -r.straighten;
    d.crop = { ...r.crop, x: 1 - r.crop.x - r.crop.w };
  });
}

/** Set the straighten angle (clamped), keeping the crop on the picture and the marks on their spots. */
export function setStraighten(r: EditRecipe, src: Size, deg: number): EditRecipe {
  return withGeometry(r, src, (d) => {
    d.straighten = clamp(Math.round(deg * 10) / 10, -STRAIGHTEN_LIMIT, STRAIGHTEN_LIMIT);
  });
}
