import { describe, expect, it } from 'vitest';
import { dentistMatchSchema, dentistSearchQuerySchema, dentistSearchResponseSchema, stageNoticeBodySchema, stageNoticeResponseSchema, DENTIST_SEARCH_LIMIT, STAGE_NOTICE_DAILY_MAX, STAGE_NOTICE_TITLE_MAX } from './dentists.js';
import { NOTIFICATION_TYPES } from './billing.js';
import { registerSchema } from './auth.js';

describe('the colleague search', () => {
  it('accepts 2 to 60 characters after trimming, and nothing else in the query', () => {
    expect(dentistSearchQuerySchema.parse({ q: '  sa ' })).toEqual({ q: 'sa' });
    expect(dentistSearchQuerySchema.safeParse({ q: 'a' }).success).toBe(false);
    expect(dentistSearchQuerySchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(dentistSearchQuerySchema.safeParse({ q: 'x'.repeat(60) }).success).toBe(true);
    expect(dentistSearchQuerySchema.safeParse({ q: 'x'.repeat(61) }).success).toBe(false);
    expect(dentistSearchQuerySchema.safeParse({}).success).toBe(false);
    expect(dentistSearchQuerySchema.safeParse({ q: 'sara', extra: 1 }).success).toBe(false);
  });

  it('a match is exactly id, name, specialty and governorate: a phone number or e-mail address is refused, not passed along', () => {
    const ok = { id: 'u1', name: 'Dr Sara', specialty: 'endo', governorate: 'cairo' };
    expect(dentistMatchSchema.safeParse(ok).success).toBe(true);
    expect(dentistMatchSchema.safeParse({ ...ok, specialty: null, governorate: null }).success).toBe(true);
    expect(dentistMatchSchema.safeParse({ ...ok, phone: '+2010' }).success).toBe(false);
    expect(dentistMatchSchema.safeParse({ ...ok, email: 'a@b.co' }).success).toBe(false);
    expect(dentistMatchSchema.safeParse({ id: 'u1', name: 'x' }).success).toBe(false);
  });

  it('an answer holds at most 8 colleagues', () => {
    const one = { id: 'u1', name: 'Dr Sara', specialty: null, governorate: null };
    expect(dentistSearchResponseSchema.safeParse({ dentists: Array.from({ length: DENTIST_SEARCH_LIMIT }, () => one) }).success).toBe(true);
    expect(dentistSearchResponseSchema.safeParse({ dentists: Array.from({ length: DENTIST_SEARCH_LIMIT + 1 }, () => one) }).success).toBe(false);
  });
});

describe('the stage-specialist invite source', () => {
  const base = { name: 'Dr Mona Ali', phone: '01012345678', email: 'mona@example.com', password: 'goodpass1' };
  it('register accepts src=invite_step and src=team next to share and file, and still refuses anything else', () => {
    for (const src of ['share', 'file', 'invite_step', 'team']) expect(registerSchema.safeParse({ ...base, src }).success, src).toBe(true);
    for (const src of ['TEAM', 'INVITE_STEP', 'team_case', '']) expect(registerSchema.safeParse({ ...base, src }).success, src).toBe(false);
  });
});

describe('the stage notice', () => {
  it('takes only a trimmed title of 1 to 80 characters; any other field is refused', () => {
    expect(stageNoticeBodySchema.parse({ stageTitle: '  Orthodontics ' })).toEqual({ stageTitle: 'Orthodontics' });
    expect(stageNoticeBodySchema.safeParse({ stageTitle: 'x'.repeat(STAGE_NOTICE_TITLE_MAX) }).success).toBe(true);
    expect(stageNoticeBodySchema.safeParse({ stageTitle: 'x'.repeat(STAGE_NOTICE_TITLE_MAX + 1) }).success).toBe(false);
    expect(stageNoticeBodySchema.safeParse({ stageTitle: '   ' }).success).toBe(false);
    expect(stageNoticeBodySchema.safeParse({}).success).toBe(false);
    expect(stageNoticeBodySchema.safeParse({ stageTitle: 5 }).success).toBe(false);
    for (const extra of ['patientName', 'caseId', 'note', 'userId']) expect(stageNoticeBodySchema.safeParse({ stageTitle: 'Endo', [extra]: 'x' }).success).toBe(false);
  });

  it('answers exactly { sent }', () => {
    expect(stageNoticeResponseSchema.safeParse({ sent: true }).success).toBe(true);
    expect(stageNoticeResponseSchema.safeParse({ sent: false }).success).toBe(true);
    expect(stageNoticeResponseSchema.safeParse({ sent: true, id: 'x' }).success).toBe(false);
  });

  it('is a notification type, and the daily cap is 20', () => {
    expect(NOTIFICATION_TYPES).toContain('stage_specialist');
    expect(STAGE_NOTICE_DAILY_MAX).toBe(20);
  });
});
