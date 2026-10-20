import { describe, expect, it } from 'vitest';
import { parseExifDate, parseExifText, readExifDate, stampToMs } from './exifDate';

/**
 * Tiny JPEG files built byte by byte, the way a camera writes them: SOI, an APP1 "Exif" segment holding a TIFF block (either byte order) with IFD0 -> Exif IFD -> the date tags, then
 * the start of the picture data. Only what the reader looks at is real; the picture itself is a few filler bytes.
 */

type Order = 'II' | 'MM';

/** One Exif IFD entry. */
interface Entry {
  tag: number;
  type: number;
  count: number;
  /** For an ASCII value longer than 4 bytes: the text (stored after the directories). */
  ascii?: string;
  /** For a LONG value: the number. */
  long?: number;
}

function tiffBlock(order: Order, exifEntries: Entry[], extraIfd0: Entry[] = []): number[] {
  const little = order === 'II';
  const out: number[] = [];
  const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) => (little ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  out.push(...(order === 'II' ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  // IFD0 at 8: the extra entries, then the pointer to the Exif IFD
  const ifd0Entries = extraIfd0.length + 1;
  const ifd0Size = 2 + ifd0Entries * 12 + 4;
  const exifIfdAt = 8 + ifd0Size;
  const exifSize = 2 + exifEntries.length * 12 + 4;
  let dataAt = exifIfdAt + exifSize;
  const data: number[] = [];
  const entryBytes = (e: Entry, inExif: boolean): number[] => {
    const b = [...u16(e.tag), ...u16(e.type), ...u32(e.count)];
    if (e.ascii !== undefined) {
      const bytes = [...e.ascii].map((ch) => ch.charCodeAt(0)).concat(0);
      if (bytes.length <= 4) {
        b.push(...bytes, ...new Array(4 - bytes.length).fill(0));
      } else {
        b.push(...u32(dataAt));
        data.push(...bytes);
        dataAt += bytes.length;
      }
    } else {
      b.push(...u32(e.long ?? 0));
    }
    void inExif;
    return b;
  };
  out.push(...u16(ifd0Entries));
  for (const e of extraIfd0) out.push(...entryBytes(e, false));
  out.push(...entryBytes({ tag: 0x8769, type: 4, count: 1, long: exifIfdAt }, false), ...u32(0));
  out.push(...u16(exifEntries.length));
  for (const e of exifEntries) out.push(...entryBytes(e, true));
  out.push(...u32(0), ...data);
  return out;
}

function jpegWith(tiff: number[], opts: { before?: number[] } = {}): Uint8Array {
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = exif.length + 2;
  return new Uint8Array([0xff, 0xd8, ...(opts.before ?? []), 0xff, 0xe1, len >> 8, len & 255, ...exif, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 0, 1, 2, 3, 0xff, 0xd9]);
}

const ascii = (tag: number, text: string): Entry => ({ tag, type: 2, count: text.length + 1, ascii: text });

describe('parseExifText', () => {
  it('reads the EXIF date text', () => {
    expect(parseExifText('2026:03:12 10:41:07')).toEqual({ y: 2026, mo: 3, d: 12, h: 10, mi: 41, s: 7 });
    expect(parseExifText('2026-03-12T10:41:07')).toEqual({ y: 2026, mo: 3, d: 12, h: 10, mi: 41, s: 7 });
  });
  it('refuses what is not a date', () => {
    expect(parseExifText('0000:00:00 00:00:00')).toBeNull();
    expect(parseExifText('2026:13:12 10:41:07')).toBeNull();
    expect(parseExifText('2026:03:12 25:41:07')).toBeNull();
    expect(parseExifText('   :  :     :  :  ')).toBeNull();
    expect(parseExifText('not a date')).toBeNull();
    expect(parseExifText('1970:01:01 00:00:00')).toBeNull();
  });
});

describe('parseExifDate (a JPEG, both byte orders)', () => {
  for (const order of ['II', 'MM'] as const) {
    it(`reads DateTimeOriginal from a ${order === 'II' ? 'little' : 'big'}-endian file`, () => {
      const file = jpegWith(tiffBlock(order, [ascii(0x9003, '2026:03:12 10:41:07'), ascii(0x9004, '2026:03:13 11:00:00')]));
      expect(parseExifDate(file)).toEqual({ y: 2026, mo: 3, d: 12, h: 10, mi: 41, s: 7 });
    });
    it(`falls back to CreateDate when there is no DateTimeOriginal (${order})`, () => {
      const file = jpegWith(tiffBlock(order, [ascii(0x9004, '2026:04:02 09:15:30')]));
      expect(parseExifDate(file)).toEqual({ y: 2026, mo: 4, d: 2, h: 9, mi: 15, s: 30 });
    });
    it(`falls back to CreateDate when DateTimeOriginal is empty (${order})`, () => {
      const file = jpegWith(tiffBlock(order, [ascii(0x9003, '0000:00:00 00:00:00'), ascii(0x9004, '2026:04:02 09:15:30')]));
      expect(parseExifDate(file)?.d).toBe(2);
    });
    it(`ignores the other tags of the first directory (${order})`, () => {
      const file = jpegWith(tiffBlock(order, [ascii(0x9003, '2026:03:12 10:41:07')], [ascii(0x010f, 'ACME'), { tag: 0x0112, type: 3, count: 1, long: 1 }]));
      expect(parseExifDate(file)?.mo).toBe(3);
    });
  }

  it('skips segments before the EXIF one (an APP0 JFIF header, a comment)', () => {
    const jfif = [0xff, 0xe0, 0, 7, 0x4a, 0x46, 0x49, 0x46, 0];
    const comment = [0xff, 0xfe, 0, 4, 0x68, 0x69];
    expect(parseExifDate(jpegWith(tiffBlock('MM', [ascii(0x9003, '2026:03:12 10:41:07')]), { before: [...jfif, ...comment] }))?.y).toBe(2026);
  });

  it('says nothing for a picture that is not a JPEG, has no EXIF, or is cut short', () => {
    expect(parseExifDate(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0]))).toBeNull(); // PNG
    expect(parseExifDate(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0]))).toBeNull(); // HEIC
    expect(parseExifDate(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 0, 1, 2, 0xff, 0xd9]))).toBeNull(); // no EXIF before the data
    expect(parseExifDate(new Uint8Array([0xff, 0xd8]))).toBeNull();
    const full = jpegWith(tiffBlock('II', [ascii(0x9003, '2026:03:12 10:41:07')]));
    for (const cut of [14, 20, 30, 44, 60]) expect(() => parseExifDate(full.slice(0, cut))).not.toThrow();
  });

  it('a pointer that points outside the block does not read outside it', () => {
    const tiff = tiffBlock('II', [ascii(0x9003, '2026:03:12 10:41:07')]);
    // damage the offset of the date text (IFD0 has one entry, so the Exif IFD starts at 26 and its first entry's value offset at 26 + 2 + 8): it now points far beyond the block
    for (let i = 0; i < 4; i++) tiff[36 + i] = 0xff;
    expect(parseExifDate(jpegWith(tiff))).toBeNull();
  });
});

describe('stampToMs (the device clock)', () => {
  it('reads the date as local time', () => {
    const ms = stampToMs({ y: 2026, mo: 3, d: 12, h: 10, mi: 41, s: 7 }, new Date(2026, 5, 1).getTime())!;
    expect(new Date(ms).getFullYear()).toBe(2026);
    expect(new Date(ms).getMonth()).toBe(2);
    expect(new Date(ms).getDate()).toBe(12);
    expect(new Date(ms).getHours()).toBe(10);
  });
  it('refuses a date that cannot exist and a date in the future', () => {
    const now = new Date(2026, 5, 1).getTime();
    expect(stampToMs({ y: 2026, mo: 2, d: 31, h: 0, mi: 0, s: 0 }, now)).toBeNull();
    expect(stampToMs({ y: 2027, mo: 1, d: 1, h: 0, mi: 0, s: 0 }, now)).toBeNull();
  });
});

describe('readExifDate (a file)', () => {
  const at = new Date(2026, 5, 1).getTime();
  it('reads the camera date of a real-format JPEG file', async () => {
    const file = new File([jpegWith(tiffBlock('MM', [ascii(0x9003, '2026:03:12 10:41:07')]))], 'IMG_1.jpg', { type: 'image/jpeg', lastModified: new Date(2020, 0, 1).getTime() });
    const ms = (await readExifDate(file, at))!;
    expect(new Date(ms).getMonth()).toBe(2);
    expect(new Date(ms).getDate()).toBe(12);
  });
  it('never uses the file\'s "last modified" time (chat apps rewrite it)', async () => {
    const wa = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 0, 1, 2, 0xff, 0xd9])], 'IMG-20260312-WA0004.jpg', { type: 'image/jpeg', lastModified: new Date(2026, 2, 12).getTime() });
    expect(await readExifDate(wa, at)).toBeNull();
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0])], 'a.png', { type: 'image/png', lastModified: new Date(2026, 2, 12).getTime() });
    expect(await readExifDate(png, at)).toBeNull();
  });
  it('does not throw on an unreadable file', async () => {
    const broken = { slice: () => { throw new Error('boom'); } } as unknown as Blob;
    expect(await readExifDate(broken, at)).toBeNull();
  });
});
