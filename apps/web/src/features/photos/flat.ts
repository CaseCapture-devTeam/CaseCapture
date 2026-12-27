/**
 * Is a picture empty: one flat colour all over? A real photograph always has some variation from one spot to the next. A browser that is short of memory (seen on an
 * Android tablet, Dec 2026) can "draw" a decoded photo as nothing: the canvas keeps only the white background painted under it, and that white picture was saved and backed
 * up as if it were the photo. These helpers find such a picture before it is kept (see `drawResized` in process.ts) and, for photos saved before this check, when one is shown
 * (see emptyPhoto.ts). Never throws.
 */

/** The error a picture that came out empty is refused with. Its message travels from the image worker to the page as plain text. */
export const BLANK_PICTURE = 'blank-picture';

export class BlankPictureError extends Error {
  constructor() {
    super(BLANK_PICTURE);
    this.name = 'BlankPictureError';
  }
}

/** What a photo fails with when the image worker making it stopped (the photo service keeps the dentist's original file then, see service.ts). */
export const WORKER_STOPPED = 'The image worker stopped';

export function isBlankPictureError(e: unknown): boolean {
  return e instanceof BlankPictureError || (e instanceof Error && e.message === BLANK_PICTURE) || e === BLANK_PICTURE;
}

/** The largest difference (0-255, per channel, alpha included) still counted as "the same colour" (JPEG noise on a flat picture stays well under it). */
const FLAT_TOLERANCE = 3;

/** True when every sampled pixel of this RGBA data has the colour of the first one. Empty data is not judged (false). */
export function pixelsLookFlat(data: ArrayLike<number>): boolean {
  if (data.length < 8) return false;
  const r0 = data[0]!, g0 = data[1]!, b0 = data[2]!, a0 = data[3]!;
  const step = Math.max(1, Math.floor(data.length / 4 / 600)) * 4; // about 600 samples
  for (let i = 0; i + 3 < data.length; i += step) {
    if (Math.abs(data[i]! - r0) > FLAT_TOLERANCE || Math.abs(data[i + 1]! - g0) > FLAT_TOLERANCE || Math.abs(data[i + 2]! - b0) > FLAT_TOLERANCE || Math.abs(data[i + 3]! - a0) > FLAT_TOLERANCE) return false;
  }
  return true;
}

type Surface = OffscreenCanvas | HTMLCanvasElement;
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function surface(w: number, h: number): Surface | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function context(c: Surface): Ctx | null {
  return (c.getContext('2d', { willReadFrequently: true }) as Ctx | null) ?? null;
}

let truthful: boolean | null = null;

/**
 * Does this browser give the page its real pixels? A browser that hides picture details (anti-fingerprinting) may hand back a flat or noisy result whatever was drawn:
 * then no picture is ever judged empty. Tested once with two known colours, remembered for the session.
 */
export function pixelsAreTruthful(): boolean {
  if (truthful !== null) return truthful;
  try {
    const c = surface(2, 1);
    const g = c && context(c);
    if (!g) return (truthful = false);
    g.fillStyle = '#ff0000';
    g.fillRect(0, 0, 1, 1);
    g.fillStyle = '#0000ff';
    g.fillRect(1, 0, 1, 1);
    const d = g.getImageData(0, 0, 2, 1).data;
    truthful = d[0]! > 240 && d[2]! < 15 && d[4]! < 15 && d[6]! > 240 && d[3]! > 240 && d[7]! > 240;
  } catch {
    truthful = false;
  }
  return truthful;
}

/** Side of the small copy a picture is looked at through (enough to see a real photo vary, cheap to read). */
const LOOK = 24;

/**
 * Is what was drawn on this canvas (or this decoded picture) one flat colour? `false` when it cannot be told (pixels hidden, no canvas, an error): only a picture KNOWN
 * to be empty is ever refused.
 */
export function looksFlat(src: CanvasImageSource): boolean {
  if (!pixelsAreTruthful()) return false;
  try {
    const c = surface(LOOK, LOOK);
    const g = c && context(c);
    if (!g) return false;
    g.drawImage(src, 0, 0, LOOK, LOOK);
    return pixelsLookFlat(g.getImageData(0, 0, LOOK, LOOK).data);
  } catch {
    return false;
  }
}

/** For tests. */
export function resetPixelTruth(value: boolean | null = null): void {
  truthful = value;
}
