import type { BeforeAfterLayout } from '@casecapture/shared';
import { decode, dims, makeCanvas, toBlob, type AnyCanvas } from '../process';
import { TEXT_FONT_FAMILY, ensureFonts, isRtlText, roundRectPath, type Ctx2D } from './draw';
import { EXPORT_MAX, THUMB_MAX, type Size } from './recipe';
import type { Rendered, RenderOptions } from './render';

/**
 * The before/after maker's maths and drawing. Two photos become one picture, side by side or stacked, each filling its half (like
 * "cover" in CSS: the half is always full, the picture is cropped a little when its shape differs). Per half there is a zoom and a
 * pan to line the two up. Both halves are the same size, and a picture is never scaled up unless the dentist zooms in.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export interface CompositeGeometry {
  /** Size of the finished picture. */
  w: number;
  h: number;
  /** The two halves (first = before, second = after) and the divider between them, in pixels of the finished picture. */
  cells: [Rect, Rect];
  divider: Rect | null;
  /** How much the natural size was scaled down to respect the size limit (1 = not at all). */
  scale: number;
}

/**
 * Sizes of the halves and of the whole. A half has the shape of the two pictures' average (so two 4:3 photos give 4:3 halves), as
 * big as both photos allow without enlarging either. The whole is then scaled down to the size limit.
 */
export function compositeGeometry(left: Size, right: Size, layout: Pick<BeforeAfterLayout, 'orientation' | 'divider'>, max: number = EXPORT_MAX): CompositeGeometry {
  const aspect = clamp(Math.sqrt((left.w / left.h) * (right.w / right.h)), 0.5, 2);
  // A half no larger than either photo (cover scale <= 1): its width and its height both fit in both pictures.
  const cw0 = Math.min(left.w, right.w, left.h * aspect, right.h * aspect);
  const ch0 = cw0 / aspect;
  const long0 = layout.orientation === 'side' ? Math.max(cw0 * 2, ch0) : Math.max(cw0, ch0 * 2);
  const d0 = layout.divider ? Math.max(2, Math.round(long0 * 0.004)) : 0;
  const w0 = layout.orientation === 'side' ? cw0 * 2 + d0 : cw0;
  const h0 = layout.orientation === 'side' ? ch0 : ch0 * 2 + d0;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const W = Math.max(2, Math.round(w0 * scale));
  const H = Math.max(2, Math.round(h0 * scale));
  const d = d0 ? Math.max(1, Math.round(d0 * scale)) : 0;
  if (layout.orientation === 'side') {
    const cw = Math.floor((W - d) / 2);
    const cells: [Rect, Rect] = [{ x: 0, y: 0, w: cw, h: H }, { x: W - cw, y: 0, w: cw, h: H }];
    return { w: W, h: H, cells, divider: d ? { x: cw, y: 0, w: W - 2 * cw, h: H } : null, scale };
  }
  const ch = Math.floor((H - d) / 2);
  const cells: [Rect, Rect] = [{ x: 0, y: 0, w: W, h: ch }, { x: 0, y: H - ch, w: W, h: ch }];
  return { w: W, h: H, cells, divider: d ? { x: 0, y: ch, w: W, h: H - 2 * ch } : null, scale };
}

/** Where a picture lands inside its half: it covers the half, zoomed, and moved by the pan (-1 = left/top edge, 1 = right/bottom edge). */
export function coverRect(img: Size, cell: Size, zoom: number, panX: number, panY: number): Rect {
  const s = Math.max(cell.w / img.w, cell.h / img.h) * clamp(zoom, 1, 4);
  const dw = img.w * s;
  const dh = img.h * s;
  const ox = Math.max(0, dw - cell.w);
  const oy = Math.max(0, dh - cell.h);
  return { x: (-ox / 2) * (1 + clamp(panX, -1, 1)), y: (-oy / 2) * (1 + clamp(panY, -1, 1)), w: dw, h: dh };
}

/** A drag of `dx`, `dy` pixels inside a half (the picture follows the finger) as a new zoom/pan. */
export function dragPan(side: BeforeAfterLayout['left'], img: Size, cell: Size, dx: number, dy: number): BeforeAfterLayout['left'] {
  const r = coverRect(img, cell, side.zoom, side.panX, side.panY);
  const ox = Math.max(0, r.w - cell.w);
  const oy = Math.max(0, r.h - cell.h);
  const left = clamp(r.x + dx, -ox, 0);
  const top = clamp(r.y + dy, -oy, 0);
  return {
    zoom: side.zoom,
    panX: ox > 0 ? clamp(-left / (ox / 2) - 1, -1, 1) : 0,
    panY: oy > 0 ? clamp(-top / (oy / 2) - 1, -1, 1) : 0,
  };
}

/** Zoom one half about a point of the half (0..1 inside it), so the spot under the finger stays put. */
export function zoomAbout(side: BeforeAfterLayout['left'], img: Size, cell: Size, zoom: number, fx: number, fy: number): BeforeAfterLayout['left'] {
  const z = clamp(zoom, 1, 4);
  const before = coverRect(img, cell, side.zoom, side.panX, side.panY);
  // The picture point under (fx, fy) of the half, as a share of the picture.
  const u = (fx * cell.w - before.x) / before.w;
  const v = (fy * cell.h - before.y) / before.h;
  const probe = coverRect(img, cell, z, 0, 0);
  const ox = Math.max(0, probe.w - cell.w);
  const oy = Math.max(0, probe.h - cell.h);
  const left = clamp(fx * cell.w - u * probe.w, -ox, 0);
  const top = clamp(fy * cell.h - v * probe.h, -oy, 0);
  return { zoom: z, panX: ox > 0 ? clamp(-left / (ox / 2) - 1, -1, 1) : 0, panY: oy > 0 ? clamp(-top / (oy / 2) - 1, -1, 1) : 0 };
}

function drawLabel(ctx: Ctx2D, text: string, cell: Rect, cellShort: number) {
  const label = text.trim();
  if (!label) return;
  const px = clamp(cellShort * 0.065, 12, 120);
  ctx.save();
  ctx.font = `600 ${px}px ${TEXT_FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.direction = isRtlText(label) ? 'rtl' : 'ltr';
  const tw = ctx.measureText(label).width;
  const padX = px * 0.55;
  const h = px * 1.5;
  const x = cell.x + px * 0.6;
  const y = cell.y + px * 0.6;
  ctx.fillStyle = 'rgba(8, 12, 18, 0.62)';
  roundRectPath(ctx, x, y, tw + padX * 2, h, h / 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, x + padX, y + h / 2 + px * 0.04);
  ctx.restore();
}

export interface CompositeImages {
  left: CanvasImageSource;
  leftSize: Size;
  right: CanvasImageSource;
  rightSize: Size;
}

/**
 * Paints the finished picture onto a canvas of `outW` x `outH` (the geometry is worked out at full size and scaled to fit, so the
 * preview and the saved picture agree). The images may be smaller copies; their real sizes are in `leftSize` / `rightSize`.
 */
export function paintComposite(ctx: Ctx2D, imgs: CompositeImages, layout: BeforeAfterLayout, outW: number, outH: number): void {
  const geo = compositeGeometry(imgs.leftSize, imgs.rightSize, layout, Number.POSITIVE_INFINITY);
  const k = outW / geo.w;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const sides = [layout.left, layout.right] as const;
  const images = [imgs.left, imgs.right] as const;
  const sizes = [imgs.leftSize, imgs.rightSize] as const;
  geo.cells.forEach((cell, i) => {
    const c = { x: cell.x * k, y: cell.y * k, w: cell.w * k, h: cell.h * k };
    const place = coverRect(sizes[i]!, { w: cell.w, h: cell.h }, sides[i]!.zoom, sides[i]!.panX, sides[i]!.panY);
    ctx.save();
    ctx.beginPath();
    ctx.rect(c.x, c.y, c.w, c.h);
    ctx.clip();
    ctx.drawImage(images[i]!, c.x + place.x * k, c.y + place.y * k, place.w * k, place.h * k);
    ctx.restore();
  });
  if (layout.showLabels) {
    const short = Math.min(geo.cells[0].w, geo.cells[0].h) * k;
    drawLabel(ctx, layout.beforeLabel, { x: geo.cells[0].x * k, y: geo.cells[0].y * k, w: geo.cells[0].w * k, h: geo.cells[0].h * k }, short);
    drawLabel(ctx, layout.afterLabel, { x: geo.cells[1].x * k, y: geo.cells[1].y * k, w: geo.cells[1].w * k, h: geo.cells[1].h * k }, short);
  }
}

function release(c: AnyCanvas | null) {
  if (!c) return;
  try {
    c.width = 0;
    c.height = 0;
  } catch {
    /* nothing to free */
  }
}

/**
 * Renders the before/after picture at full size from the two photos' pictures. Both are decoded (the geometry needs their sizes),
 * drawn onto ONE canvas, and freed as soon as they are drawn; the big canvas is freed after the thumbnail is made.
 */
export async function renderComposite(leftBlob: Blob, rightBlob: Blob, layout: BeforeAfterLayout, opts: RenderOptions = {}): Promise<Rendered> {
  const max = opts.max ?? EXPORT_MAX;
  const thumbMax = opts.thumbMax ?? THUMB_MAX;
  const lb = await decode(leftBlob);
  let rb: Awaited<ReturnType<typeof decode>> | null = null;
  let canvas: AnyCanvas | null = null;
  let small: AnyCanvas | null = null;
  try {
    rb = await decode(rightBlob);
    const leftSize = dims(lb);
    const rightSize = dims(rb);
    const geo = compositeGeometry(leftSize, rightSize, layout, max);
    const labels = layout.showLabels && (layout.beforeLabel.trim() !== '' || layout.afterLabel.trim() !== '');
    if (labels) await ensureFonts();
    canvas = makeCanvas(geo.w, geo.h, labels);
    paintComposite(canvas.getContext('2d') as CanvasRenderingContext2D, { left: lb as CanvasImageSource, leftSize, right: rb as CanvasImageSource, rightSize }, layout, geo.w, geo.h);
    if ('close' in lb) lb.close();
    if ('close' in rb) rb.close();
    const blob = await toBlob(canvas, 'image/jpeg', 0.86);
    const tk = Math.min(1, thumbMax / Math.max(geo.w, geo.h));
    const tw = Math.max(1, Math.round(geo.w * tk));
    const th = Math.max(1, Math.round(geo.h * tk));
    small = makeCanvas(tw, th);
    const sctx = small.getContext('2d') as CanvasRenderingContext2D;
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, tw, th);
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(canvas as CanvasImageSource, 0, 0, tw, th);
    release(canvas);
    canvas = null;
    const thumb = await toBlob(small, 'image/jpeg', 0.8);
    return { blob, thumb, w: geo.w, h: geo.h, mime: 'image/jpeg' };
  } finally {
    release(canvas);
    release(small);
    if ('close' in lb) lb.close();
    if (rb && 'close' in rb) rb.close();
  }
}
