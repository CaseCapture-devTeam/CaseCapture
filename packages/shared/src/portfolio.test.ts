import { describe, expect, it } from 'vitest';
import {
  PORTFOLIO_MAX_CASES,
  PORTFOLIO_MAX_PICTURES,
  PORTFOLIO_RESERVED_HANDLES,
  PORTFOLIO_UNLOCK_CASES,
  portfolioCaseBodySchema,
  portfolioHandleProblem,
  portfolioHandleSchema,
  portfolioPageBodySchema,
  suggestPortfolioHandle,
} from './portfolio.js';

const body = (over: Record<string, unknown> = {}) => ({
  caseRef: '00000000-0000-4000-8000-000000000001',
  title: 'Smile makeover',
  specialty: 'cosmetic',
  month: '2026-10',
  highlights: { plan: [{ en: 'Whiten' }], done: [{ ar: 'تبييض' }] },
  consent: true,
  pictures: [{ role: 'before' }, { role: 'after' }],
  ...over,
});

describe('portfolio constants', () => {
  it('opens at 10 cases, 12 cases per page, 4 pictures per case', () => {
    expect([PORTFOLIO_UNLOCK_CASES, PORTFOLIO_MAX_CASES, PORTFOLIO_MAX_PICTURES]).toEqual([10, 12, 4]);
  });
});

describe('the address rule', () => {
  it('accepts 3 to 30 lower-case letters, digits and single inner hyphens', () => {
    for (const ok of ['abc', 'dr-sara', 'sara-hassan-2', 'a1b', 'x'.repeat(30)]) expect(portfolioHandleProblem(ok), ok).toBeNull();
  });
  it('says why not', () => {
    expect(portfolioHandleProblem('ab')).toBe('too_short');
    expect(portfolioHandleProblem('x'.repeat(31))).toBe('too_long');
    for (const bad of ['-abc', 'abc-', 'a--b', 'Abc', 'a b', 'a_b', 'سارة']) expect(portfolioHandleProblem(bad), bad).toBe('bad_characters');
    expect(portfolioHandleProblem('login')).toBe('reserved');
    expect(portfolioHandleProblem('dr')).toBe('too_short');
  });
  it('reserves the app routes', () => {
    for (const w of ['login', 'register', 'settings', 'share', 'legal', 'api', 'admin', 'console', 'wallet']) expect(PORTFOLIO_RESERVED_HANDLES).toContain(w);
  });
  it('lower-cases and trims what is typed', () => {
    expect(portfolioHandleSchema.parse('  Dr-Sara ')).toBe('dr-sara');
    expect(portfolioHandleSchema.safeParse('admin').success).toBe(false);
  });
  it('suggests an address from a name', () => {
    expect(suggestPortfolioHandle('Dr. Layla Mansour')).toBe('layla-mansour');
    expect(suggestPortfolioHandle('د. ليلى')).toBe('');
    expect(suggestPortfolioHandle('Dr. Zoë Ñandú')).toBe('zoe-nandu');
    expect(suggestPortfolioHandle('A'.repeat(50)).length).toBe(30);
    expect(suggestPortfolioHandle('Admin')).toBe('');
  });
});

describe('a case body', () => {
  it('needs the consent, a before and an after, and nothing else', () => {
    expect(portfolioCaseBodySchema.safeParse(body()).success).toBe(true);
    expect(portfolioCaseBodySchema.safeParse(body({ consent: false })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ consent: undefined })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ pictures: [{ role: 'before' }] })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ pictures: [{ role: 'before' }, { role: 'before' }] })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ patientName: 'Ahmed' })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ highlights: { plan: [], done: [], notes: 'x' } })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ month: '2026-10-05' })).success).toBe(false);
    expect(portfolioCaseBodySchema.safeParse(body({ highlights: { plan: [{}], done: [] } })).success).toBe(false);
  });
  it('caps the text at 4,000 characters and the pictures at 4', () => {
    const line = { en: 'x'.repeat(220), ar: 'y'.repeat(220) };
    expect(portfolioCaseBodySchema.safeParse(body({ highlights: { plan: Array(5).fill(line), done: Array(5).fill(line) } })).success).toBe(false);
    const five = [{ role: 'before' }, { role: 'after' }, { role: 'other' }, { role: 'other' }, { role: 'other' }];
    expect(portfolioCaseBodySchema.safeParse(body({ pictures: five })).success).toBe(false);
  });
});

describe('a page body', () => {
  const page = { name: 'Dr. Sara', clinic: '', city: '', specialty: null, whatsappOn: false, whatsapp: null, published: true };
  it('takes the identity lines, and a switch that needs a number', () => {
    expect(portfolioPageBodySchema.safeParse({ ...page, handle: 'dr-sara' }).success).toBe(true);
    expect(portfolioPageBodySchema.safeParse({ ...page, whatsappOn: true }).success).toBe(false);
    expect(portfolioPageBodySchema.safeParse({ ...page, whatsappOn: true, whatsapp: '+201001234567' }).success).toBe(true);
    expect(portfolioPageBodySchema.safeParse({ ...page, whatsappOn: true, whatsapp: 'call me' }).success).toBe(false);
    expect(portfolioPageBodySchema.safeParse({ ...page, extra: 1 }).success).toBe(false);
  });
});
