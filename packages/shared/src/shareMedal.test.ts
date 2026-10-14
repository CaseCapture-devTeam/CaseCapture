import { describe, expect, it } from 'vitest';
import { SHARE_ATTRIBUTION_DAILY_CAP, SHARE_ATTRIBUTION_DAYS, SHARE_MEDAL_TIERS, SHARE_NOTICE_COOLDOWN_MS, shareStanding, shareTiersReached } from './shareMedal.js';
import { licenceRewardsSchema } from './rewards.js';
import { registerSchema } from './auth.js';
import { NOTIFICATION_TYPES } from './billing.js';
import { PUSH_ACCOUNT_TYPES, pushLink, pushPayloadSchema } from './push.js';

describe('the sharer medal tiers', () => {
  it('are Bronze 1, Silver 5, Gold 15, Platinum 40, in one list the owner can change', () => {
    expect(SHARE_MEDAL_TIERS.map((t) => [t.id, t.min])).toEqual([['bronze', 1], ['silver', 5], ['gold', 15], ['platinum', 40]]);
    const mins = SHARE_MEDAL_TIERS.map((t) => t.min);
    expect([...mins].sort((a, b) => a - b)).toEqual(mins);
  });

  it('counts the tiers reached, exactly at each edge', () => {
    const at = (n: number) => shareTiersReached(n);
    expect([0, 1, 4, 5, 14, 15, 39, 40, 500].map(at)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
    expect([-3, NaN, Infinity, 2.9].map(at)).toEqual([0, 0, 0, 1]); // nonsense is zero; a fraction is rounded down
  });

  it('says where a count stands: the tier, the next tier and the distance to it', () => {
    expect(shareStanding(0)).toEqual({ joined: 0, reached: 0, tier: null, next: { id: 'bronze', min: 1, remaining: 1 } });
    expect(shareStanding(3)).toEqual({ joined: 3, reached: 1, tier: { id: 'bronze', min: 1 }, next: { id: 'silver', min: 5, remaining: 2 } });
    expect(shareStanding(5)).toMatchObject({ reached: 2, tier: { id: 'silver' }, next: { id: 'gold', remaining: 10 } });
    expect(shareStanding(39)).toMatchObject({ reached: 3, tier: { id: 'gold' }, next: { id: 'platinum', remaining: 1 } });
    expect(shareStanding(40)).toEqual({ joined: 40, reached: 4, tier: { id: 'platinum', min: 40 }, next: null });
    expect(shareStanding(1000).next).toBeNull();
  });

  it('has sane safety limits: a month of memory, a day cap, one notice an hour', () => {
    expect(SHARE_ATTRIBUTION_DAYS).toBe(30);
    expect(SHARE_ATTRIBUTION_DAILY_CAP).toBe(30);
    expect(SHARE_NOTICE_COOLDOWN_MS).toBe(3_600_000);
  });
});

describe('what the sharer medal adds to the contract', () => {
  const base = { week: 1, weekly: { cases: 0, rewarded: false }, streak: { weeks: 0, lastWeek: null, lastGiftWeek: null }, giftsEarned: 0, recent: [] };
  it('the licence card carries only a count of colleagues (older cards have none)', () => {
    expect(licenceRewardsSchema.safeParse(base).success).toBe(true);
    expect(licenceRewardsSchema.safeParse({ ...base, shares: { joined: 3 } }).success).toBe(true);
    for (const bad of [{ joined: -1 }, { joined: 1.5 }, { joined: 2, name: 'Dr X' }, { joined: 2, ids: ['u1'] }, {}]) expect(licenceRewardsSchema.safeParse({ ...base, shares: bad }).success).toBe(false);
  });

  it('a sign-up may carry the shared link id, and only a 16-character one', () => {
    const ok = { name: 'Dr Mona Ali', phone: '01012345678', email: 'mona@example.com', password: 'goodpass1', visitor: 'AbCdEfGhIjKlMnOpQrStUv' };
    expect(registerSchema.safeParse({ ...ok, shareFrom: 'AbCdEfGhIjKlMnOp' }).success).toBe(true);
    for (const bad of ['', 'short', 'AbCdEfGhIjKlMnOpQ', 'AbCdEfGhIjKlMn!p']) expect(registerSchema.safeParse({ ...ok, shareFrom: bad }).success, bad).toBe(false);
  });

  it('the new notice type buzzes the phone with only a type and a language, and opens Home', () => {
    expect(NOTIFICATION_TYPES).toContain('share_signup');
    expect(PUSH_ACCOUNT_TYPES).toContain('share_signup');
    expect(pushPayloadSchema.safeParse({ type: 'share_signup', lang: 'ar' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'share_signup', lang: 'en', fromName: 'Dr X' }).success).toBe(false); // never a name
    expect(pushLink({ type: 'share_signup' })).toBe('/');
  });
});
