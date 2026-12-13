/**
 * The camera's own date of a picture, read from the JPEG file itself (no library): the EXIF "DateTimeOriginal" (when the shutter was pressed), else "CreateDate"
 * (DateTimeDigitized). Only a JPEG is read (the picture's first bytes hold the EXIF block); a PNG, a HEIC, a picture a chat app stripped, or a damaged file says "no date" (null).
 * The file's "last modified" time is NEVER used: chat apps and cloud folders rewrite it, so it says nothing about when the picture was taken.
 *
 * EXIF writes the date as local camera time with no zone ("2026:03:12 10:41:07"): it is read as the time on the clock of THIS device, which is the same place for a dentist
 * taking pictures in their own clinic.
 */

/** A date read from EXIF text: calendar numbers, no zone. */
export interface ExifStamp {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** How much of the start of the file is looked at: the EXIF block is always among the first segments. */
const HEAD_BYTES = 256 * 1024;

const TAG_EXIF_IFD = 0x8769;
const TAG_DATE_ORIGINAL = 0x9003;
const TAG_DATE_DIGITIZED = 0x9004;
const TYPE_ASCII = 2;

/** "YYYY:MM:DD HH:MM:SS" (EXIF writes colons in the date; some tools write dashes or a T) to its numbers, or null for anything that is not a real date. */
export function parseExifText(text: string): ExifStamp | null {
  const m = /^\s*(\d{4})[:\-/](\d{2})[:\-/](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  return { y, mo, d, h, mi, s };
}

/** The text value of an ASCII tag of one IFD (the directory of tags starting at `at`), or null. Reads defensively: any pointer outside the block is ignored. */
function readAscii(view: DataView, tiff: number, at: number, little: boolean, wanted: readonly number[]): { tag: number; text: string }[] | null {
  const end = view.byteLength;
  if (at < 0 || tiff + at + 2 > end) return null;
  const count = view.getUint16(tiff + at, little);
  const found: { tag: number; text: string }[] = [];
  for (let i = 0; i < count; i++) {
    const e = tiff + at + 2 + i * 12;
    if (e + 12 > end) break;
    const tag = view.getUint16(e, little);
    if (!wanted.includes(tag)) continue;
    const type = view.getUint16(e + 2, little);
    const n = view.getUint32(e + 4, little);
    if (type !== TYPE_ASCII || n < 1 || n > 64) continue;
    // up to 4 bytes sit in the entry itself, more at the offset the entry holds
    const from = n <= 4 ? e + 8 : tiff + view.getUint32(e + 8, little);
    if (from < 0 || from + n > end) continue;
    let text = '';
    for (let k = 0; k < n; k++) {
      const ch = view.getUint8(from + k);
      if (ch === 0) break;
      text += String.fromCharCode(ch);
    }
    found.push({ tag, text });
  }
  return found;
}

/** The numbers of the first usable EXIF date inside the first bytes of a JPEG, or null (not a JPEG, no EXIF, no date, a damaged block). Pure: used by `readExifDate` and the tests. */
export function parseExifDate(bytes: Uint8Array): ExifStamp | null {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) return null;
    let marker = bytes[p + 1]!;
    while (marker === 0xff && p + 2 < bytes.length) {
      p++; // fill bytes
      marker = bytes[p + 1]!;
    }
    if (marker === 0xda || marker === 0xd9) return null; // the picture data itself starts: no EXIF before it
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2; // markers without a length
      continue;
    }
    const len = view.getUint16(p + 2, false);
    if (len < 2) return null;
    if (marker === 0xe1 && p + 10 <= bytes.length && bytes[p + 4] === 0x45 && bytes[p + 5] === 0x78 && bytes[p + 6] === 0x69 && bytes[p + 7] === 0x66 && bytes[p + 8] === 0 && bytes[p + 9] === 0) {
      const tiff = p + 10;
      const segEnd = Math.min(bytes.length, p + 2 + len);
      return fromTiff(new DataView(bytes.buffer, bytes.byteOffset, segEnd), tiff);
    }
    p += 2 + len;
  }
  return null;
}

function fromTiff(view: DataView, tiff: number): ExifStamp | null {
  if (tiff + 8 > view.byteLength) return null;
  const order = view.getUint16(tiff, false);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  if (view.getUint16(tiff + 2, little) !== 42) return null;
  const ifd0 = view.getUint32(tiff + 4, little);
  // the Exif directory is pointed to by a tag of the first directory (a LONG value)
  const entries = ifd0 + 2 <= view.byteLength - tiff ? view.getUint16(tiff + ifd0, little) : 0;
  let exifAt = -1;
  for (let i = 0; i < entries; i++) {
    const e = tiff + ifd0 + 2 + i * 12;
    if (e + 12 > view.byteLength) break;
    if (view.getUint16(e, little) === TAG_EXIF_IFD) exifAt = view.getUint32(e + 8, little);
  }
  if (exifAt < 0) return null;
  const tags = readAscii(view, tiff, exifAt, little, [TAG_DATE_ORIGINAL, TAG_DATE_DIGITIZED]);
  if (!tags) return null;
  for (const tag of [TAG_DATE_ORIGINAL, TAG_DATE_DIGITIZED]) {
    const hit = tags.find((x) => x.tag === tag);
    const stamp = hit ? parseExifText(hit.text) : null;
    if (stamp) return stamp;
  }
  return null;
}

/** An EXIF stamp as a time (ms) on the clock of this device's time zone, or null when it is a date that cannot exist or lies in the future. */
export function stampToMs(s: ExifStamp, now: number = Date.now()): number | null {
  const date = new Date(s.y, s.mo - 1, s.d, s.h, s.mi, Math.min(s.s, 59));
  const ms = date.getTime();
  if (!Number.isFinite(ms) || date.getMonth() !== s.mo - 1 || date.getDate() !== s.d) return null;
  // a camera set to the wrong year is not a date to trust either: nothing is taken in the future (a day of slack for zones)
  return ms > now + 86_400_000 ? null : ms;
}

/** The bytes at the start of a file. */
async function head(source: Blob): Promise<Uint8Array> {
  const part = source.slice(0, HEAD_BYTES);
  if (typeof part.arrayBuffer === 'function') return new Uint8Array(await part.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(part);
  });
}

/** When this picture was taken (ms), or null when the file says nothing about it. Never throws. */
export async function readExifDate(source: Blob, now: number = Date.now()): Promise<number | null> {
  try {
    const stamp = parseExifDate(await head(source));
    return stamp ? stampToMs(stamp, now) : null;
  } catch {
    return null;
  }
}

/* ------------------------------ the camera (for the photo sorter) ------------------------------ */

const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;

/** Where the TIFF block of a JPEG's EXIF segment starts (and the segment's end), or null. */
function tiffOf(bytes: Uint8Array): { view: DataView; tiff: number } | null {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) return null;
    let marker = bytes[p + 1]!;
    while (marker === 0xff && p + 2 < bytes.length) {
      p++;
      marker = bytes[p + 1]!;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    const len = view.getUint16(p + 2, false);
    if (len < 2) return null;
    if (marker === 0xe1 && p + 10 <= bytes.length && bytes[p + 4] === 0x45 && bytes[p + 5] === 0x78 && bytes[p + 6] === 0x69 && bytes[p + 7] === 0x66 && bytes[p + 8] === 0 && bytes[p + 9] === 0) {
      return { view: new DataView(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, p + 2 + len)), tiff: p + 10 };
    }
    p += 2 + len;
  }
  return null;
}

/**
 * Did a CAMERA make this picture? True when the file names its maker or model (a phone, a DSLR, an intraoral camera); false for a JPEG whose EXIF names none;
 * null when the file says nothing (a PNG, a screenshot, a scanner's export, a picture a chat app stripped). Only a clue for the sorter: a 3D scan exported from
 * the scanner's software never has a camera; a WhatsApp photo has lost it too, so "no camera" alone never decides anything.
 */
export function parseExifCamera(bytes: Uint8Array): boolean | null {
  const found = tiffOf(bytes);
  if (!found) return null;
  const { view, tiff } = found;
  if (tiff + 8 > view.byteLength) return null;
  const order = view.getUint16(tiff, false);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  if (view.getUint16(tiff + 2, little) !== 42) return null;
  const tags = readAscii(view, tiff, view.getUint32(tiff + 4, little), little, [TAG_MAKE, TAG_MODEL]);
  if (!tags) return false;
  return tags.some((t) => t.text.trim().length > 0);
}

/** Whether a camera made this picture (see `parseExifCamera`). Never throws. */
export async function readExifCamera(source: Blob): Promise<boolean | null> {
  try {
    return parseExifCamera(await head(source));
  } catch {
    return null;
  }
}
