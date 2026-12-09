/**
 * The pixel size of a picture written as a data address, read from the first bytes of the file (PNG, JPEG, WebP, GIF). Pure; no picture is ever decoded.
 * The patient page needs it for a picture that appears in several places: the bytes are written once, and every other place shows it through a small
 * SVG window whose proportions must be right (see `template.ts`). Null when the address is not one of those pictures or its header cannot be read.
 */

const HEAD_CHARS = 240_000; // about 180 KB of the file: more than any header, even a JPEG with a large profile in front of its size

const clamp = (n: number): number => Math.min(20_000, Math.max(1, Math.round(n)));

function bytesOf(base64: string): Uint8Array | null {
  try {
    const head = base64.slice(0, HEAD_CHARS - (HEAD_CHARS % 4));
    const bin = atob(head);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const be16 = (b: Uint8Array, i: number): number => (b[i]! << 8) | b[i + 1]!;
const be32 = (b: Uint8Array, i: number): number => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const le16 = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8);
const le24 = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const ascii = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.slice(i, i + n));

function pngSize(b: Uint8Array): { w: number; h: number } | null {
  return b.length >= 24 && ascii(b, 12, 4) === 'IHDR' ? { w: be32(b, 16), h: be32(b, 20) } : null;
}

function gifSize(b: Uint8Array): { w: number; h: number } | null {
  return b.length >= 10 && ascii(b, 0, 3) === 'GIF' ? { w: le16(b, 6), h: le16(b, 8) } : null;
}

function webpSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  const kind = ascii(b, 12, 4);
  if (kind === 'VP8 ') return { w: le16(b, 26) & 0x3fff, h: le16(b, 28) & 0x3fff };
  if (kind === 'VP8L') {
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8X') return { w: le24(b, 24) + 1, h: le24(b, 27) + 1 };
  return null;
}

function jpegSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    let marker = b[i + 1]!;
    while (marker === 0xff && i + 2 < b.length) marker = b[++i + 1]!; // fill bytes
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    // Start-of-frame markers carry the size (C4, C8 and CC are not frames).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: be16(b, i + 5), w: be16(b, i + 7) };
    i += 2 + be16(b, i + 2);
  }
  return null;
}

export function imageSize(dataUrl: string): { w: number; h: number } | null {
  const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bytes = bytesOf(m[2]!);
  if (!bytes) return null;
  const kind = m[1]!;
  const size = kind === 'png' ? pngSize(bytes) : kind === 'gif' ? gifSize(bytes) : kind === 'webp' ? webpSize(bytes) : jpegSize(bytes);
  return size && size.w > 0 && size.h > 0 ? { w: clamp(size.w), h: clamp(size.h) } : null;
}
