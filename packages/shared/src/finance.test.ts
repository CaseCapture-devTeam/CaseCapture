import { describe, expect, it } from 'vitest';
import { categoryInputSchema, expenseInputSchema, financeSummaryQuerySchema, isFinanceDate, isFinanceMonth, rateInputSchema } from './finance.js';

const ok = { title: 'Ads', category: 'marketing', kind: 'monthly', amount: 3000, currency: 'EGP', startsOn: '2026-08-15' };
const codes = (input: unknown) => {
  const r = expenseInputSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
};

describe('Finance input rules', () => {
  it('accepts a normal expense, with or without an end date and note', () => {
    expect(codes(ok)).toEqual([]);
    expect(codes({ ...ok, endsOn: null, note: null })).toEqual([]);
    expect(codes({ ...ok, endsOn: '2026-08-15', note: 'x'.repeat(200), title: 'y'.repeat(80) })).toEqual([]);
  });

  it('refuses a long title or note, an amount of zero, a fraction, a negative, a bad kind or currency, an impossible date and an end before the start', () => {
    expect(codes({ ...ok, title: 'y'.repeat(81) })).toEqual(['title:title_too_long']);
    expect(codes({ ...ok, note: 'x'.repeat(201) })).toEqual(['note:note_too_long']);
    expect(codes({ ...ok, amount: 0 })).toEqual(['amount:amount_invalid']);
    expect(codes({ ...ok, amount: 1.5 })).toEqual(['amount:amount_invalid']);
    expect(codes({ ...ok, amount: -1 })).toEqual(['amount:amount_invalid']);
    expect(codes({ ...ok, amount: '5' })).toEqual(['amount:amount_invalid']);
    expect(codes({ ...ok, kind: 'daily' })).toEqual(['kind:kind_invalid']);
    expect(codes({ ...ok, currency: 'GBP' })).toEqual(['currency:currency_invalid']);
    expect(codes({ ...ok, startsOn: '2026-02-29' })).toEqual(['startsOn:date_invalid']);
    expect(codes({ ...ok, endsOn: '2026-08-14' })).toEqual(['endsOn:ends_before_start']);
  });

  it('dates and months: real calendar days and months 01-12 only', () => {
    expect(isFinanceDate('2028-02-29')).toBe(true);
    expect(isFinanceDate('2027-02-29')).toBe(false);
    expect(isFinanceDate('2026-4-5')).toBe(false);
    expect(isFinanceMonth('2026-12')).toBe(true);
    expect(isFinanceMonth('2026-13')).toBe(false);
    expect(isFinanceMonth('2026-00')).toBe(false);
    expect(isFinanceMonth('2026-1')).toBe(false);
  });

  it('the exchange rate is piasters per dollar between 1 and 1000 pounds, whole numbers', () => {
    expect(rateInputSchema.safeParse({ egpPerUsd: 5000 }).success).toBe(true);
    for (const v of [99, 100_001, 50.5, '50', null]) expect(rateInputSchema.safeParse({ egpPerUsd: v }).success, String(v)).toBe(false);
  });

  it('a group needs a name of at most 40 characters; the Arabic name is optional', () => {
    expect(categoryInputSchema.safeParse({ nameEn: 'Legal' }).success).toBe(true);
    expect(categoryInputSchema.safeParse({ nameEn: '  ' }).success).toBe(false);
    expect(categoryInputSchema.safeParse({ nameEn: 'x'.repeat(41) }).success).toBe(false);
  });

  it('the summary window defaults to 6 months in pounds and stops at 24', () => {
    expect(financeSummaryQuerySchema.parse({})).toEqual({ months: 6, currency: 'EGP' });
    expect(financeSummaryQuerySchema.safeParse({ months: '25' }).success).toBe(false);
    expect(financeSummaryQuerySchema.parse({ months: '12', currency: 'USD' })).toEqual({ months: 12, currency: 'USD' });
  });
});
