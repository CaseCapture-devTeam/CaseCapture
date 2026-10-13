import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { QUIET_MODULES, QrTooLongError, matrixFromRows, matrixRows, qrMatrix, qrPngBytes, qrPngDataUrl, qrSvg } from './qr';

/** The sign-up address printed on exported files. */
const SIGNUP = 'https://casecapture.pro/register?src=file';
const SHARE = 'https://casecapture.pro/s/AbCdEfGhIjKlMnOp#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

/**
 * The pattern of SIGNUP at error correction M. Checked once with a real scanner (OpenCV's QR reader decoded a picture of exactly these squares back to the address), then
 * pinned: if the library or the settings ever change the pattern, this fails and the code must be scanned again before anything ships.
 */
const SIGNUP_ROWS = [
  '11111110001111100111101111111',
  '10000010010110111100001000001',
  '10111010100110100001001011101',
  '10111010100011110110101011101',
  '10111010110110001111101011101',
  '10000010100001110100001000001',
  '11111110101010101010101111111',
  '00000000101110000000000000000',
  '10111110011101111100101111100',
  '11011001110011001001111110001',
  '10110111011100011110010110000',
  '10100001011010100011101111010',
  '11011010101101111101000001100',
  '10000100011101001011011110001',
  '11110010001100111000110101100',
  '00101000100110001000100010010',
  '10000010110101101100000101100',
  '10101001000000000011101110101',
  '10110110011100110100010110100',
  '10110101101110100001010010010',
  '10100110110100011100111110111',
  '00000000111011001111100011111',
  '11111110010111111011101011100',
  '10000010110101011001100010000',
  '10111010111100110100111110111',
  '10111010111111001001000001111',
  '10111010111110010111001111110',
  '10000010000010111001100101010',
  '11111110100111111101010010100',
];

describe('the pattern of a code', () => {
  it('is the pinned, scanner-checked pattern for the sign-up address (version 3, 29 by 29, level M)', async () => {
    const m = await qrMatrix(SIGNUP);
    expect(m.size).toBe(29);
    expect(m.version).toBe(3);
    expect(matrixRows(m)).toEqual(SIGNUP_ROWS);
  });

  it('has the three finder squares in the corners', async () => {
    const m = await qrMatrix(SIGNUP);
    for (const [r, c] of [
      [0, 0],
      [0, m.size - 7],
      [m.size - 7, 0],
    ] as const) {
      for (let i = 0; i < 7; i++) {
        expect(m.dark(r, c + i)).toBe(true);
        expect(m.dark(r + 6, c + i)).toBe(true);
        expect(m.dark(r + i, c)).toBe(true);
        expect(m.dark(r + i, c + 6)).toBe(true);
      }
      expect(m.dark(r + 3, c + 3)).toBe(true); // the dot in the middle
      expect(m.dark(r + 1, c + 1)).toBe(false); // the light ring
    }
  });

  it('picks the smallest version the text fits in: a longer address needs a bigger grid', async () => {
    const short = await qrMatrix('https://a.co/x');
    const share = await qrMatrix(SHARE);
    expect(short.version).toBeLessThan(3);
    expect(share.version).toBe(6);
    expect(share.size).toBe(41);
    expect(share.size).toBe(17 + 4 * share.version);
  });

  it('refuses a text that no code can hold', async () => {
    await expect(qrMatrix('x'.repeat(5000))).rejects.toBeInstanceOf(QrTooLongError);
  });
});

describe('the SVG', () => {
  it('is white with the quiet zone, one dark path, no fixed size, and the dark area equals the dark modules', () => {
    const m = matrixFromRows(SIGNUP_ROWS);
    const svg = qrSvg(m, { title: 'Scan to open' });
    const side = 29 + 2 * QUIET_MODULES;
    expect(svg).toContain(`viewBox="0 0 ${side} ${side}"`);
    expect(svg).toContain('role="img" aria-label="Scan to open"');
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).not.toMatch(/<svg[^>]*\swidth="/);
    const path = /<path fill="#000000" d="([^"]+)"/.exec(svg)![1]!;
    let area = 0;
    for (const run of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      area += Number(run[3]);
      expect(Number(run[1])).toBeGreaterThanOrEqual(QUIET_MODULES); // nothing is drawn inside the quiet zone
      expect(Number(run[1]) + Number(run[3])).toBeLessThanOrEqual(QUIET_MODULES + 29);
    }
    expect(area).toBe(SIGNUP_ROWS.join('').split('1').length - 1);
  });

  it('escapes its name and is hidden from screen readers when it has none', () => {
    const m = matrixFromRows(['101', '010', '101']);
    expect(qrSvg(m, { title: 'a "b" <c>' })).toContain('aria-label="a &quot;b&quot; &lt;c&gt;"');
    expect(qrSvg(m)).toContain('aria-hidden="true"');
  });
});

/** A PNG read back with nothing but zlib: the signature, every chunk's check, and the pixels. */
function readPng(bytes: Uint8Array): { w: number; h: number; depth: number; type: number; pixels: boolean[][] } {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 8;
  let w = 0;
  let h = 0;
  let depth = 0;
  let type = -1;
  const idat: Uint8Array[] = [];
  let sawEnd = false;
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  while (o < bytes.length) {
    const len = view.getUint32(o);
    const name = String.fromCharCode(...bytes.subarray(o + 4, o + 8));
    const data = bytes.subarray(o + 8, o + 8 + len);
    let crc = 0xffffffff;
    for (const b of bytes.subarray(o + 4, o + 8 + len)) crc = table[(crc ^ b) & 255]! ^ (crc >>> 8);
    expect(view.getUint32(o + 8 + len), `${name} check`).toBe((crc ^ 0xffffffff) >>> 0);
    if (name === 'IHDR') {
      w = view.getUint32(o + 8);
      h = view.getUint32(o + 12);
      depth = data[8]!;
      type = data[9]!;
    } else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') sawEnd = true;
    o += 12 + len;
  }
  expect(sawEnd).toBe(true);
  const joined = new Uint8Array(idat.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of idat) {
    joined.set(p, at);
    at += p.length;
  }
  const raw = inflateSync(joined);
  const rowBytes = Math.ceil(w / 8);
  expect(raw.length).toBe((rowBytes + 1) * h);
  const pixels: boolean[][] = [];
  for (let y = 0; y < h; y++) {
    expect(raw[y * (rowBytes + 1)]).toBe(0); // filter: none
    pixels.push(Array.from({ length: w }, (_, x) => ((raw[y * (rowBytes + 1) + 1 + (x >> 3)]! >> (7 - (x & 7))) & 1) === 0)); // true = dark
  }
  return { w, h, depth, type, pixels };
}

describe('the PNG (PowerPoint and PDF)', () => {
  it('is a valid 1-bit black and white picture whose pixels are exactly the modules, with the quiet zone white', () => {
    const m = matrixFromRows(SIGNUP_ROWS);
    const scale = 6;
    const png = readPng(qrPngBytes(m, scale));
    const side = (29 + 2 * QUIET_MODULES) * scale;
    expect(png).toMatchObject({ w: side, h: side, depth: 1, type: 0 });
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const r = Math.floor(y / scale) - QUIET_MODULES;
        const c = Math.floor(x / scale) - QUIET_MODULES;
        const expected = r >= 0 && c >= 0 && r < 29 && c < 29 && SIGNUP_ROWS[r]![c] === '1';
        if (png.pixels[y]![x] !== expected) throw new Error(`pixel ${x},${y} is wrong`);
      }
    }
  });

  it('is a data address, and a big code (more than 64 KB of rows) still reads back whole', async () => {
    const m = await qrMatrix(SHARE);
    expect(qrPngDataUrl(m, 4).startsWith('data:image/png;base64,')).toBe(true);
    const big = readPng(qrPngBytes(m, 24)); // (41 + 8) * 24 = 1176 pixels a side: about 173 KB of rows, several stored blocks
    expect(big.w).toBe(1176);
    expect(big.pixels[0]!.some(Boolean)).toBe(false); // the top quiet row is white
  });

  it('embeds in a PDF (the deck builder puts it on the closing slide through the same call)', async () => {
    const doc = await PDFDocument.create();
    const img = await doc.embedPng(qrPngBytes(matrixFromRows(SIGNUP_ROWS), 10));
    expect(img.width).toBe((29 + 2 * QUIET_MODULES) * 10);
    expect((await doc.save()).length).toBeGreaterThan(100);
  });
});
