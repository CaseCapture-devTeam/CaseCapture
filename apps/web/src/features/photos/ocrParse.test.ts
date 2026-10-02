import { describe, expect, it } from 'vitest';
import { cleanName, isCompleteReading, isGoodEnough, mergeCandidates, parsePatient, parsePatientCandidates } from './ocrParse';
import type { OcrLine } from './ocrSession';

const now = new Date('2026-10-03T00:00:00Z');
const parse = (t: string, o: { dayFirst?: boolean } = {}) => parsePatient(t, { now, ...o });
const read = (t: string | OcrLine[]) => mergeCandidates(parsePatientCandidates(t, { now }));

describe('parsePatient: machine styles', () => {
  it('Planmeca: name line, id and date of birth next to the exposure date', () => {
    const p = parse('John Smith\nID 100234  12.03.1985\nPAN  66kV 8mA 13.3s\n2025.09.14 10:22\nPlanmeca ProMax');
    expect(p.name).toBe('John Smith');
    expect(p.fileNo).toBe('100234');
    expect(p.dob).toBe('12-03-1985');
  });

  it('Planmeca: labelled one-liner', () => {
    const p = parse('Patient: JOHN A SMITH  ID: 55012  DOB: 21.07.1992  Sex: M');
    expect(p).toMatchObject({ name: 'John A Smith', fileNo: '55012', dob: '21-07-1992', gender: 'Male' });
  });

  it('Carestream: "LAST, First (M)" with DOB and age', () => {
    const p = parse('SMITH, JOHN  (M)  DOB: 03/12/1985\nID: 5521   Age: 40Y');
    expect(p).toMatchObject({ name: 'John Smith', gender: 'Male', fileNo: '5521', age: '40 Y' });
    expect(p.dob).toBe('03-12-1985');
  });

  it('Vatech: labelled lines, ISO date', () => {
    const p = parse('Name: KIM MIN JUN\nGender: Male   DOB: 1992-07-21\nPatient ID: 20231105\nDate: 2024-11-05 14:30\nVATECH PaX-i3D');
    expect(p).toMatchObject({ name: 'Kim Min Jun', gender: 'Male', dob: '21-07-1992', fileNo: '20231105' });
  });

  it('Sirona / Dentsply: DICOM style Family^Given and dotted date', () => {
    const p = parse('Patient: Mueller^Anna\nDate of birth: 15.08.1978\nSex: F\nORTHOPHOS SL');
    expect(p).toMatchObject({ name: 'Anna Mueller', dob: '15-08-1978', gender: 'Female' });
  });

  it('generic DICOM overlay: PN and PID, trailing carets', () => {
    const p = parse('PN: DOE^JANE^^^\nPID: A-77421\nDOB: 19.05.2001\nSEX: F');
    expect(p).toMatchObject({ name: 'Jane Doe', fileNo: 'A-77421', dob: '19-05-2001', gender: 'Female' });
  });

  it('bare Last^First with no label at all', () => {
    expect(parse('SMITH^JOHN\n2025.01.20').name).toBe('John Smith');
  });

  it('old v1 style still works', () => {
    expect(parse('Name: Moaz Abd El Fattah   Gender: Male   DOB: 1990-02-03   Age: 35y')).toMatchObject({
      name: 'Moaz Abd El Fattah',
      gender: 'Male',
      dob: '03-02-1990',
      age: '35 Y',
    });
  });
});

describe('parsePatient: Arabic', () => {
  it('Arabic labels, Arabic name, Arabic-Indic digits', () => {
    const p = parse('الاسم: أحمد محمد علي\nتاريخ الميلاد: ١٥/٠٣/١٩٩٠\nالجنس: ذكر   العمر: ٣٤ سنة');
    expect(p).toMatchObject({ name: 'أحمد محمد علي', dob: '15-03-1990', gender: 'Male', age: '34 Y' });
  });

  it('اسم المريض and أنثى', () => {
    const p = parse('اسم المريض: سارة خالد\nالجنس: أنثى');
    expect(p).toMatchObject({ name: 'سارة خالد', gender: 'Female' });
  });

  it('Arabic labels around a Latin name', () => {
    expect(parse('الاسم: Mona Hassan  الجنس: أنثى').name).toBe('Mona Hassan');
  });

  it('Arabic month names', () => {
    expect(parse('تاريخ الميلاد: 5 مارس 1988').dob).toBe('05-03-1988');
  });
});

describe('names', () => {
  it('"LAST, First" and DICOM order are swapped, case is tidied', () => {
    expect(cleanName('SMITH, John')).toBe('John Smith');
    expect(cleanName('al sayed, ahmed')).toBe('Ahmed Al Sayed');
    expect(cleanName("O'NEIL^MARY^J")).toBe("Mary J O'Neil");
    expect(cleanName('Anne-Marie DUPONT')).toBe('Anne-Marie Dupont');
  });

  it('drops a glued sex letter and label words', () => {
    expect(parse('Name: John Smith M\nAge: 30').name).toBe('John Smith');
    expect(parse('Name: Sara Ali Sex Female').name).toBe('Sara Ali');
  });

  it('rejects machine names, clinic names and other people', () => {
    expect(parse('Name: Planmeca ProMax').name).toBeUndefined();
    expect(parse('Machine name: Vatech PaX-i3D').name).toBeUndefined();
    expect(parse('Clinic Name: Smile Dental Clinic').name).toBeUndefined();
    expect(parse('Referring Doctor Name: Dr. Ahmed Samir\nPatient Name: Omar Tarek').name).toBe('Omar Tarek');
    expect(parse('Name: 12/03/1990').name).toBeUndefined();
    expect(parse('Name: Carestream CS 8100').name).toBeUndefined();
  });

  it('does not take a title line as the patient', () => {
    expect(parse('Panoramic Image\n2025.01.20 10:22\nPlanmeca ProMax').name).toBeUndefined();
  });

  it('value on the line after the label', () => {
    expect(parse('Patient Name:\nHala Mostafa\nDOB: 1980-01-31').name).toBe('Hala Mostafa');
  });
});

describe('dates', () => {
  const dob = (t: string, o?: { dayFirst?: boolean }) => parse(t, o).dob;
  it('understands the common shapes', () => {
    expect(dob('DOB: 12/03/1990')).toBe('12-03-1990'); // ambiguous: day first
    expect(dob('DOB: 1990-03-12')).toBe('12-03-1990');
    expect(dob('DOB: 25.12.90')).toBe('25-12-1990');
    expect(dob('DOB: 12 Mar 1990')).toBe('12-03-1990');
    expect(dob('Date of birth 12-MAR-90')).toBe('12-03-1990');
    expect(dob('Birth date: March 5, 1975')).toBe('05-03-1975');
    expect(dob('DOB 2/9/2003')).toBe('02-09-2003');
  });

  it('the part above 12 decides the order', () => {
    expect(dob('DOB: 31/12/1999')).toBe('31-12-1999');
    expect(dob('DOB: 12/31/1999')).toBe('31-12-1999');
    expect(dob('DOB: 05/05/1990')).toBe('05-05-1990');
  });

  it('flags ambiguity, lowers its confidence, and honours the locale switch', () => {
    const amb = read('DOB: 03/04/1990');
    expect(amb.patient.dob).toBe('03-04-1990');
    expect(amb.flags.dob).toContain('ambiguous-date');
    const clear = read('DOB: 13/04/1990');
    expect(clear.flags.dob).toEqual([]);
    expect(clear.confidence.dob!).toBeGreaterThan(amb.confidence.dob!);
    expect(dob('DOB: 03/04/1990', { dayFirst: false })).toBe('04-03-1990');
  });

  it('two-digit years pick a sensible century', () => {
    expect(dob('DOB: 03.05.05')).toBe('03-05-2005');
    expect(dob('DOB: 03.05.45')).toBe('03-05-1945');
    expect(read('DOB: 15.05.05').flags.dob).toContain('two-digit-year');
  });

  it('rejects impossible and future dates', () => {
    expect(dob('DOB: 31/02/1990')).toBeUndefined();
    expect(dob('DOB: 12/03/2031')).toBeUndefined();
    expect(dob('DOB: 40/50/1990')).toBeUndefined();
  });

  it('fixes letters the reader confuses with digits inside a date', () => {
    expect(dob('DOB: l5/O3/1985')).toBe('15-03-1985');
  });

  it('an unlabelled date is the birth date only when it cannot be the exposure date', () => {
    expect(parse('Smith John\n14.09.2025 10:20').dob).toBeUndefined(); // one recent date: the exam
    expect(parse('Smith John 14.09.1971\n2025.09.14 10:20').dob).toBe('14-09-1971');
    const r = read('Smith John 14.09.1971\n2025.09.14 10:20');
    expect(r.flags.dob).toContain('unlabelled');
    expect(r.confidence.dob!).toBeLessThanOrEqual(60);
  });

  it('an exam date next to a label is never taken as birth date', () => {
    expect(parse('Study Date: 03.01.2024\nExposure time: 12 Feb 2021').dob).toBeUndefined();
  });
});

describe('age', () => {
  const age = (t: string) => parse(t).age;
  it('formats years and months', () => {
    expect(age('Age: 34Y')).toBe('34 Y');
    expect(age('Age: 34 yrs')).toBe('34 Y');
    expect(age('Age 034Y')).toBe('34 Y');
    expect(age('Age: 8Y 6M')).toBe('8 Y 6 M');
    expect(age('Age: 8 years and 6 months')).toBe('8 Y 6 M');
    expect(age('Age: 7 months')).toBe('7 M');
    expect(age('Age: 12')).toBe('12 Y');
    expect(age('العمر: 9 سنوات')).toBe('9 Y');
  });
  it('unlabelled ages need a year unit', () => {
    expect(age('John Smith 34Y M')).toBe('34 Y');
    expect(age('John Smith 45 yrs')).toBe('45 Y');
    expect(age('PAN 66kV 8mA 13 s')).toBeUndefined();
  });
  it('refuses nonsense', () => {
    expect(age('Age: 12/03/1990')).toBeUndefined();
    expect(age('Age: 250Y')).toBeUndefined();
  });
});

describe('sex', () => {
  it('labelled, unlabelled and Arabic', () => {
    expect(parse('Sex: F').gender).toBe('Female');
    expect(parse('Gender: Female').gender).toBe('Female');
    expect(parse('Sex:M').gender).toBe('Male');
    expect(parse('John Smith (M) 12.03.1985').gender).toBe('Male');
    expect(parse('Female 34Y').gender).toBe('Female');
    expect(parse('الجنس: ذكر').gender).toBe('Male');
  });
  it('ignores stray letters', () => {
    expect(parse('Sex: ?').gender).toBeUndefined();
    expect(parse('male chin').gender).toBe('Male'); // a bare word is accepted but only at low confidence
    expect(read('male chin').confidence.gender!).toBeLessThanOrEqual(70);
  });
});

describe('confidence and merging', () => {
  const line = (text: string, confidence: number): OcrLine => ({ text, confidence, words: text.split(' ').map((w) => ({ text: w, confidence })) });

  it('uses the reader confidence of the characters that make up the value', () => {
    const hi = read([line('Name: John Smith', 92)]);
    const lo = read([line('Name: Jhon Smyth', 41)]);
    expect(hi.confidence.name!).toBeGreaterThan(lo.confidence.name!);
  });

  it('per field the most confident pass wins, not the first', () => {
    const pass1 = parsePatientCandidates([line('Name: Jhon Smyth', 41), line('Age: 34Y', 90)], { now });
    const pass2 = parsePatientCandidates([line('Name: John Smith', 93), line('DOB: 1985-03-12', 88)], { now });
    const r = mergeCandidates([...pass1, ...pass2]);
    expect(r.patient).toMatchObject({ name: 'John Smith', age: '34 Y', dob: '12-03-1985' });
  });

  it('a value seen in two passes beats a single slightly higher one', () => {
    const a = parsePatientCandidates([line('Name: John Smith', 70)], { now });
    const b = parsePatientCandidates([line('Name: John Smith', 70)], { now });
    const c = parsePatientCandidates([line('Name: Jon Smyth', 76)], { now });
    expect(mergeCandidates([...c, ...a, ...b]).patient.name).toBe('John Smith');
  });

  it('on a tie a clean value beats a flagged one', () => {
    const flagged = parsePatientCandidates([line('DOB: 03/04/1990', 100)], { now });
    const clean = parsePatientCandidates([line('DOB: 13/04/1991', 60)], { now });
    // flagged confidence = 60 (100 * 0.6), clean = 60
    expect(mergeCandidates([...flagged, ...clean]).patient.dob).toBe('13-04-1991');
  });

  it('completeness helpers', () => {
    const full = read('Name: John Smith\nDOB: 1985-03-12\nAge: 40Y\nSex: M');
    expect(isCompleteReading(full)).toBe(true);
    expect(isGoodEnough(full)).toBe(true);
    const partial = read('Name: John Smith');
    expect(isCompleteReading(partial)).toBe(false);
    expect(isGoodEnough(partial)).toBe(false);
    expect(isGoodEnough(read('Name: John Smith\nAge: 40Y'))).toBe(true);
  });

  it('low-confidence text is not "good enough"', () => {
    expect(isGoodEnough(read([line('Name: John Smith', 40), line('Age: 40Y', 40)]))).toBe(false);
  });
});

describe('ids', () => {
  it('needs a digit and is not a date', () => {
    expect(parse('ID: 12345').fileNo).toBe('12345');
    expect(parse('Chart No. AB-2291').fileNo).toBe('AB-2291');
    expect(parse('MRN 7788990').fileNo).toBe('7788990');
    expect(parse('ID: John').fileNo).toBeUndefined();
    expect(parse('ID: 12/03/1990').fileNo).toBeUndefined();
    expect(parse('رقم الملف: 4471').fileNo).toBe('4471');
  });
});

describe('empty and junk input', () => {
  it('returns nothing for empty or meaningless text', () => {
    expect(parse('')).toEqual({});
    expect(parse('~~ .. ,, ;; ||')).toEqual({});
    expect(parse('PAN 66kV 8mA 13.3s')).toEqual({});
  });
});
