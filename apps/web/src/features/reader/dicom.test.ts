import { describe, expect, it } from 'vitest';
import { readDicomTags } from './dicom';

// ---- a tiny DICOM writer for the tests --------------------------------------------------------------------------------------
const enc = new TextEncoder();
const LONG = new Set(['OB', 'OW', 'SQ', 'UN', 'UT']);
const bytesOf = (v: string | Uint8Array): Uint8Array => (typeof v === 'string' ? enc.encode(v) : v);
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const u16 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255]);
const u32 = (n: number) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
const tag = (g: number, e: number) => cat(u16(g), u16(e));
const even = (b: Uint8Array, pad = 0x20) => (b.length % 2 ? cat(b, new Uint8Array([pad])) : b);

const explicitEl = (g: number, e: number, vr: string, v: string | Uint8Array) => {
  const b = even(bytesOf(v), vr === 'UI' ? 0 : 0x20);
  return LONG.has(vr) ? cat(tag(g, e), enc.encode(vr), u16(0), u32(b.length), b) : cat(tag(g, e), enc.encode(vr), u16(b.length), b);
};
const implicitEl = (g: number, e: number, v: string | Uint8Array) => {
  const b = even(bytesOf(v));
  return cat(tag(g, e), u32(b.length), b);
};
const ITEM = tag(0xfffe, 0xe000);
const ITEM_END = cat(tag(0xfffe, 0xe00d), u32(0));
const SEQ_END = cat(tag(0xfffe, 0xe0dd), u32(0));
const UNDEF = u32(0xffffffff);

const EXPLICIT = '1.2.840.10008.1.2.1';
const IMPLICIT = '1.2.840.10008.1.2';
const BIG_ENDIAN = '1.2.840.10008.1.2.2';
const DEFLATED = '1.2.840.10008.1.2.1.99';

function file(syntax: string | null, body: Uint8Array, opts: { preamble?: boolean } = {}): ArrayBuffer {
  const meta = syntax === null ? new Uint8Array(0) : explicitEl(2, 0x10, 'UI', syntax);
  const head = opts.preamble === false ? new Uint8Array(0) : cat(new Uint8Array(128), enc.encode('DICM'));
  const all = cat(head, explicitEl(2, 0, 'UL', u32(meta.length)), meta, body);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer;
}

type El = (g: number, e: number, vr: string, v: string | Uint8Array) => Uint8Array;
/** The same data set elements written explicit or implicit. */
const writer = (explicit: boolean): El => (g, e, vr, v) => (explicit ? explicitEl(g, e, vr, v) : implicitEl(g, e, v));

function patientBody(w: El, name: string | Uint8Array = 'DOE^JOHN^M'): Uint8Array {
  return cat(
    w(0x0008, 0x0020, 'DA', '20240131'),
    w(0x0010, 0x0010, 'PN', name),
    w(0x0010, 0x0020, 'LO', 'P-1042'),
    w(0x0010, 0x0030, 'DA', '19900312'),
    w(0x0010, 0x0040, 'CS', 'M'),
    w(0x0010, 0x1010, 'AS', '035Y'),
  );
}

/** Arabic text in ISO 8859-6. */
function iso88596(s: string): Uint8Array {
  return Uint8Array.from([...s].map((ch) => {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x621 && cp <= 0x63a) return cp - 0x621 + 0xc1;
    if (cp >= 0x641 && cp <= 0x652) return cp - 0x641 + 0xe1;
    return cp;
  }));
}

describe('readDicomTags', () => {
  const expected = { name: 'JOHN M DOE', nameRaw: 'DOE^JOHN^M', id: 'P-1042', birthDate: '1990-03-12', sex: 'M', age: '035Y', ageYears: 35, studyDate: '2024-01-31' };

  it('reads the patient tags of an explicit VR little endian file', () => {
    expect(readDicomTags(file(EXPLICIT, patientBody(writer(true))))).toEqual(expected);
  });

  it('reads an implicit VR little endian file', () => {
    expect(readDicomTags(file(IMPLICIT, patientBody(writer(false))))).toEqual(expected);
  });

  it('treats a file with no transfer syntax as explicit', () => {
    expect(readDicomTags(file(null, patientBody(writer(true))))).toEqual(expected);
  });

  it('skips an undefined-length sequence (with nested items and a nested sequence) that comes before group 0010', () => {
    for (const explicit of [true, false]) {
      const w = writer(explicit);
      const seqHeader = explicit ? cat(tag(0x0008, 0x1032), enc.encode('SQ'), u16(0), UNDEF) : cat(tag(0x0008, 0x1032), UNDEF);
      const nestedHeader = explicit ? cat(tag(0x0040, 0x0260), enc.encode('SQ'), u16(0), UNDEF) : cat(tag(0x0040, 0x0260), UNDEF);
      const nested = cat(nestedHeader, ITEM, UNDEF, w(0x0008, 0x0100, 'SH', 'XYZ'), ITEM_END, SEQ_END);
      const sequence = cat(
        seqHeader,
        ITEM, UNDEF, w(0x0008, 0x0100, 'SH', 'ABC'), w(0x0010, 0x0010, 'PN', 'DECOY^NAME'), nested, ITEM_END, // decoy patient name INSIDE the sequence
        ITEM, u32(10), w(0x0008, 0x0104, 'LO', 'ab'), // an item of defined length
        SEQ_END,
      );
      const body = cat(w(0x0008, 0x0005, 'CS', 'ISO_IR 100'), sequence, patientBody(w));
      expect(readDicomTags(file(explicit ? EXPLICIT : IMPLICIT, body))).toMatchObject({ ...expected, charset: 'ISO_IR 100' });
    }
  });

  it('skips a defined-length sequence and an unknown-VR (UN) undefined-length element', () => {
    const w = writer(true);
    const defined = cat(tag(0x0008, 0x1111), enc.encode('SQ'), u16(0), u32(20), ITEM, u32(12), w(0x0008, 0x0100, 'SH', 'ABCD'));
    const unknown = cat(tag(0x0009, 0x1001), enc.encode('UN'), u16(0), UNDEF, ITEM, UNDEF, ITEM_END, SEQ_END);
    expect(readDicomTags(file(EXPLICIT, cat(defined, unknown, patientBody(w))))).toEqual(expected);
  });

  it('decodes names in UTF-8, latin1 and ISO 8859-6 (Arabic)', () => {
    const w = writer(true);
    const utf8 = readDicomTags(file(EXPLICIT, cat(w(8, 5, 'CS', 'ISO_IR 192'), patientBody(w, 'عبدالله^محمد'))));
    expect(utf8?.name).toBe('محمد عبدالله');
    expect(utf8?.charset).toBe('ISO_IR 192');

    const latin = readDicomTags(file(EXPLICIT, cat(w(8, 5, 'CS', 'ISO_IR 100'), patientBody(w, Uint8Array.from([0x4d, 0xdc, 0x4c, 0x4c, 0x45, 0x52, 0x5e, 0x4a, 0xd6, 0x52, 0x47])))));
    expect(latin?.nameRaw).toBe('MÜLLER^JÖRG');
    expect(latin?.name).toBe('JÖRG MÜLLER');

    const arabic = readDicomTags(file(EXPLICIT, cat(w(8, 5, 'CS', 'ISO_IR 127'), patientBody(w, iso88596('أحمد^محمد')))));
    expect(arabic?.nameRaw).toBe('أحمد^محمد');
    expect(arabic?.name).toBe('محمد أحمد');
  });

  it('keeps only the first name group when a person name has several (alphabetic=ideographic)', () => {
    const w = writer(true);
    expect(readDicomTags(file(EXPLICIT, patientBody(w, 'Yamada^Tarou=山田^太郎')))?.name).toBe('Tarou Yamada');
  });

  it('works out whole years from the age', () => {
    const w = writer(true);
    const age = (a: string) => readDicomTags(file(EXPLICIT, cat(w(0x0010, 0x0010, 'PN', 'A^B'), w(0x0010, 0x1010, 'AS', a))));
    expect(age('018M')?.ageYears).toBe(0);
    expect(age('007Y')?.ageYears).toBe(7);
    expect(age('x')?.ageYears).toBeUndefined();
    expect(age('x')?.age).toBe('X');
  });

  it('ignores impossible dates and empty (anonymised) values', () => {
    const w = writer(true);
    const odd = readDicomTags(file(EXPLICIT, cat(w(0x0010, 0x0010, 'PN', 'A^B'), w(0x0010, 0x0030, 'DA', '19901332'))));
    expect(odd?.birthDate).toBeUndefined();
    expect(readDicomTags(file(EXPLICIT, cat(w(0x0010, 0x0010, 'PN', ''), w(0x0010, 0x0020, 'LO', ''), w(0x0010, 0x0040, 'CS', ''))))).toBeNull();
  });

  it('stops after group 0010 (nothing after it is read, not even broken data)', () => {
    const w = writer(true);
    const junk = cat(tag(0x0020, 0x000d), enc.encode('UI'), u16(0xffff)); // a length that runs past the end
    expect(readDicomTags(file(EXPLICIT, cat(patientBody(w), junk)))).toEqual(expected);
  });

  it('returns what was read before a truncation, and null when nothing was', () => {
    const w = writer(true);
    const full = new Uint8Array(file(EXPLICIT, patientBody(w)));
    const nameAt = full.findIndex((_, i) => full[i] === 0x44 && full[i + 1] === 0x4f && full[i + 2] === 0x45); // "DOE"
    const cut = full.slice(0, nameAt + 2).buffer;
    expect(readDicomTags(cut)).toEqual({ studyDate: '2024-01-31' });
    expect(readDicomTags(full.slice(0, 132 + 10).buffer)).toBeNull();
    expect(readDicomTags(full.slice(0, 140).buffer)).toBeNull();
  });

  it('answers null for a file that is not DICOM', () => {
    expect(readDicomTags(new ArrayBuffer(0))).toBeNull();
    expect(readDicomTags(new ArrayBuffer(300))).toBeNull(); // no DICM at 128
    expect(readDicomTags(enc.encode('%PDF-1.7 ...'.padEnd(400, ' ')).buffer as ArrayBuffer)).toBeNull();
    expect(readDicomTags(file(EXPLICIT, patientBody(writer(true)), { preamble: false }))).toBeNull();
    const noise = new Uint8Array(4096).map((_, i) => (i * 37) & 255);
    noise.set(enc.encode('DICM'), 128);
    expect(readDicomTags(noise.buffer)).toBeNull();
  });

  it('answers null for big-endian and deflated files', () => {
    expect(readDicomTags(file(BIG_ENDIAN, patientBody(writer(true))))).toBeNull();
    expect(readDicomTags(file(DEFLATED, patientBody(writer(true))))).toBeNull();
  });

  it('only looks at the first 2 MB', () => {
    const w = writer(true);
    const big = cat(explicitEl(0x0009, 0x1001, 'OB', new Uint8Array(3 * 1024 * 1024)), patientBody(w));
    expect(readDicomTags(file(EXPLICIT, big))).toBeNull();
  });
});
