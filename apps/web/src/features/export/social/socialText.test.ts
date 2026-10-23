import { describe, expect, it } from 'vitest';
import { SUBTITLE_MAX, joinWords, privateWords, scrub, socialCaption, socialCopy, treatmentWord } from './socialText';

const patient = { name: 'Jane Q. Patient', fileNo: 'F-1234' };

describe('words that must never appear', () => {
  it('lists the words of the name and the file number', () => {
    expect(privateWords(patient)).toEqual(['Jane', 'Patient', 'F-1234']);
    expect(privateWords({ name: '', fileNo: 'x' })).toEqual([]);
    expect(privateWords({ name: 'أحمد محمد علي', fileNo: '' })).toEqual(['أحمد', 'محمد', 'علي']);
  });
  it('takes whole words out in any letters and leaves the rest', () => {
    expect(scrub('Veneers for Jane', ['Jane'])).toBe('Veneers for');
    expect(scrub('Janet keeps her name', ['Jane'])).toBe('Janet keeps her name');
    expect(scrub('تاج لأحمد محمد', ['أحمد', 'محمد'])).toBe('تاج');
    expect(scrub('تاج أحمد محمد', ['أحمد', 'محمد'])).toBe('تاج');
    expect(scrub('Case F-1234 crown', ['F-1234'])).toBe('Case crown');
    expect(scrub('JANE smile', ['Jane'])).toBe('smile');
  });
});

describe('the treatment in plain words', () => {
  it('keeps the treatment and drops the teeth and the details', () => {
    expect(treatmentWord('Zirconia crown (teeth 11, 21)')).toBe('Zirconia crown');
    expect(treatmentWord('Bonding: teeth 12 to 22')).toBe('Bonding');
    expect(treatmentWord('Whitening – office, two visits')).toBe('Whitening');
    expect([...treatmentWord('a'.repeat(60), 20)].length).toBe(20);
  });
  it('joins in the language', () => {
    expect(joinWords(['Whitening', 'bonding'], 'en')).toBe('Whitening and bonding');
    expect(joinWords(['A', 'B', 'C'], 'en')).toMatch(/^A, B,? and C$/);
    expect(joinWords(['تبييض', 'تجميل'], 'ar')).toContain('تبييض');
    expect(joinWords([], 'en')).toBe('');
    expect(joinWords(['One'], 'en')).toBe('One');
  });
});

describe('title and subtitle', () => {
  const base = { lang: 'en' as const, patient, casetype: 'Smile makeover', specialtyName: 'Cosmetic dentistry', steps: ['Whitening', 'Bonding (teeth 12 to 22)', 'Whitening', 'Veneers', 'Crown'] };
  it('the title is the case type, else the specialty', () => {
    expect(socialCopy(base).title).toBe('Smile makeover');
    expect(socialCopy({ ...base, casetype: '  ' }).title).toBe('Cosmetic dentistry');
  });
  it('the subtitle is up to three different treatments from the plan, each once', () => {
    expect(socialCopy(base).subtitle).toMatch(/^Whitening, Bonding,? and Veneers$/);
    expect(socialCopy({ ...base, steps: [] }).subtitle).toBe('');
    expect(socialCopy({ ...base, steps: ['Smile makeover'] }).subtitle).toBe('');
  });
  it('the subtitle fits one line', () => {
    const long = socialCopy({ ...base, steps: ['A very long treatment name number one here', 'Another very long treatment name two', 'Third long treatment name'] });
    expect([...long.subtitle].length).toBeLessThanOrEqual(SUBTITLE_MAX);
  });
  it('a long title is cut', () => {
    expect([...socialCopy({ ...base, casetype: 'x'.repeat(80) }).title].length).toBeLessThanOrEqual(38);
  });
  it('never carries the patient: a name typed into a step or the case type is taken out', () => {
    const c = socialCopy({ ...base, casetype: 'Jane smile makeover', steps: ['Whitening for Patient', 'Crown F-1234'] });
    expect(`${c.title} ${c.subtitle}`).not.toMatch(/jane|patient|f-1234/i);
  });
  it('Arabic', () => {
    const c = socialCopy({ lang: 'ar', patient: { name: 'أحمد محمد علي', fileNo: '' }, casetype: 'تجميل الابتسامة', specialtyName: 'تجميل', steps: ['تبييض الأسنان', 'حشو تجميلي لأحمد'] });
    expect(c.title).toBe('تجميل الابتسامة');
    expect(c.subtitle).toContain('تبييض الأسنان');
    expect(c.subtitle).not.toContain('أحمد');
  });
});

describe('the caption', () => {
  const copy = { title: 'Smile makeover', subtitle: 'Whitening and bonding' };
  it('says what it is and who made it, and promises nothing', () => {
    const t = socialCaption(copy, { clinic: 'Smile Dental Clinic', doctor: 'Dr. Sara Hassan' }, 'en');
    expect(t).toBe('Smile makeover\nWhitening and bonding\n\nSmile Dental Clinic · Dr. Sara Hassan\n\nEvery patient is different. Book an exam and we will plan yours.');
    expect(t).not.toMatch(/guarantee|perfect|100%|results? in/i);
  });
  it('leaves out what is missing', () => {
    expect(socialCaption({ title: 'Crown', subtitle: '' }, { clinic: '', doctor: '' }, 'en')).toBe('Crown\n\nEvery patient is different. Book an exam and we will plan yours.');
  });
  it('Arabic', () => {
    expect(socialCaption({ title: 'تجميل', subtitle: '' }, { clinic: 'عيادة', doctor: 'د. سارة' }, 'ar')).toContain('كل مريض مختلف');
  });
  it('no em-dash in any wording', () => {
    expect(socialCaption(copy, { clinic: 'A', doctor: 'B' }, 'en')).not.toContain('—');
    expect(socialCaption(copy, { clinic: 'A', doctor: 'B' }, 'ar')).not.toContain('—');
  });
});
