import { describe, expect, it } from 'vitest';
import {
  SHARE_BEACON_CTAS,
  SHARE_CTAS,
  SHARE_SIGNUP_CTAS,
  SHARE_VISITOR_RE,
  SHARE_VISIT_MAX_SECONDS,
  SHARE_VISIT_RETENTION_DAYS,
  shareBeaconBodySchema,
  shareVisitBodySchema,
  SHARE_DAILY_CREATE_LIMIT, SHARE_ID_RE, SHARE_MAX_ACTIVE, SHARE_MAX_BYTES, SHARE_OPEN_WINDOW_HOURS, SHARE_TTL_SECONDS, SHARE_UNOPENED_DAYS, shareDiesAt } from './share.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;

describe('share constants', () => {
  it('match the approved rules', () => {
    expect(SHARE_UNOPENED_DAYS).toBe(7);
    expect(SHARE_OPEN_WINDOW_HOURS).toBe(24);
    expect(SHARE_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(SHARE_MAX_ACTIVE).toBe(5);
    expect(SHARE_DAILY_CREATE_LIMIT).toBe(10);
    expect(SHARE_TTL_SECONDS).toBe(8 * 86400);
    // The store's backstop outlives the longest possible life of a link.
    expect(SHARE_TTL_SECONDS).toBeGreaterThan(SHARE_UNOPENED_DAYS * 86400);
  });
});

describe('shareDiesAt', () => {
  it('is 7 days after creation while nobody has opened the link', () => {
    expect(shareDiesAt({ createdAt: 1_000, firstOpenedAt: null })).toBe(1_000 + 7 * DAY);
  });
  it('is 24 hours after the first open once it was opened, whatever the creation time was', () => {
    expect(shareDiesAt({ createdAt: 1_000, firstOpenedAt: 5 * DAY })).toBe(5 * DAY + 24 * HOUR);
  });
  it('can be shorter than the unopened life (opened late) and never depends on a later open', () => {
    const share = { createdAt: 0, firstOpenedAt: 6 * DAY };
    expect(shareDiesAt(share)).toBe(7 * DAY);
    expect(shareDiesAt({ createdAt: 0, firstOpenedAt: 0 })).toBe(24 * HOUR);
  });
});

describe('SHARE_ID_RE', () => {
  it('accepts exactly 16 URL-safe characters', () => {
    for (const id of ['abcdefghijklmnop', 'ABCDEFGHIJKLMNOP', '0123456789_-abcd', '________________', '----------------']) expect(SHARE_ID_RE.test(id), id).toBe(true);
  });
  it('rejects other lengths, other characters and anything with a newline', () => {
    for (const id of ['', 'abcdefghijklmno', 'abcdefghijklmnopq', 'abcdefghijklmno+', 'abcdefghijklmno/', 'abcdefghijklmno=', 'abcdefghijklmno ', 'abcdefghijklmnop\n', '../etc/passwd....', 'abcdefghijklmnoé']) {
      expect(SHARE_ID_RE.test(id), JSON.stringify(id)).toBe(false);
    }
  });
});

describe('the anonymous visit schemas', () => {
  const visitor = 'AbCdEfGhIjKlMnOp';

  it('the visit id is 16-32 URL-safe characters', () => {
    expect(SHARE_VISITOR_RE.test(visitor)).toBe(true);
    expect(SHARE_VISITOR_RE.test('x'.repeat(32))).toBe(true);
    expect(SHARE_VISITOR_RE.test('x'.repeat(15))).toBe(false);
    expect(SHARE_VISITOR_RE.test('x'.repeat(33))).toBe(false);
    expect(SHARE_VISITOR_RE.test('a b' + 'x'.repeat(14))).toBe(false);
    expect(SHARE_VISIT_RETENTION_DAYS).toBe(180);
    expect(SHARE_VISIT_MAX_SECONDS).toBe(86_400);
  });

  it('the visit body is exactly { visitor } and refuses any other key', () => {
    expect(shareVisitBodySchema.safeParse({ visitor }).success).toBe(true);
    expect(shareVisitBodySchema.safeParse({}).success).toBe(false);
    expect(shareVisitBodySchema.safeParse({ visitor, ip: '1.2.3.4' }).success).toBe(false);
    expect(shareVisitBodySchema.safeParse({ visitor: 'short' }).success).toBe(false);
  });

  it('the beacon body bounds seconds (0..86400), scroll (0..100, whole numbers) and cta (signup | login | signup_end | signup_nudge | absent)', () => {
    expect(shareBeaconBodySchema.safeParse({ visitor, seconds: 0, scroll: 0 }).success).toBe(true);
    expect(shareBeaconBodySchema.safeParse({ visitor, seconds: 86_400, scroll: 100, cta: 'signup' }).success).toBe(true);
    expect(shareBeaconBodySchema.safeParse({ visitor, seconds: 5, scroll: 40, cta: 'login' }).success).toBe(true);
    for (const cta of ['signup_end', 'signup_nudge', 'forward']) expect(shareBeaconBodySchema.safeParse({ visitor, seconds: 5, scroll: 40, cta }).success, cta).toBe(true);
    for (const bad of [{ seconds: -1 }, { seconds: 86_401 }, { seconds: 1.5 }, { scroll: -1 }, { scroll: 101 }, { scroll: 10.5 }, { cta: 'buy' }, { cta: 'signup_x' }, { cta: 'SIGNUP_END' }, { cta: null }, { email: 'a@b.c' }]) {
      expect(shareBeaconBodySchema.safeParse({ visitor, seconds: 5, scroll: 5, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(shareBeaconBodySchema.safeParse({ seconds: 5, scroll: 5 }).success).toBe(false);
  });
});

describe('the buttons a visitor can tap (stored as they are, the same list as the beacon)', () => {
  it('names the five buttons, the beacon accepts exactly the stored ones, and the sign-up places are the three that are neither login nor forward', () => {
    expect([...SHARE_CTAS]).toEqual(['signup', 'login', 'signup_end', 'signup_nudge', 'forward']);
    expect([...SHARE_BEACON_CTAS]).toEqual([...SHARE_CTAS]);
    expect([...SHARE_SIGNUP_CTAS]).toEqual(['signup', 'signup_end', 'signup_nudge']); // "Forward" is never a sign-up tap
  });
});
