/**
 * The size of a picture file read from its first bytes only (never the whole picture): JPEG (with the camera's turn-the-picture note applied, so the
 * answer is the size as the picture is SHOWN) and PNG. Anything else, or a file it cannot make sense of, answers null. Used to decode a big photo
 * straight to the size that is needed, so the full-size picture never has to be held in memory.
 */
export interface PeekedSize {
  w: number;
  h: number;
}

const HEAD_BYTES = 262_144;

const u16 = (b: Uint8Array, i: number, little = false) => (little ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!);
const u32 = (b: Uint8Array, i: number, little = false) => (little ? (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0 : ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0);

/** The orientation (1..8) in an EXIF block that starts at `at` (the "Exif\0\0" marker), 1 when there is none. */
function exifOrientation(b: Uint8Array, at: number, end: number): number {
  const tiff = at + 6;
  if (tiff + 8 > end) return 1;
  const little = b[tiff] === 0x49 && b[tiff + 1] === 0x49;
  if (!little && !(b[tiff] === 0x4d && b[tiff + 1] === 0x4d)) return 1;
  const ifd = tiff + u32(b, tiff + 4, little);
  if (ifd + 2 > end) return 1;
  const n = u16(b, ifd, little);
  for (let k = 0; k < n && k < 64; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > end) return 1;
    if (u16(b, e, little) === 0x0112) {
      const v = u16(b, e + 8, little);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

export function sizeOfJpeg(b: Uint8Array): PeekedSize | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  let orientation = 1;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const len = u16(b, i + 2);
    if (len < 2) return null;
    if (marker === 0xe1 && i + 10 <= b.length && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      orientation = exifOrientation(b, i + 4, Math.min(b.length, i + 2 + len));
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (i + 9 > b.length) return null;
      const h = u16(b, i + 5);
      const w = u16(b, i + 7);
      if (!w || !h) return null;
      return orientation >= 5 ? { w: h, h: w } : { w, h };
    }
    i += 2 + len;
  }
  return null;
}

export function sizeOfPng(b: Uint8Array): PeekedSize | null {
  const sig = [0x89, 0x50, 0x4e, 0x47];
  if (b.length < 24 || sig.some((v, k) => b[k] !== v)) return null;
  const w = u32(b, 16);
  const h = u32(b, 20);
  return w && h ? { w, h } : null;
}

export async function peekSize(file: Blob): Promise<PeekedSize | null> {
  try {
    if (typeof file.slice !== 'function') return null;
    const head = file.slice(0, HEAD_BYTES);
    const bytes = new Uint8Array(typeof head.arrayBuffer === 'function' ? await head.arrayBuffer() : await new Response(head).arrayBuffer());
    return sizeOfJpeg(bytes) ?? sizeOfPng(bytes);
  } catch {
    return null;
  }
}
