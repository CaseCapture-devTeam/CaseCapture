import { describe, expect, it } from 'vitest';
import type { PortfolioTestimonialDto } from '@casecapture/shared';
import type { AnswerView } from '@/features/patientPage/retention/answers';
import { candidatesOf, isShortening, monthOf, reconcile, startingText } from './testimonials';
import { textProblem } from './testimonialText';

const PATIENT = { name: 'Nour Hassan Ali', phone: '01001234567', fileNo: 'F-20431', dob: '1990-04-02', age: '36' };

function view(over: Partial<AnswerView>): AnswerView {
  return {
    id: 'a1',
    ids: ['a1'],
    pageId: 'p1',
    caseId: 'c1',
    patient: 'Nour H.',
    firstName: 'Nour',
    specialtyId: 'ortho',
    caseType: '',
    kind: 'rating',
    value: '5',
    ref: 'v1',
    group: 'rating',
    createdAt: Date.UTC(2026, 9, 12),
    handled: false,
    handledAt: null,
    rating: 5,
    low: false,
    visit: 1,
    sentToReview: false,
    ...over,
  };
}

describe('which notes may be chosen', () => {
  it('only a note whose patient ticked the box; a rating without words or without the tick is never a candidate', () => {
    const rows = [
      view({ id: 'a1', ids: ['a1'], note: 'Gentle and kind', share: true }),
      view({ id: 'a2', ids: ['a2'], note: 'Private words' }),
      view({ id: 'a3', ids: ['a3'], share: true }),
      view({ id: 'a4', ids: ['a4'], kind: 'confirm', value: 'yes', group: 'visit', note: 'x', share: true }),
      view({ id: 'a5', ids: ['a5'], note: 'Words from nowhere', share: true, createdAt: 3 }),
    ];
    expect(candidatesOf(rows).map((c) => [c.sourceId, c.original])).toEqual([['a1', 'Gentle and kind']]);
  });
});

describe('shortening: one stretch of the patient words, as written, and nothing else', () => {
  const original = 'The doctor was gentle and explained everything. I was not afraid at all, and the clinic was clean.';
  it('accepts the whole text, a stretch from the start, the middle or the end, with a cut mark and a full stop', () => {
    expect(isShortening(original, original)).toBe(true);
    expect(isShortening(original, 'The doctor was gentle and explained everything.')).toBe(true);
    expect(isShortening(original, 'explained everything. I was not afraid at all')).toBe(true);
    expect(isShortening(original, '…I was not afraid at all, and the clinic was clean.')).toBe(true);
    expect(isShortening(original, 'The doctor was gentle...')).toBe(true);
    expect(isShortening(original, 'the doctor was GENTLE')).toBe(true);
  });
  it('refuses a changed word, an added word, another order, a gap in the middle and two stretches joined (a dropped "not" would turn the meaning round)', () => {
    expect(isShortening(original, 'The doctor was very gentle')).toBe(false);
    expect(isShortening(original, 'The doctor was kind')).toBe(false);
    expect(isShortening(original, 'gentle was the doctor')).toBe(false);
    expect(isShortening(original, 'I was afraid at all')).toBe(false);
    expect(isShortening(original, 'The doctor was gentle and the clinic was clean')).toBe(false);
    expect(isShortening(original, `${original} Thank you`)).toBe(false);
    expect(isShortening(original, '')).toBe(false);
    expect(isShortening(original, '…')).toBe(false);
  });
  it('works for Arabic words too', () => {
    const ar = 'الدكتورة لطيفة جدًا وشرحت لي كل شيء';
    expect(isShortening(ar, 'الدكتورة لطيفة جدًا')).toBe(true);
    expect(isShortening(ar, 'الدكتورة لطيفة')).toBe(true);
    expect(isShortening(ar, 'الدكتورة غير لطيفة')).toBe(false);
  });
});

describe('what may not be shown', () => {
  const original = 'Dr was lovely. Thank you from Nour, my number is 01001234567.';
  it('tells why: empty, too long (more than 280), not the patient words, or the patient named', () => {
    expect(textProblem(original, '   ', PATIENT)).toBe('empty');
    const long = 'word '.repeat(80).trim();
    expect(textProblem(long, long, PATIENT)).toBe('too_long');
    expect(textProblem(original, 'Dr was wonderful', PATIENT)).toBe('not_shortening');
    expect(textProblem(original, original, PATIENT)).toBe('patient_named');
    expect(textProblem(original, 'Dr was lovely. Thank you', PATIENT)).toBeNull();
    // the name in another form of the words is caught as well: a cut that still holds the file number
    expect(textProblem('Thanks! File F-20431 was handled well.', 'Thanks! File F-20431', PATIENT)).toBe('patient_named');
  });
  it('a text of exactly 280 characters is fine, 281 is not', () => {
    const w = `${'a'.repeat(278)} `;
    expect(textProblem(`${w}b`, `${w}b`, PATIENT)).toBeNull();
    expect(textProblem(`${w}bc`, `${w}bc`, PATIENT)).toBe('too_long');
  });
});

describe('the text a note starts with when it is picked', () => {
  it('is all of it when it fits; else its first stretch up to 280, cut at a word with a cut mark', () => {
    expect(startingText('  short and sweet  ')).toBe('short and sweet');
    const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
    const start = startingText(long);
    expect(start.length).toBeLessThanOrEqual(280);
    expect(start.endsWith('…')).toBe(true);
    expect(isShortening(long, start)).toBe(true);
    expect(textProblem(long, start, PATIENT)).toBeNull();
  });
});

describe('the month: a month and a year, never a day, in the dentist time zone', () => {
  it('follows the dentist calendar', () => {
    const justAfterMidnight = Date.UTC(2026, 8, 30, 22, 30);
    expect(monthOf(justAfterMidnight, 'Africa/Cairo')).toBe('2026-10');
    expect(monthOf(justAfterMidnight, 'UTC')).toBe('2026-09');
  });
});

describe('keeping the page in step when a patient takes the tick away', () => {
  const published = (sourceId: string, text = 'Lovely'): PortfolioTestimonialDto => ({ id: `t-${sourceId}`, sourceId, text, month: '2026-10' });
  it('takes a comment down when its note is still there but no longer allowed (the patient answered again without the tick)', () => {
    const rows = [view({ id: 'a2', ids: ['a2', 'a1'], note: 'Lovely, but private now' })];
    expect(reconcile([published('a1'), published('a9', 'Other')], rows)).toEqual([{ sourceId: 'a9', text: 'Other', month: '2026-10' }]);
  });
  it('keeps a comment whose note is still allowed, and one whose answer is gone (it was allowed when chosen)', () => {
    const rows = [view({ id: 'a1', ids: ['a1'], note: 'Lovely', share: true })];
    expect(reconcile([published('a1'), published('gone')], rows)).toBeNull();
  });
});
