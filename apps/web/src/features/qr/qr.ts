/**
 * QR CODES, drawn on the device. The code's pattern (which squares are dark) comes from the `qrcode` library the checkout already uses; it is loaded only when a code is
 * needed, so nothing here weighs on first load. Everything after that (the SVG for the screen and the web page, the PNG for PowerPoint and PDF) is plain code in this file:
 * no network, no canvas, so it works the same in a browser, a worker and the tests. Error correction is level M (about 15 % of the code can be damaged and it still reads);
 * the version (the size of the grid) is the smallest one the text fits in.
 */

/** The quiet zone: the empty border a scanner needs round the code, in modules (the standard asks for 4). */
export const QUIET_MODULES = 4;

export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  size: number;
  /** The smallest QR version the text fits in (1 to 40). */
  version: number;
  /** Is the module at this row and column dark? */
  dark: (row: number, col: number) => boolean;
}

/** Thrown when the text is too long for any QR code (about 2,300 characters at level M). */
export class QrTooLongError extends Error {
  constructor() {
    super('qr_too_long');
    this.name = 'QrTooLongError';
  }
}

/** The pattern of a code for this text. Loads the library on first use. */
export async function qrMatrix(text: string): Promise<QrMatrix> {
  const lib = await import('qrcode');
  const create = (lib as { create?: typeof lib.create }).create ?? (lib as unknown as { default: typeof lib }).default.create;
  let code: ReturnType<typeof lib.create>;
  try {
    code = create(text, { errorCorrectionLevel: 'M' });
  } catch {
    throw new QrTooLongError();
  }
  const m = code.modules;
  return { size: m.size, version: code.version, dark: (r, c) => m.get(r, c) === 1 };
}

/** A pattern from rows of 0 and 1 (tests, and anything that already has the squares). */
export function matrixFromRows(rows: readonly string[]): QrMatrix {
  return { size: rows.length, version: Math.max(1, (rows.length - 17) / 4), dark: (r, c) => rows[r]?.[c] === '1' };
}

/** The pattern as rows of 0 and 1, one string per row. */
export const matrixRows = (m: QrMatrix): string[] => Array.from({ length: m.size }, (_, r) => Array.from({ length: m.size }, (_, c) => (m.dark(r, c) ? '1' : '0')).join(''));

/* ------------------------------------------------------------------ SVG */

export const QR_DARK = '#000000';
export const QR_LIGHT = '#ffffff';

/**
 * The code as an SVG string: white background with its quiet zone, dark modules as ONE path (runs of neighbouring modules joined), crisp edges at any size.
 * It has no fixed width or height: the page sizes it with CSS. `title` becomes its accessible name.
 */
export function qrSvg(m: QrMatrix, opts: { title?: string; dark?: string; light?: string } = {}): string {
  const side = m.size + 2 * QUIET_MODULES;
  const d = qrPathData(m);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const label = opts.title ? ` role="img" aria-label="${esc(opts.title)}"` : ' aria-hidden="true"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"${label}><rect width="${side}" height="${side}" fill="${opts.light ?? QR_LIGHT}"/><path fill="${opts.dark ?? QR_DARK}" d="${d}"/></svg>`;
}

/** The dark modules as one SVG path, in a grid that includes the quiet zone (runs of neighbouring modules are joined into one bar). */
export function qrPathData(m: QrMatrix): string {
  let d = '';
  for (let r = 0; r < m.size; r++) {
    let c = 0;
    while (c < m.size) {
      if (!m.dark(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < m.size && m.dark(r, c)) c++;
      d += `M${start + QUIET_MODULES} ${r + QUIET_MODULES}h${c - start}v1h-${c - start}z`;
    }
  }
  return d;
}

/* ------------------------------------------------------------------ PNG (for PowerPoint and PDF) */

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const adler32 = (bytes: Uint8Array): number => {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
};
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0);
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(data, 4);
  out.set(body, 4);
  out.set(u32(crc32(body)), 8 + data.length);
  return out;
}

/** zlib wrapper around stored (uncompressed) blocks: a 1-bit picture of a QR code is small enough that compression would save little. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const part = raw.subarray(b * 65535, Math.min(raw.length, (b + 1) * 65535));
    out[o++] = b === blocks - 1 ? 1 : 0;
    out[o++] = part.length & 255;
    out[o++] = part.length >>> 8;
    out[o++] = ~part.length & 255;
    out[o++] = (~part.length >>> 8) & 255;
    out.set(part, o);
    o += part.length;
  }
  out.set(u32(adler32(raw)), o);
  return out;
}

/** The code as PNG bytes: black and white, 1 bit per pixel, `scale` pixels per module, the quiet zone included. */
export function qrPngBytes(m: QrMatrix, scale = 10): Uint8Array {
  const side = (m.size + 2 * QUIET_MODULES) * scale;
  const rowBytes = Math.ceil(side / 8);
  const raw = new Uint8Array((rowBytes + 1) * side); // each row starts with filter type 0
  for (let y = 0; y < side; y++) {
    const r = Math.floor(y / scale) - QUIET_MODULES;
    const base = y * (rowBytes + 1);
    for (let x = 0; x < side; x++) {
      const c = Math.floor(x / scale) - QUIET_MODULES;
      const isDark = r >= 0 && c >= 0 && r < m.size && c < m.size && m.dark(r, c);
      if (!isDark) raw[base + 1 + (x >> 3)]! |= 0x80 >> (x & 7); // 1 = white
    }
  }
  const head = new Uint8Array([...u32(side), ...u32(side), 1, 0, 0, 0, 0]); // 1-bit greyscale
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', head), chunk('IDAT', zlibStored(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The PNG as a `data:` address (what PowerPoint and PDF slides take). */
export function qrPngDataUrl(m: QrMatrix, scale = 10): string {
  const bytes = qrPngBytes(m, scale);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}
