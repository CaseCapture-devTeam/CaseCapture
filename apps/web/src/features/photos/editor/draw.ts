import type { Annotation, EditRecipe } from '@casecapture/shared';
import { adjustLut, frameSize, isIdentityAdjust, type Size } from './recipe';

/**
 * The drawing half of the photo editor: the SAME code paints the live preview (a display-sized canvas) and the saved picture (full
 * size), so what the dentist sees is what is saved. Marks are drawn from normalised numbers and scaled to whatever size is asked.
 */

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const TEXT_FONT_FAMILY = '"Inter Variable", "IBM Plex Sans Arabic", system-ui, "Segoe UI", sans-serif';
const RTL = new RegExp('[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]');

export const isRtlText = (text: string): boolean => RTL.test(text);

/** Makes sure the web fonts used by text marks are loaded (so the saved picture does not fall back to another font). */
export async function ensureFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    await Promise.all([document.fonts.load(`600 32px "Inter Variable"`), document.fonts.load(`600 32px "IBM Plex Sans Arabic"`, 'ابت')]);
  } catch {
    /* the system font is used instead */
  }
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Black or white, whichever reads better on this colour (for the thin edge around text without a background). */
export function contrastOf(hex: string): '#000000' | '#ffffff' {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff';
}

/** A rounded rectangle path (older browsers have no `roundRect`: they get square corners). */
export function roundRectPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  const withRound = ctx as unknown as { roundRect?: (x: number, y: number, w: number, h: number, r: number) => void };
  if (typeof withRound.roundRect === 'function') withRound.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function drawArrow(ctx: Ctx2D, a: Extract<Annotation, { type: 'arrow' }>, w: number, h: number, long: number) {
  const x1 = a.from.x * w;
  const y1 = a.from.y * h;
  const x2 = a.to.x * w;
  const y2 = a.to.y * h;
  const lw = Math.max(1, a.width * long);
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 1) return;
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.min(Math.max(lw * 4.5, long * 0.022), len * 0.6);
  ctx.save();
  ctx.strokeStyle = a.color;
  ctx.fillStyle = a.color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // The shaft stops inside the head so a thick line does not poke out of the point.
  const bx = x2 - Math.cos(ang) * head * 0.8;
  const by = y2 - Math.sin(ang) * head * 0.8;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - Math.cos(ang - rad(26)) * head, y2 - Math.sin(ang - rad(26)) * head);
  ctx.lineTo(x2 - Math.cos(ang + rad(26)) * head, y2 - Math.sin(ang + rad(26)) * head);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawEllipse(ctx: Ctx2D, a: Extract<Annotation, { type: 'ellipse' }>, w: number, h: number, long: number) {
  const rx = Math.max(1, a.rx * w);
  const ry = Math.max(1, a.ry * h);
  ctx.save();
  ctx.strokeStyle = a.color;
  ctx.lineWidth = Math.max(1, a.width * long);
  ctx.beginPath();
  ctx.ellipse(a.cx * w, a.cy * h, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawPen(ctx: Ctx2D, a: Extract<Annotation, { type: 'pen' }>, w: number, h: number, long: number) {
  const pts = a.points;
  ctx.save();
  ctx.strokeStyle = a.color;
  ctx.fillStyle = a.color;
  ctx.lineWidth = Math.max(1, a.width * long);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0]![0] * w, pts[0]![1] * h, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else if (pts.length > 1) {
    ctx.beginPath();
    ctx.moveTo(pts[0]![0] * w, pts[0]![1] * h);
    // A smooth line through the middles of the segments (the dots are the control points).
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i]![0] + pts[i + 1]![0]) / 2) * w;
      const my = ((pts[i]![1] + pts[i + 1]![1]) / 2) * h;
      ctx.quadraticCurveTo(pts[i]![0] * w, pts[i]![1] * h, mx, my);
    }
    const last = pts[pts.length - 1]!;
    ctx.lineTo(last[0] * w, last[1] * h);
    ctx.stroke();
  }
  ctx.restore();
}

function drawText(ctx: Ctx2D, a: Extract<Annotation, { type: 'text' }>, w: number, h: number, long: number) {
  const px = Math.max(8, a.size * long);
  const lines = a.text.split('\n');
  ctx.save();
  ctx.font = `600 ${px}px ${TEXT_FONT_FAMILY}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.direction = isRtlText(a.text) ? 'rtl' : 'ltr';
  const x = a.x * w;
  const y = a.y * h;
  const lh = px * 1.2;
  if (a.bg) {
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
    const pad = px * 0.28;
    ctx.fillStyle = a.bg;
    roundRectPath(ctx, x - pad, y - pad * 0.6, widest + pad * 2, lines.length * lh + pad * 0.4, px * 0.2);
    ctx.fill();
  }
  ctx.lineJoin = 'round';
  lines.forEach((line, i) => {
    if (!a.bg) {
      // A thin edge in the opposite tone keeps the words readable on both light and dark parts of the picture.
      ctx.strokeStyle = contrastOf(a.color);
      ctx.lineWidth = Math.max(2, px * 0.16);
      ctx.strokeText(line, x, y + i * lh);
    }
    ctx.fillStyle = a.color;
    ctx.fillText(line, x, y + i * lh);
  });
  ctx.restore();
}

/** Draws marks onto a canvas of `w` x `h` pixels. Sizes follow the long side, so a mark looks the same at any resolution. */
export function drawAnnotations(ctx: Ctx2D, list: readonly Annotation[], w: number, h: number, skipId?: string): void {
  const long = Math.max(w, h);
  for (const a of list) {
    if (skipId && a.id === skipId) continue;
    switch (a.type) {
      case 'arrow':
        drawArrow(ctx, a, w, h, long);
        break;
      case 'ellipse':
        drawEllipse(ctx, a, w, h, long);
        break;
      case 'pen':
        drawPen(ctx, a, w, h, long);
        break;
      case 'text':
        drawText(ctx, a, w, h, long);
        break;
    }
  }
}

/** Brightness / contrast on what is already drawn, a band of rows at a time (so a big picture never needs a second full copy in memory). */
export function applyAdjust(ctx: Ctx2D, w: number, h: number, brightness: number, contrast: number): void {
  if (isIdentityAdjust({ brightness, contrast })) return;
  const lut = adjustLut(brightness, contrast);
  const BAND = 256;
  for (let y = 0; y < h; y += BAND) {
    const bh = Math.min(BAND, h - y);
    const img = ctx.getImageData(0, y, w, bh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = lut[d[i]!]!;
      d[i + 1] = lut[d[i + 1]!]!;
      d[i + 2] = lut[d[i + 2]!]!;
    }
    ctx.putImageData(img, 0, y);
  }
}

export interface PaintOptions {
  /** Show the whole turned frame (the crop tab): no crop; the marks are drawn where the crop would put them. */
  frameOnly?: boolean;
  /** Fill the canvas first (a saved JPEG needs a solid background; the preview keeps the empty corners see-through). */
  background?: string;
  /** Leave one mark out (it is being edited on top of the picture). */
  skipMark?: string;
}

/**
 * Paints the edited picture onto a canvas of `outW` x `outH`. `src` may be a smaller copy of the source (the preview uses one);
 * `srcSize` is the size of the REAL source, which all the geometry is worked out against.
 */
export function paintEdited(ctx: Ctx2D, src: CanvasImageSource, srcSize: Size, r: EditRecipe, outW: number, outH: number, opts: PaintOptions = {}): void {
  const frame = frameSize(srcSize, r.rotate90);
  const crop = opts.frameOnly ? { x: 0, y: 0, w: 1, h: 1 } : r.crop;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, outW, outH);
  } else {
    ctx.clearRect(0, 0, outW, outH);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.scale(outW / (crop.w * frame.w), outH / (crop.h * frame.h));
  ctx.translate(-crop.x * frame.w, -crop.y * frame.h);
  ctx.translate(frame.w / 2, frame.h / 2);
  ctx.rotate(rad(r.straighten));
  if (r.flipH) ctx.scale(-1, 1);
  ctx.rotate(r.rotate90 * (Math.PI / 2));
  ctx.translate(-srcSize.w / 2, -srcSize.h / 2);
  ctx.drawImage(src, 0, 0, srcSize.w, srcSize.h);
  ctx.restore();
  applyAdjust(ctx, outW, outH, r.brightness, r.contrast);
  if (!opts.frameOnly) {
    drawAnnotations(ctx, r.annotations, outW, outH, opts.skipMark);
  } else if (r.annotations.length > 0) {
    // The whole turned frame is shown (to crop it): the marks still sit where the crop puts them, drawn at the crop's own scale.
    const cw = r.crop.w * frame.w;
    const ch = r.crop.h * frame.h;
    ctx.save();
    ctx.scale(outW / frame.w, outH / frame.h);
    ctx.translate(r.crop.x * frame.w, r.crop.y * frame.h);
    drawAnnotations(ctx, r.annotations, cw, ch, opts.skipMark);
    ctx.restore();
  }
}
