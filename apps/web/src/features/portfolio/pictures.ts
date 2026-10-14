import { PORTFOLIO_PICTURE_LONG_SIDE, PORTFOLIO_PICTURE_MAX_BYTES, PORTFOLIO_PICTURE_QUALITY } from '@casecapture/shared';

/**
 * A picture for the public page is DRAWN AGAIN on a canvas and saved as a new JPEG: nothing of the original file is copied, so its camera data, its place and time
 * (EXIF, GPS), its thumbnail, its XMP text and its colour profile are gone by construction. The long side is at most 1280 px at quality 0.8; when the file is still over 350 KB it is
 * saved again smaller (lower quality, then fewer pixels) until it fits. `hasMetadata` looks for the markers in the result as a second check.
 */

export interface Drawn {
  width: number;
  height: number;
  /** Encode what is drawn as a JPEG at this quality (0 to 1); null when the browser cannot. */
  toJpeg(quality: number): Promise<Blob | null>;
}
/** Draw `source` at this size on a fresh canvas. Injected so a test needs no real canvas. */
export type Painter = (source: Blob, width: number, height: number) => Promise<Drawn>;

/** The pixel size of an image blob without keeping it open. */
export type Measurer = (source: Blob) => Promise<{ width: number; height: number }>;

const SIDES = [PORTFOLIO_PICTURE_LONG_SIDE, 1024, 800, 640];
const QUALITIES = [PORTFOLIO_PICTURE_QUALITY, 0.7, 0.6, 0.5];

export class PictureError extends Error {
  constructor(readonly reason: 'unreadable' | 'too_large') {
    super(`portfolio_picture_${reason}`);
    this.name = 'PictureError';
  }
}

/** Does this JPEG carry a metadata segment: EXIF or XMP (APP1), an Adobe / IPTC block (APP13), a profile (APP2)? */
export function hasMetadata(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return false;
    const marker = bytes[i + 1]!;
    if (marker === 0xda || marker === 0xd9) return false; // the picture itself starts
    if (marker === 0xe1 || marker === 0xe2 || marker === 0xed || marker === 0xfe) return true;
    i += 2 + ((bytes[i + 2]! << 8) | bytes[i + 3]!);
  }
  return false;
}

/**
 * The same JPEG without any of its optional segments: every APPn segment except the plain JFIF header (APP0) and every comment. What is left is the tables and the picture.
 * (A browser's canvas may add a colour profile; that is not wanted on a public picture.) A file that does not look like a JPEG is returned as it is.
 */
export function stripMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1]!;
    if (marker === 0xda) break; // the picture itself starts: the rest is copied as it is
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    const end = i + 2 + length;
    if (end > bytes.length) return bytes;
    const optional = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!optional) parts.push(bytes.subarray(i, end));
    i = end;
  }
  parts.push(bytes.subarray(i));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const sizeFor = (w: number, h: number, side: number) => {
  const scale = Math.min(1, side / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
};

/** Re-encode one picture for the public page. Throws `PictureError`. */
export async function reencode(source: Blob, paint: Painter, measure: Measurer): Promise<Blob> {
  let size: { width: number; height: number };
  try {
    size = await measure(source);
  } catch {
    throw new PictureError('unreadable');
  }
  for (const side of SIDES) {
    const { width, height } = sizeFor(size.width, size.height, side);
    let drawn: Drawn;
    try {
      drawn = await paint(source, width, height);
    } catch {
      throw new PictureError('unreadable');
    }
    for (const q of QUALITIES) {
      const out = await drawn.toJpeg(q);
      if (!out) throw new PictureError('unreadable');
      if (out.size === 0) continue;
      // Whatever the browser wrote around the picture (a colour profile, a comment) is cut away too: only the picture itself is kept.
      const clean = stripMetadata(new Uint8Array(await out.arrayBuffer()));
      if (clean.byteLength <= PORTFOLIO_PICTURE_MAX_BYTES && !hasMetadata(clean)) return new Blob([clean as BlobPart], { type: 'image/jpeg' });
    }
  }
  throw new PictureError('too_large');
}

/** The browser's own painter and measurer. */
export const browserPainter: Painter = async (source, width, height) => {
  const bitmap = await createImageBitmap(source);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return { width, height, toJpeg: (quality) => new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)) };
};

export const browserMeasurer: Measurer = async (source) => {
  const bitmap = await createImageBitmap(source);
  const out = { width: bitmap.width, height: bitmap.height };
  bitmap.close?.();
  return out;
};

export const reencodeInBrowser = (source: Blob): Promise<Blob> => reencode(source, browserPainter, browserMeasurer);
