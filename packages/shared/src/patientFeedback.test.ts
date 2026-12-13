import { describe, expect, it } from 'vitest';
import { patientAnswerSchema } from './patientRetention.js';
import { PORTFOLIO_RATING_MIN_COUNT, PORTFOLIO_TESTIMONIAL_MAX, formatPortfolioRating, portfolioFeedbackBodySchema } from './portfolio.js';

const SRC = '11111111-1111-4111-8111-111111111111';
const note = { sourceId: SRC, text: 'Gentle and kind', month: '2026-10' };

describe('the patient own tick on a note (the doctor may show my words, without my name)', () => {
  const rating = { kind: 'rating', value: '5', ref: 'v1', at: 5 };
  it('is only ever `true`, and only with a note on a rating', () => {
    expect(patientAnswerSchema.safeParse({ ...rating, note: 'Lovely', share: true }).success).toBe(true);
    expect(patientAnswerSchema.safeParse({ ...rating, note: 'Lovely' }).success).toBe(true);
    expect(patientAnswerSchema.safeParse({ ...rating, note: 'Lovely', share: false }).success).toBe(false);
    expect(patientAnswerSchema.safeParse({ ...rating, share: true }).success).toBe(false);
    expect(patientAnswerSchema.safeParse({ kind: 'feel', value: 'pain', share: true, at: 5 }).success).toBe(false);
    expect(patientAnswerSchema.safeParse({ ...rating, note: 'Lovely', share: 'yes' }).success).toBe(false);
  });
});

describe('the body that switches the public rating on or off', () => {
  it('takes the switch, a rating from 5 patients on, and at most six comments of 280 characters', () => {
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, rating: { average: 4.8, count: 37 }, testimonials: [note] }).success).toBe(true);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true }).success).toBe(true);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, rating: null }).success).toBe(true);
    expect(portfolioFeedbackBodySchema.safeParse({ on: false }).success).toBe(true);
    expect(PORTFOLIO_RATING_MIN_COUNT).toBe(5);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, rating: { average: 5, count: 4 } }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, rating: { average: 5, count: 5 } }).success).toBe(true);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, rating: { average: 0.9, count: 9 } }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, rating: { average: 5.1, count: 9 } }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: [{ ...note, text: 'x'.repeat(PORTFOLIO_TESTIMONIAL_MAX) }] }).success).toBe(true);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: [{ ...note, text: 'x'.repeat(PORTFOLIO_TESTIMONIAL_MAX + 1) }] }).success).toBe(false);
  });
  it('never takes a name, a day, a patient or an extra field, and "off" carries nothing', () => {
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: [{ ...note, patient: 'Nour' }] }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: [{ ...note, month: '2026-10-05' }] }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: [{ ...note, sourceId: 'Nour' }] }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, extra: 1 }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: false, rating: { average: 4, count: 9 } }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: false, testimonials: [note] }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: Array.from({ length: 7 }, (_, i) => ({ ...note, sourceId: `00000000-0000-4000-8000-00000000000${i}` })) }).success).toBe(false);
    expect(portfolioFeedbackBodySchema.safeParse({ on: true, testimonials: [note, note] }).success).toBe(false);
  });
  it('writes the rating with one decimal', () => {
    expect(formatPortfolioRating(4.8)).toBe('4.8');
    expect(formatPortfolioRating(5)).toBe('5.0');
    expect(formatPortfolioRating(4.76)).toBe('4.8');
  });
});
