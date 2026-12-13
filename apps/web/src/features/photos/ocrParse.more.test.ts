import { describe, expect, it } from 'vitest';
import { ageFromDob, ageYearsOf, cleanName, learnDateOrder, mergeCandidates, parsePatient, parsePatientCandidates } from './ocrParse';

const now = new Date('2026-10-03T00:00:00Z');
const parse = (t: string, o: { dayFirst?: boolean } = {}) => parsePatient(t, { now, ...o });
const read = (t: string) => mergeCandidates(parsePatientCandidates(t, { now }));

describe('more labels', () => {
  it('Born, Birth, D.O.B and the id labels', () => {
    expect(parse('Born: 12/03/1985').dob).toBe('12-03-1985');
    expect(parse('Birth: 12/03/1985').dob).toBe('12-03-1985');
    expect(parse('D.O.B: 12/03/1985').dob).toBe('12-03-1985');
    expect(parse('D. O. B. 12/03/1985').dob).toBe('12-03-1985');
    expect(parse('Pat. ID: A-77421').fileNo).toBe('A-77421');
    expect(parse('Patient Name: Sara Ali').name).toBe('Sara Ali');
    expect(parse("Patient's name: Sara Ali").name).toBe('Sara Ali');
  });

  it('Arabic variants', () => {
    expect(parse('تاريخ الميلاد: 15/03/1990').dob).toBe('15-03-1990');
    expect(parse('الرقم: 4471').fileNo).toBe('4471');
    expect(parse('رقم الملف 99120').fileNo).toBe('99120');
    expect(parse('النوع: أنثى').gender).toBe('Female');
    expect(parse('رقم الهاتف: 0100 123 4567\nالاسم: سارة خالد').name).toBe('سارة خالد');
  });

  it('a phone number is not a file number', () => {
    expect(parse('Phone: 0100 123 4567').fileNo).toBeUndefined();
  });

  it('"Kim Min Jun Born" (a label glued onto the name) is cleaned', () => {
    expect(parse('Patient: KIM MIN JUN   Born: 21.07.1992   M')).toMatchObject({ name: 'Kim Min Jun', dob: '21-07-1992' });
  });
});

describe('more date formats', () => {
  const dob = (t: string, o?: { dayFirst?: boolean }) => parse(t, o).dob;
  it('YYYYMMDD, YYYY.MM.DD, DD-MMM-YYYY and blank-separated parts, after a birth label', () => {
    expect(dob('DOB: 19900312')).toBe('12-03-1990');
    expect(dob('DOB: 1990.03.12')).toBe('12-03-1990');
    expect(dob('Born 12-Mar-1990')).toBe('12-03-1990');
    expect(dob('Date of birth 12MAR1990')).toBe('12-03-1990');
    expect(dob('DOB 12 03 1990')).toBe('12-03-1990');
    expect(dob('DOB 1990 03 12')).toBe('12-03-1990');
  });

  it('a bare 8-digit number or blank-separated numbers are not a birth date without a label', () => {
    expect(parse('John Smith\n19900312').dob).toBeUndefined();
    expect(parse('John Smith 12 03 1990').dob).toBeUndefined();
  });

  it('learns day-first or month-first from an unambiguous date on the same page', () => {
    const us = read('Study Date: 03/25/2024\nDOB: 03/04/1990');
    expect(us.patient.dob).toBe('04-03-1990');
    expect(us.flags.dob).not.toContain('ambiguous-date');
    const eu = read('Exam date 25/03/2024\nDOB: 03/04/1990');
    expect(eu.patient.dob).toBe('03-04-1990');
    expect(eu.flags.dob).not.toContain('ambiguous-date');
    // both orders on one page: no learning, still flagged
    const both = read('Exam 25/03/2024 Print 03/25/2024\nDOB: 03/04/1990');
    expect(both.flags.dob).toContain('ambiguous-date');
  });

  it('keeps the other reading of an ambiguous date', () => {
    const c = parsePatientCandidates('DOB: 03/04/1990', { now }).find((x) => x.field === 'dob')!;
    expect(c.alt).toEqual(['04-03-1990']);
  });

  it('learnDateOrder', () => {
    expect(learnDateOrder('12/03/1990 25/03/2024')).toBe('dmy');
    expect(learnDateOrder('03/25/2024')).toBe('mdy');
    expect(learnDateOrder('03/04/1990')).toBeNull();
    expect(learnDateOrder('25/03/2024 03/25/2024')).toBeNull();
  });
});

describe('age and sex from the other values', () => {
  it('works out the age from the date of birth', () => {
    expect(ageFromDob('12-03-1990', now)).toBe('36 Y');
    expect(ageFromDob('04-10-1990', now)).toBe('35 Y'); // birthday tomorrow
    expect(ageFromDob('03-10-1990', now)).toBe('36 Y'); // birthday today
    expect(ageFromDob('01-05-2026', now)).toBe('5 M');
    expect(ageFromDob('01-05-2025', now)).toBe('17 M');
    expect(ageFromDob('12-03-2090', now)).toBeNull();
    expect(ageYearsOf('34 Y')).toBe(34);
    expect(ageYearsOf('8 Y 6 M')).toBe(8);
    expect(ageYearsOf('7 M')).toBe(0);
  });

  it('a lone M or F is the sex only next to an age or a date', () => {
    expect(parse('M/35Y').gender).toBe('Male');
    expect(parse('John Smith 35Y F').gender).toBe('Female');
    expect(parse('12.03.1985 M').gender).toBe('Male');
    expect(parse('Plan A B M').gender).toBeUndefined();
    expect(parse('PAN M 66kV').gender).toBeUndefined();
    expect(parse('Sex: M').gender).toBe('Male');
  });
});

describe('names: case, particles and the block-lists', () => {
  it('keeps mixed case, tidies capitals, keeps particles', () => {
    expect(cleanName('McDonald, Ian')).toBe('Ian McDonald');
    expect(cleanName('IAN MCDONALD')).toBe('Ian McDonald');
    expect(cleanName('AL-SAYED AHMED')).toBe('Al-Sayed Ahmed');
    expect(cleanName('JUAN DE LA CRUZ')).toBe('Juan de la Cruz');
    expect(cleanName('Ahmed bin Ali')).toBe('Ahmed bin Ali');
    expect(cleanName('JOHN M DOE')).toBe('John M Doe');
    expect(cleanName("D'ANGELO MARIA")).toBe("D'Angelo Maria");
    expect(cleanName('Henry VIII')).toBe('Henry VIII');
  });

  it('the block-list works on whole words and only for names without a label', () => {
    expect(cleanName('John Green', { labelled: false })).toBe('John Green');
    expect(cleanName('Peter Left', { labelled: false })).toBe('Peter Left');
    expect(cleanName('Green Smart', { labelled: false })).toBeNull();
    expect(cleanName('Left Right', { labelled: false })).toBeNull();
    expect(cleanName('Panoramic Image', { labelled: false })).toBeNull();
    expect(cleanName('Smile Dental Clinic', { labelled: false })).toBeNull();
    // after a label the structure words are allowed unless the whole name is made of them
    expect(parse('Name: Rita Dental').name).toBe('Rita Dental');
    expect(parse('Name: Dental Clinic').name).toBeUndefined();
    expect(parse('Patient Name: John Green').name).toBe('John Green');
    // machine makers never
    expect(parse('Name: Planmeca ProMax').name).toBeUndefined();
    expect(cleanName('Carestream Left', { labelled: true })).toBeNull();
  });

  it('a doctor at the top of a picture is not the patient, even without a label', () => {
    expect(parse('Dr. Ahmed Hassan\nPanoramic').name).toBeUndefined();
    expect(cleanName('Dr. Ahmed Hassan', { labelled: false })).toBeNull();
    expect(cleanName('Dr. Ahmed Hassan', { labelled: true })).toBe('Ahmed Hassan');
  });
});

describe('file numbers keep their letters and dashes', () => {
  it('A-77421, A - 77421 and plain numbers', () => {
    expect(parse('Patient ID: A-77421').fileNo).toBe('A-77421');
    expect(parse('Patient ID: A - 77421').fileNo).toBe('A-77421');
    expect(parse('ID 20231105').fileNo).toBe('20231105');
    expect(parse('File No: AB/22/0091').fileNo).toBe('AB/22/0091');
  });
});
