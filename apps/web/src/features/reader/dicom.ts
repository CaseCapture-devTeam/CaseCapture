/**
 * Patient tags of a DICOM file (the header only: no pixel data is read). A small hand-written parser, so no DICOM library has to be
 * shipped to every phone for six fields.
 *
 * File layout: 128 bytes of preamble, "DICM", the file meta group 0002 (always explicit VR, little endian) which names the transfer
 * syntax, then the data set (implicit or explicit VR, little endian, by that transfer syntax). Elements are in ascending tag order, so
 * everything we want (charset 0008,0005; study date 0008,0020; patient group 0010) is before the image data and we stop after group 0010.
 *
 * Not handled, and answered with null: not DICOM, big-endian transfer syntax, deflated data set. Only the first 2 MB are looked at.
 */
import type { DicomPatientTags } from './types';

const MAX_BYTES = 2 * 1024 * 1024;
const IMPLICIT_LE = '1.2.840.10008.1.2';
const EXPLICIT_BE = '1.2.840.10008.1.2.2';
const DEFLATED = '1.2.840.10008.1.2.1.99';

/** VRs whose explicit-VR header is 2 reserved bytes + a 4-byte length (all others: a 2-byte length). */
const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
const UNDEFINED = 0xffffffff;

class Stop extends Error {}

const ascii = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
};

/** TextDecoder label for a DICOM "Specific Character Set" value (first value only; escape-switching sets fall back to latin1). */
function decoderLabel(charset: string | undefined): string {
  const first = (charset ?? '').split('\\')[0].trim().toUpperCase();
  switch (first) {
    case 'ISO_IR 192':
      return 'utf-8';
    case 'ISO_IR 100':
    case 'ISO 2022 IR 100':
      return 'latin1';
    case 'ISO_IR 127':
    case 'ISO 2022 IR 127':
      return 'iso-8859-6';
    case 'ISO_IR 101':
      return 'iso-8859-2';
    case 'ISO_IR 144':
      return 'iso-8859-5';
    case 'ISO_IR 138':
      return 'iso-8859-8';
    case 'ISO_IR 148':
      return 'windows-1254';
    case 'GB18030':
      return 'gb18030';
    case 'GBK':
      return 'gbk';
    default:
      return 'utf-8'; // plain ASCII (and anything unknown) reads the same as UTF-8 for its ASCII part
  }
}

function decode(bytes: Uint8Array, label: string): string {
  let text: string;
  try {
    text = new TextDecoder(label, { fatal: false }).decode(bytes);
  } catch {
    text = ascii(bytes);
  }
  // values are padded with a space (or a NUL for UIDs)
  return text.replace(/[\0 ]+$/g, '').replace(/^\0+/, '');
}

/** "20240131" or "2024.01.31" -> "2024-01-31"; anything else -> undefined. */
function isoDate(v: string): string | undefined {
  const m = /^(\d{4})\.?(\d{2})\.?(\d{2})$/.exec(v.trim());
  if (!m) return undefined;
  const [, y, mo, d] = m;
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return undefined;
  return `${y}-${mo}-${d}`;
}

/** DICOM person name "DOE^JOHN^M^DR^JR" (first group before '=') -> "John M Doe" display order is kept as stored, only reordered. */
function displayName(pn: string): string {
  const group = pn.split('=')[0];
  const [family, given, middle] = group.split('^').map((p) => p.trim());
  return [given, middle, family].filter(Boolean).join(' ');
}

function ageYears(age: string): number | undefined {
  const m = /^(\d{1,3})([DWMY])$/.exec(age.trim().toUpperCase());
  if (!m) return undefined;
  return m[2] === 'Y' ? parseInt(m[1], 10) : 0;
}

export function readDicomTags(buf: ArrayBuffer): DicomPatientTags | null {
  const len = Math.min(buf.byteLength, MAX_BYTES);
  if (len < 140) return null;
  const view = new DataView(buf, 0, len);
  const bytes = new Uint8Array(buf, 0, len);
  if (ascii(bytes.subarray(128, 132)) !== 'DICM') return null;

  let pos = 132;
  const need = (n: number) => {
    if (pos + n > len) throw new Stop();
  };
  const u16 = (p: number) => {
    if (p + 2 > len) throw new Stop();
    return view.getUint16(p, true);
  };
  const u32 = (p: number) => {
    if (p + 4 > len) throw new Stop();
    return view.getUint32(p, true);
  };

  interface Header {
    group: number;
    element: number;
    vr: string;
    length: number;
    /** Where the value starts. */
    value: number;
  }

  /** Item / delimiter tags (FFFE,xxxx) are always implicit: tag + 4-byte length. */
  function header(explicit: boolean): Header {
    need(8);
    const group = u16(pos);
    const element = u16(pos + 2);
    if (group === 0xfffe || !explicit) return { group, element, vr: '', length: u32(pos + 4), value: pos + 8 };
    const vr = ascii(bytes.subarray(pos + 4, pos + 6));
    if (LONG_VR.has(vr)) return { group, element, vr, length: u32(pos + 8), value: pos + 12 };
    return { group, element, vr, length: u16(pos + 6), value: pos + 8 };
  }

  /** Skip a sequence of undefined length: its items (themselves of defined or undefined length) up to the sequence delimiter. */
  function skipSequence(explicit: boolean): void {
    for (;;) {
      const h = header(explicit); // item and delimiter tags (FFFE,xxxx) are implicit-style whatever the data set uses
      if (h.group !== 0xfffe) throw new Stop(); // not what a sequence holds: the file is damaged
      if (h.element === 0xe0dd) {
        pos = h.value;
        return;
      }
      if (h.element !== 0xe000) throw new Stop();
      pos = h.value;
      if (h.length !== UNDEFINED) {
        need(h.length);
        pos += h.length;
      } else skipItem(explicit);
    }
  }

  /** Skip the elements of an undefined-length item up to its delimiter (E00D). */
  function skipItem(explicit: boolean): void {
    for (;;) {
      const h = header(explicit);
      if (h.group === 0xfffe && h.element === 0xe00d) {
        pos = h.value;
        return;
      }
      pos = h.value;
      if (h.length === UNDEFINED) {
        // a nested sequence (explicit 'SQ', or implicit VR: any element of undefined length is one)
        skipSequence(explicit && h.vr !== 'UN');
      } else {
        need(h.length);
        pos += h.length;
      }
    }
  }

  const tags: DicomPatientTags = {};
  let found = false;
  try {
    // --- file meta group (explicit VR little endian) ---
    let syntax = '';
    while (pos + 8 <= len && u16(pos) === 0x0002) {
      const h = header(true);
      if (h.length === UNDEFINED) throw new Stop();
      need(h.length + (h.value - pos));
      if (h.element === 0x0010) syntax = decode(bytes.subarray(h.value, h.value + h.length), 'utf-8');
      pos = h.value + h.length;
    }
    if (syntax === EXPLICIT_BE || syntax === DEFLATED) return null;
    const explicit = syntax !== IMPLICIT_LE;

    // --- data set ---
    let label = 'utf-8';
    let charset: string | undefined;
    const text = (h: Header) => decode(bytes.subarray(h.value, h.value + h.length), label);
    while (pos + 8 <= len) {
      const h = header(explicit);
      if (h.group > 0x0010) break;
      if (h.group === 0xfffe) throw new Stop(); // stray item tag at the top level
      if (h.length === UNDEFINED) {
        pos = h.value;
        skipSequence(explicit && h.vr !== 'UN');
        continue;
      }
      need(h.length + (h.value - pos));
      const key = (h.group << 16) | h.element;
      if (key === 0x00080005) {
        charset = decode(bytes.subarray(h.value, h.value + h.length), 'latin1');
        label = decoderLabel(charset);
        if (charset) tags.charset = charset;
      } else if (key === 0x00080020) {
        const d = isoDate(text(h));
        if (d) {
          tags.studyDate = d;
          found = true;
        }
      } else if (key === 0x00100010) {
        const raw = text(h);
        if (raw) {
          tags.nameRaw = raw;
          const shown = displayName(raw);
          if (shown) tags.name = shown;
          found = true;
        }
      } else if (key === 0x00100020) {
        const v = text(h).trim();
        if (v) {
          tags.id = v;
          found = true;
        }
      } else if (key === 0x00100030) {
        const d = isoDate(text(h));
        if (d) {
          tags.birthDate = d;
          found = true;
        }
      } else if (key === 0x00100040) {
        const v = text(h).trim().toUpperCase();
        if (v) {
          tags.sex = v.slice(0, 1);
          found = true;
        }
      } else if (key === 0x00101010) {
        const v = text(h).trim().toUpperCase();
        if (v) {
          tags.age = v;
          const y = ageYears(v);
          if (y !== undefined) tags.ageYears = y;
          found = true;
        }
      }
      pos = h.value + h.length;
    }
  } catch (e) {
    if (!(e instanceof Stop) && !(e instanceof RangeError)) throw e;
    // truncated or damaged: keep what was read before that point
  }
  return found ? tags : null;
}
