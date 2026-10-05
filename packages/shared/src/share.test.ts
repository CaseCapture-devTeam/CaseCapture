import { describe, expect, it } from 'vitest';
import { SHARE_DAILY_CREATE_LIMIT, SHARE_ID_RE, SHARE_MAX_ACTIVE, SHARE_MAX_BYTES, SHARE_OPEN_WINDOW_HOURS, SHARE_TTL_SECONDS, SHARE_UNOPENED_DAYS, shareDiesAt } from './share.js';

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
