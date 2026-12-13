/**
 * Tiny JPEG files built byte by byte, the way a camera writes them: SOI, an APP1 "Exif" segment holding a TIFF block (either byte order) with IFD0 -> Exif IFD -> the date tags, then
 * the start of the picture data. Only what the reader looks at is real; the picture itself is a few filler bytes. For tests only.
 */

export type Order = 'II' | 'MM';

/** One Exif IFD entry. */
export interface Entry {
  tag: number;
  type: number;
  count: number;
  /** For an ASCII value longer than 4 bytes: the text (stored after the directories). */
  ascii?: string;
  /** For a LONG value: the number. */
  long?: number;
}

export function tiffBlock(order: Order, exifEntries: Entry[], extraIfd0: Entry[] = []): number[] {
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

export function jpegWith(tiff: number[], opts: { before?: number[] } = {}): Uint8Array {
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = exif.length + 2;
  return new Uint8Array([0xff, 0xd8, ...(opts.before ?? []), 0xff, 0xe1, len >> 8, len & 255, ...exif, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 0, 1, 2, 3, 0xff, 0xd9]);
}

export const ascii = (tag: number, text: string): Entry => ({ tag, type: 2, count: text.length + 1, ascii: text });


/** A JPEG file whose camera date is the given EXIF text ("2026:03:12 10:41:07"). */
export const jpegDated = (text: string, order: Order = "MM"): Uint8Array => jpegWith(tiffBlock(order, [ascii(0x9003, text)]));
