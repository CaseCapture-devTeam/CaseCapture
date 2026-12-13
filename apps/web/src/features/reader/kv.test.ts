import { describe, expect, it } from 'vitest';
import { PATIENT_LABEL_SPECS, patientValidators } from '../photos/ocrParse';
import { createLabelMatcher, extractKeyValues, labelDistance, normLabel, splitGlued, type KvResult } from './kv';
import type { Word } from './types';

const now = new Date('2026-10-03T00:00:00Z');
const H = 24;

/** One word box; the width follows the number of characters. */
function w(text: string, x: number, y: number, conf = 92, h = H): Word {
  return { text, conf, x0: x, y0: y, x1: x + Math.max(8, text.length * h * 0.55), y1: y + h };
}

/** A left-to-right line of words starting at x (words split on blanks, gap of half a character height). */
function ltr(y: number, x: number, text: string, conf = 92, h = H): Word[] {
  const out: Word[] = [];
  let cx = x;
  for (const t of text.split(' ').filter(Boolean)) {
    const word = w(t, cx, y, conf, h);
    out.push(word);
    cx = word.x1 + h * 0.5;
  }
  return out;
}

/** A right-to-left line: the first word is the rightmost one, ending at xRight. */
function rtl(y: number, xRight: number, text: string, conf = 92, h = H): Word[] {
  const out: Word[] = [];
  let cx = xRight;
  for (const t of text.split(' ').filter(Boolean)) {
    const width = Math.max(8, t.length * h * 0.55);
    out.push({ text: t, conf, x0: cx - width, y0: y, x1: cx, y1: y + h });
    cx -= width + h * 0.5;
  }
  return out;
}

const run = (words: Word[]): KvResult => extractKeyValues(words, { labels: PATIENT_LABEL_SPECS, validators: patientValidators({ now }) });

const values = (r: KvResult) => Object.fromEntries(Object.entries(r.best).map(([k, c]) => [k, c.value]));

describe('label matching', () => {
  const match = createLabelMatcher(PATIENT_LABEL_SPECS);
  it('exact, spaced and glued labels', () => {
    expect(match('Date of Birth')?.field).toBe('dob');
    expect(match('DateofBirth')?.field).toBe('dob');
    expect(match('D.O.B')?.field).toBe('dob');
    expect(match('Patient ID')?.field).toBe('fileNo');
    expect(match('Patient')?.field).toBe('name');
    expect(match('Born')?.field).toBe('dob');
    expect(match('تاريخ الميلاد')?.field).toBe('dob');
    expect(match('اسم المريض')?.field).toBe('name');
  });
  it('tolerates reading slips in longer labels, not in short ones', () => {
    expect(match('Pat1ent Narne')?.field).toBe('name');
    expect(match('Birtn Date')?.field).toBe('dob');
    expect(match('Gendar')?.field).toBe('gender');
    expect(match('lD')?.field).toBe('fileNo'); // look-alike letters are cheap
    expect(match('Aqe')).toBeNull(); // too short to guess
    expect(match('Smith')).toBeNull();
    expect(match('John')).toBeNull();
  });
  it('the distance counts look-alikes as a fraction', () => {
    expect(labelDistance('dob', 'd0b')).toBeCloseTo(0.4);
    expect(labelDistance('name', 'game')).toBe(1);
    expect(normLabel('Pat. ID:')).toBe('patid');
    expect(normLabel('الأسم')).toBe(normLabel('الاسم'));
  });
  it('cuts "Name:John" at the colon', () => {
    const out = splitGlued([w('Name:John', 10, 10), w('10:22', 200, 10)]);
    expect(out.map((x) => x.text)).toEqual(['Name:', 'John', '10:22']);
    expect(out[0].x1).toBeLessThanOrEqual(out[1].x0 + 0.01);
  });
});

describe('extractKeyValues: arrangements', () => {
  it('label and value on one row', () => {
    const r = run([...ltr(40, 40, 'Name: John A Smith'), ...ltr(80, 40, 'DOB: 12-03-1985'), ...ltr(120, 40, 'Sex: Male'), ...ltr(160, 40, 'ID: 55012')]);
    expect(values(r)).toEqual({ name: 'John A Smith', dob: '12-03-1985', gender: 'Male', fileNo: '55012' });
    expect(r.best.name.relation).toBe('row');
    expect(r.best.name.score).toBeGreaterThan(80);
  });

  it('several labels along one row, values stop at the next label', () => {
    const r = run(ltr(40, 40, 'Patient: KIM MIN JUN Born: 21.07.1992 M'));
    expect(values(r)).toMatchObject({ name: 'Kim Min Jun', dob: '21-07-1992' });
  });

  it('value on the row below the label', () => {
    const r = run([...ltr(40, 40, 'Patient Name:'), ...ltr(76, 40, 'Hala Mostafa'), ...ltr(130, 40, 'DOB:'), ...ltr(166, 40, '1980-01-31')]);
    expect(values(r)).toMatchObject({ name: 'Hala Mostafa', dob: '31-01-1980' });
    expect(r.best.name.relation).toBe('below');
  });

  it('label column and value column (values far to the right)', () => {
    const labels = ['Patient Name', 'Birth Date', 'Gender', 'Patient ID'];
    const vals = ['Jane Doe', '19-05-2001', 'Female', 'A-77421'];
    const words = labels.flatMap((l, i) => ltr(60 + i * 40, 1010, l)).concat(vals.flatMap((v, i) => ltr(60 + i * 40, 1300, v)));
    const r = run(words);
    expect(values(r)).toEqual({ name: 'Jane Doe', dob: '19-05-2001', gender: 'Female', fileNo: 'A-77421' });
  });

  it('a missing value in a label column stays missing (it does not borrow the next line)', () => {
    const labels = ['Name', 'Sex', 'ID', 'Age'];
    const vals = ['John Smith', '', '55012', '40Y'];
    const words = labels.flatMap((l, i) => ltr(60 + i * 40, 100, l)).concat(vals.flatMap((v, i) => (v ? ltr(60 + i * 40, 420, v) : [])));
    const r = run(words);
    expect(r.best.gender).toBeUndefined();
    expect(values(r)).toMatchObject({ name: 'John Smith', fileNo: '55012', age: '40 Y' });
  });

  it('a label column whose line the reader cut into two rows (value a little lower)', () => {
    const words = [
      ...ltr(60, 100, 'Name'),
      ...ltr(100, 100, 'DOB'),
      ...ltr(140, 100, 'Sex'),
      ...ltr(72, 400, 'John Smith'),
      ...ltr(112, 400, '12/03/1985'),
      ...ltr(152, 400, 'M'),
    ];
    const r = run(words);
    expect(values(r)).toMatchObject({ name: 'John Smith', dob: '12-03-1985', gender: 'Male' });
  });

  it('header row with the values in the row beneath', () => {
    const words = [
      ...ltr(40, 40, 'Name'),
      ...ltr(40, 360, 'DOB'),
      ...ltr(40, 560, 'Sex'),
      ...ltr(40, 700, 'ID'),
      ...ltr(80, 40, 'Omar Hassan'),
      ...ltr(80, 360, '03/02/1990'),
      ...ltr(80, 560, 'Male'),
      ...ltr(80, 700, 'R-4471'),
    ];
    const r = run(words);
    expect(values(r)).toMatchObject({ name: 'Omar Hassan', dob: '03-02-1990', gender: 'Male', fileNo: 'R-4471' });
    expect(r.best.name.relation).toBe('header');
  });

  it('header row with centre-aligned values wider than their labels', () => {
    const lab = (t: string, cxm: number) => ltr(40, cxm - (t.length * H * 0.55) / 2, t);
    const val = (t: string, cxm: number) => ltr(80, cxm - (t.length * H * 0.55 + (t.split(' ').length - 1) * H * 0.5) / 2, t);
    const r = run([...lab('Name', 200), ...lab('Age', 560), ...lab('Sex', 760), ...val('Alexander Montgomery', 200), ...val('34 Y', 560), ...val('Male', 760)]);
    expect(values(r)).toMatchObject({ name: 'Alexander Montgomery', age: '34 Y', gender: 'Male' });
  });

  it('Arabic labels with the values on the LEFT of each label', () => {
    const r = run([
      ...rtl(40, 1500, 'الاسم: أحمد محمد علي'),
      ...rtl(84, 1500, 'تاريخ الميلاد: 15/03/1990'),
      ...rtl(128, 1500, 'الجنس: ذكر'),
      ...rtl(172, 1500, 'رقم الملف: 4471'),
    ]);
    expect(values(r)).toEqual({ name: 'أحمد محمد علي', dob: '15-03-1990', gender: 'Male', fileNo: '4471' });
  });

  it('mixed Arabic and English: a Latin name left of an Arabic label, an Arabic name right of a Latin label', () => {
    const r = run([...ltr(40, 600, 'Mona Hassan'), ...rtl(40, 1500, 'الاسم:'), ...ltr(300, 700, 'Name:'), ...rtl(300, 1500, 'سارة خالد')]);
    expect(r.byField.name.map((c) => c.value)).toContain('Mona Hassan');
    expect(r.byField.name.map((c) => c.value)).toContain('سارة خالد');
  });

  it('a clinic and doctor line above the patient is not the patient', () => {
    const r = run([
      ...ltr(30, 40, 'Dr. Ahmed Hassan'),
      ...ltr(30, 700, 'Smile Dental Clinic'),
      ...ltr(80, 40, 'Referring Doctor Name: Dr. Samir Ali'),
      ...ltr(130, 40, 'Patient Name: Omar Tarek'),
      ...ltr(170, 40, 'Clinic Name: Smile Dental Clinic'),
    ]);
    expect(r.best.name.value).toBe('Omar Tarek');
    expect(r.byField.name).toHaveLength(1);
  });

  it('two patients on one page: the clash is flagged, never silently resolved', () => {
    const r = run([...ltr(40, 40, 'Name: John Smith'), ...ltr(80, 40, 'DOB: 12-03-1985'), ...ltr(300, 40, 'Name: Peter Jones'), ...ltr(340, 40, 'DOB: 01-02-1970')]);
    expect(r.best.name.flags).toContain('conflict');
    expect(r.byField.name.map((c) => c.value).sort()).toEqual(['John Smith', 'Peter Jones']);
    expect(r.best.dob.flags).toContain('conflict');
  });

  it('missing values: labels with nothing next to them give nothing', () => {
    const r = run([...ltr(40, 40, 'Name:'), ...ltr(80, 40, 'DOB:'), ...ltr(120, 40, 'Sex: F')]);
    expect(Object.keys(r.best)).toEqual(['gender']);
  });

  it('fuzzy labels and low reader confidence lower the score', () => {
    const clean = run(ltr(40, 40, 'Name: John Smith', 95));
    const slipped = run(ltr(40, 40, 'Narne: John Smith', 95));
    const weak = run(ltr(40, 40, 'Name: John Smith', 50));
    expect(slipped.best.name.value).toBe('John Smith');
    expect(slipped.best.name.score).toBeLessThan(clean.best.name.score);
    expect(weak.best.name.score).toBeLessThan(clean.best.name.score - 30);
  });

  it('glued label and value ("Sex:M", "DOB:12/03/1985")', () => {
    const r = run([...ltr(40, 40, 'DOB:12/03/1985'), ...ltr(80, 40, 'Sex:M')]);
    expect(values(r)).toEqual({ dob: '12-03-1985', gender: 'Male' });
  });

  it('a date is not taken as a file number, and one value is used by one field only', () => {
    const r = run(ltr(40, 40, 'ID: 55012 DOB: 12-03-1985 Age: 40Y'));
    expect(values(r)).toEqual({ fileNo: '55012', dob: '12-03-1985', age: '40 Y' });
  });

  it('keeps the other reading of an ambiguous date as an alternative', () => {
    const r = run(ltr(40, 40, 'DOB: 03/04/1990'));
    expect(r.best.dob.value).toBe('03-04-1990');
    expect(r.best.dob.flags).toContain('ambiguous-date');
    expect(r.best.dob.alt).toEqual(['04-03-1990']);
  });

  it('works on a slightly tilted page', () => {
    const tilt = (ws: Word[], slope: number) => ws.map((x) => ({ ...x, y0: x.y0 + slope * x.x0, y1: x.y1 + slope * x.x0 }));
    const r = run(tilt([...ltr(40, 40, 'Name: John Smith Sex: Male'), ...ltr(84, 40, 'DOB: 12-03-1985 ID: 55012'), ...ltr(128, 40, 'Age: 40Y')], 0.02));
    expect(values(r)).toMatchObject({ name: 'John Smith', gender: 'Male', dob: '12-03-1985', fileNo: '55012', age: '40 Y' });
  });

  it('empty input', () => {
    expect(run([]).best).toEqual({});
  });
});
