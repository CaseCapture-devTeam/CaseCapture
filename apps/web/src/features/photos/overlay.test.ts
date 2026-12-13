import { describe, expect, it } from 'vitest';
import type { Word } from '../reader/types';
import { OVERLAY_CAP, readOverlay, type OverlayHit } from './overlay';

const now = new Date('2026-10-03T00:00:00Z');
const H = 24;

function ltr(y: number, x: number, text: string, conf = 92): Word[] {
  const out: Word[] = [];
  let cx = x;
  for (const t of text.split(' ').filter(Boolean)) {
    const width = Math.max(8, t.length * H * 0.55);
    out.push({ text: t, conf, x0: cx, y0: y, x1: cx + width, y1: y + H });
    cx += width + H * 0.5;
  }
  return out;
}

const read = (...lines: string[]): Record<string, OverlayHit> => {
  const words = lines.flatMap((l, i) => ltr(40 + i * 40, 40, l));
  const hits = readOverlay(words, { now });
  return Object.fromEntries(hits.map((h) => [h.field, h]));
};
const val = (r: Record<string, OverlayHit>) => Object.fromEntries(Object.entries(r).map(([k, h]) => [k, h.value]));

describe('readOverlay: machine stamps', () => {
  it('a DICOM-style combined line: name, middle initial, age with a leading zero, date without separators', () => {
    const r = read('DOE^JOHN M 035Y 19900312');
    expect(val(r)).toEqual({ name: 'John M Doe', age: '35 Y', dob: '12-03-1990' });
    expect(r.gender).toBeUndefined(); // the M is the middle initial
  });

  it('Family^Given^Middle, with trailing carets', () => {
    expect(val(read('DOE^JANE^A'))).toEqual({ name: 'Jane A Doe' });
    expect(val(read('MUELLER^ANNA^^^'))).toEqual({ name: 'Anna Mueller' });
  });

  it('the sex that follows the age is the sex', () => {
    expect(val(read('DOE^JOHN 035Y M'))).toMatchObject({ name: 'John Doe', age: '35 Y', gender: 'Male' });
  });

  it('M/35Y and F/12Y', () => {
    expect(val(read('M/35Y'))).toEqual({ gender: 'Male', age: '35 Y' });
    expect(val(read('F/12Y'))).toEqual({ gender: 'Female', age: '12 Y' });
    expect(val(read('035Y'))).toEqual({ age: '35 Y' });
  });

  it('YYYYMMDD is a birth date only inside a line that carries a name or an age', () => {
    expect(val(read('DOE^JOHN 19900312')).dob).toBe('12-03-1990');
    expect(read('Study 20240131').dob).toBeUndefined();
    expect(read('20240131').dob).toBeUndefined();
    expect(read('DOE^JOHN 035Y ID 20231105').dob).toBeUndefined();
  });

  it('"Surname, Given" in front of data', () => {
    const r = read('SMITH, ROBERT   ID: 77310   25/11/2008   Age 17');
    expect(r.name.value).toBe('Robert Smith');
  });

  it('a lone sex letter under a date line (a stacked stamp)', () => {
    const r = read('Anna Mueller 15/08/1978', 'F');
    expect(r.gender?.value).toBe('Female');
    expect(r.gender?.confidence).toBeLessThanOrEqual(55);
  });

  it('a lone letter elsewhere is not a sex', () => {
    expect(read('Anna Mueller', 'F', 'PAN').gender).toBeUndefined();
  });
});

describe('readOverlay: what is not a patient', () => {
  it('machine, settings and clinic lines give nothing', () => {
    expect(read('Planmeca ProMax')).toEqual({});
    expect(read('PAN 66 kV 8 mA 13.3 s')).toEqual({});
    expect(read('Smile Dental Clinic')).toEqual({});
    expect(read('Dr. Ahmed Hassan')).toEqual({});
    expect(read('Panoramic Image')).toEqual({});
  });

  it('a doctor line above the stamp is not the patient', () => {
    const r = read('Dr. Ahmed Hassan', 'Smile Dental Clinic', 'DOE^JOHN 035Y');
    expect(r.name.value).toBe('John Doe');
  });

  it('a recent date alone is the exposure date, an old one next to a name is the birth date', () => {
    expect(read('14.09.2025 10:20').dob).toBeUndefined();
    const r = read('Smith John 14.09.1971', '2025.09.14 10:20');
    expect(r.dob.value).toBe('14-09-1971');
  });

  it('real names that contain machine-like words are kept', () => {
    expect(read('Green, Peter   ID: 4412').name?.value).toBe('Peter Green');
  });
});

describe('readOverlay: confidence and boxes', () => {
  it('never more than the cap, always flagged unlabelled, even from perfect characters', () => {
    const r = readOverlay(ltr(40, 40, 'DOE^JOHN M 035Y 19900312', 100), { now });
    expect(r.length).toBeGreaterThanOrEqual(3);
    for (const h of r) {
      expect(h.confidence).toBeLessThanOrEqual(OVERLAY_CAP);
      expect(h.flags).toContain('unlabelled');
    }
  });

  it('gives the words each value was read from', () => {
    const words = ltr(40, 40, 'DOE^JOHN M 035Y 19900312');
    const r = readOverlay(words, { now });
    const name = r.find((h) => h.field === 'name')!;
    expect(name.words.map((w) => w.text)).toEqual(['DOE^JOHN', 'M']);
    expect(name.box.x0).toBe(words[0].x0);
    expect(name.box.x1).toBe(words[1].x1);
    expect(r.find((h) => h.field === 'dob')!.words.map((w) => w.text)).toEqual(['19900312']);
  });

  it('no words, no hits', () => {
    expect(readOverlay([], { now })).toEqual([]);
  });
});
