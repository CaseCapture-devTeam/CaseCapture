import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, rewardWeek, type LevelInfo, type LicenceClaims, type LicenceRewards, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useBilling } from '@/features/billing/store';
import { billingApi } from '@/features/billing/api';
import { useReferral } from '@/features/referral/store';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { useNewCase } from '@/features/cases/newCase';
import { useSettings } from '@/app/stores';
import { weekKey, WEEKS_KEY } from '@/features/engagement/weekStreak';
import * as celebrateModule from '@/features/engagement/celebrate';
import { CasesHero } from './CasesHero';
import { GIFTS_SEEN_KEY, MEDAL_DATES_KEY, MEDAL_SEEN_KEY, REWARDS_OPEN_KEY } from './useRewards';
import { LEVEL_SEEN_KEY } from './LevelUpMoment';
import { useGiftSignals, type GiftAck } from './rewardSignals';
import { ProgressRing } from './ProgressRing';
import { shortDate } from './BalanceRow';
import { chooseMotion } from '@/features/motion/testkit';

const DAY = 24 * 60 * 60 * 1000;
const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const level = (id: 'bronze' | 'silver' | 'gold', cases: number, next: LevelInfo['next']): LevelInfo => ({ id, name: { en: id === 'bronze' ? 'Bronze' : id === 'silver' ? 'Silver' : 'Gold', ar: id === 'bronze' ? 'برونزي' : id === 'silver' ? 'فضي' : 'ذهبي' }, cases, next });
const SILVER_NEXT = { id: 'silver' as const, name: { en: 'Silver', ar: 'فضي' }, minCases: 25, giftCredits: 2 };
const GOLD_NEXT = { id: 'gold' as const, name: { en: 'Gold', ar: 'ذهبي' }, minCases: 100, giftCredits: 5 };
const WEEK = rewardWeek(Date.now());

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

interface Opts {
  level?: LevelInfo;
  rewards?: LicenceRewards;
  balance?: number;
}
const rewardsOf = (over: { weekly?: Partial<LicenceRewards['weekly']>; streak?: Partial<LicenceRewards['streak']>; giftsEarned?: number; recent?: LicenceRewards['recent'] } = {}): LicenceRewards => ({
  week: WEEK,
  giftsEarned: over.giftsEarned ?? 0,
  recent: over.recent ?? [],
  weekly: { cases: 0, rewarded: false, ...over.weekly },
  streak: { weeks: 0, lastWeek: null, lastGiftWeek: null, ...over.streak },
});

function claimsFor(o: Opts): LicenceClaims {
  const now = Date.now();
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'pro', name: 'Monthly plan', billing: 'monthly' },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: 15, usedThisPeriod: 1, periodStart: now - 10 * DAY, periodEnd: now + 20 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    subscriptionEnd: now + 20 * DAY,
    countRule: 'export',
    wallet: { balance: o.balance ?? 0, pricePerCase: 500, enabled: true },
    ...(o.level ? { level: o.level } : {}),
    ...(o.rewards ? { rewards: o.rewards } : {}),
    offlineUntil: now + DAY,
    serverTime: now,
    iat: 0,
    exp: 0,
  };
}

type Engagement = Partial<typeof DEFAULT_ENGAGEMENT_SETTINGS>;
const PRIZES: Engagement = { weeklyGoal: { enabled: true, cases: 3, giftCredits: 1 }, streak: { enabled: true, everyWeeks: 4, giftCredits: 1 } };

function setup(o: Opts = {}, engagement: Engagement = {}) {
  useSession.setState({ licence: claimsFor(o), online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, ...engagement } } as never });
}

async function render(variant: 'home' | 'plans' = 'home') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <CasesHero variant={variant} />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}
const remount = async () => {
  await act(async () => root?.unmount());
  host!.remove();
  await render();
};

const $ = (sel: string) => host!.querySelector<HTMLElement>(sel);
const text = (sel: string) => $(sel)?.textContent ?? null;
const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const settle = (ms = 80) => act(async () => new Promise((r) => setTimeout(r, ms)));
/** A day as the pop-ups write it ("12 Sep"; the platform's own short month name). */
const on = (ms: number, lang = 'en') => shortDate(new Date(ms).toISOString(), lang);
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');

const realMatchMedia = window.matchMedia;
const mockMedia = (opts: { phone?: boolean; reduced?: boolean }) => {
  // "reduced" means Motion set to Off (a phone that merely asks for less motion gets the gentle mode, which still moves)
  chooseMotion(opts.reduced ? 'off' : 'auto');
  window.matchMedia = ((q: string) => ({
    matches: !!opts.phone && /max-width/.test(q),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as never;
};
const vibrate = vi.fn(() => true);
let celebrate: MockInstance<typeof celebrateModule.celebrate>;
let gifts: MockInstance<typeof billingApi.gifts>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `reward-card-${++n}`;
  await openUserDb(userId);
  sessionStorage.clear();
  mockMedia({});
  vibrate.mockClear();
  celebrate = vi.spyOn(celebrateModule, 'celebrate').mockResolvedValue(true);
  gifts = vi.spyOn(billingApi, 'gifts').mockResolvedValue({ gifts: [] });
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true, writable: true });
  useNewCase.setState({ show: vi.fn() });
  useSettings.setState({ doctor: '' });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
  useBilling.setState({ subscription: null, wallet: null, plans: null, notifications: [], subState: { status: 'idle', error: null } });
  useGiftSignals.setState({ signals: [] });
  useSession.setState({ licence: null, online: true });
  await kvSet(GIFTS_SEEN_KEY, { ids: [], at: Date.now() - 24 * 3600_000 } satisfies GiftAck);
  await kvSet(MEDAL_SEEN_KEY, 1000); // every medal already looked at: nothing shines unless a test wants it
  await kvSet(LEVEL_SEEN_KEY, 'bronze');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  Reflect.deleteProperty(navigator, 'vibrate');
  celebrate.mockRestore();
  gifts.mockRestore();
  useReferral.getState().reset();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the Next reward card: its states', () => {
  it('a new user: the ring is empty, the nearest reward is the first level, the first medals are all ahead', async () => {
    setup({ level: level('bronze', 0, SILVER_NEXT) });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('25 more cases to Silver');
    expect(text('[data-testid="reward-prize"]')).toBe('Prize: +2 free credits');
    const ring = $('[data-testid="reward-ring"]')!;
    expect(ring.getAttribute('aria-valuenow')).toBe('0');
    expect(ring.getAttribute('aria-valuemax')).toBe('25');
    expect(ring.getAttribute('data-pct')).toBe('0');
    expect([...host!.querySelectorAll<HTMLElement>('[data-testid="medals"] [data-medal]')].map((m) => [m.dataset.medal, m.hasAttribute('data-reached')])).toEqual([
      ['1', false],
      ['10', false],
      ['25', false],
    ]);
    expect($('[data-testid="gifts-earned"]')).toBeNull(); // nothing earned yet: no empty line
    expect($('[data-testid="streak-row"]')).toBeNull(); // no streak yet and no numbers from the server
  });

  it('mid-level: 22 of 25 is almost there; the middle of the ring says "22" over "/25"', async () => {
    setup({ level: level('bronze', 22, SILVER_NEXT) });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('3 more cases to Silver');
    const ring = $('[data-testid="reward-ring"]')!;
    expect(ring.textContent).toBe('22/25');
    expect(ring.getAttribute('data-pct')).toBe('88');
    expect(ring.getAttribute('aria-valuetext')).toBe('3 more cases to Silver. Prize: +2 free credits');
    expect(ring.getAttribute('aria-label')).toBe('Next reward');
    // The text inside the ring is hidden from screen readers (the value text says it all).
    expect(ring.querySelector('[aria-hidden="true"]:not(svg)')).not.toBeNull();
    expect(text('[data-testid="reward-kicker"]')).toBe('Bronze level');
  });

  it('the top level with nothing else: a warm thank-you and the next medal as the goal', async () => {
    setup({ level: level('gold', 130, null) });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('You are at the top level');
    expect(text('[data-testid="reward-prize"]')).toBe('Next medal: 250 cases');
    expect(text('[data-testid="reward-note"]')).toBe('Thank you for being with us.');
    expect($('[data-testid="reward-ring"]')!.getAttribute('aria-valuemax')).toBe('250');
    expect($('[data-testid="reward-ring"]')!.getAttribute('aria-valuenow')).toBe('130');
  });

  it('the weekly goal with a gift is the nearest reward; its small ring says "1 of 3 this week"', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ weekly: { cases: 1 } }) }, PRIZES);
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('2 more cases for this week’s goal');
    expect(text('[data-testid="reward-prize"]')).toBe('Prize: +1 free credit');
    const weekly = $('[data-testid="weekly-goal"]')!;
    expect(weekly.textContent).toContain('Weekly goal');
    expect(weekly.textContent).toContain('1 of 3 this week');
    expect($('[data-testid="weekly-ring"]')!.getAttribute('aria-label')).toBe('Weekly goal: 1 of 3 new cases this week');
    expect($('[data-testid="weekly-ring"]')!.getAttribute('aria-valuenow')).toBe('1');
  });

  it('a reached weekly goal shows a tick and says so (no colour needed); the headline moves on to the next reward', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ weekly: { cases: 3, rewarded: true } }) }, PRIZES);
    await render();
    const weekly = $('[data-testid="weekly-goal"]')!;
    expect(weekly.hasAttribute('data-done')).toBe(true);
    expect(weekly.textContent).toContain('Goal reached this week');
    expect(weekly.querySelector('svg')).not.toBeNull();
    expect($('[data-testid="weekly-ring"]')!.getAttribute('aria-label')).toBe('Weekly goal reached: 3 of 3 new cases this week');
    expect(text('[data-testid="reward-headline"]')).toBe('17 more cases to Silver');
  });

  it('a streak that ONE case this week completes: that is the headline, with the streak gift as the prize', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ streak: { weeks: 3, lastWeek: WEEK - 1 } }) }, { ...PRIZES, weeklyGoal: { enabled: true, cases: 3, giftCredits: 0 } });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('One case this week completes 4 weeks in a row');
    expect(text('[data-testid="reward-prize"]')).toBe('Prize: +1 free credit');
    expect(text('[data-testid="streak"]')).toContain('3 weeks in a row');
    expect(text('[data-testid="streak"]')).toContain('Add a case this week to keep it going');
    expect($('[data-testid="streak-gift"]')).toBeNull(); // the headline already says it
  });

  it('a streak further from its gift says how far: "Streak gift in 2 weeks: +1 free"; a done week shows the tick', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ weekly: { cases: 1 }, streak: { weeks: 2, lastWeek: WEEK } }) }, PRIZES);
    await render();
    expect(text('[data-testid="streak"]')).toContain('2 weeks in a row');
    expect(text('[data-testid="streak"]')).toContain('This week is done');
    expect(text('[data-testid="streak-gift"]')).toBe('Streak gift in 2 weeks: +1 free');
  });

  it('a dentist with no streak yet is invited to start one', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf() }, PRIZES);
    await render();
    expect(text('[data-testid="streak"]')).toContain('No streak yet');
    expect(text('[data-testid="streak"]')).toContain('Add a case this week to start a streak');
  });

  it('no prizes configured (all gifts 0): the card says what is unlocked, never a prize, and the row on a phone has no "free"', async () => {
    setup({ level: level('bronze', 8, { ...SILVER_NEXT, giftCredits: 0 }) });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('17 more cases to Silver');
    expect(text('[data-testid="reward-prize"]')).toBe('Unlocks the Silver level');
    expect($('[data-testid="reward-prize"]')!.hasAttribute('data-prize')).toBe(false);
    await act(async () => root?.unmount());
    host!.remove();
    mockMedia({ phone: true });
    await render();
    expect(text('[data-testid="reward-row"]')).toBe('17 to Silver');
    await act(async () => root?.unmount());
    host!.remove();
    // With this week's numbers the weekly goal (it pays nothing, but it is a goal) is nearer than the level.
    setup({ level: level('bronze', 8, { ...SILVER_NEXT, giftCredits: 0 }), rewards: rewardsOf({ weekly: { cases: 1 } }) });
    await render();
    expect(text('[data-testid="reward-row"]')).toBe('2 for the weekly goal');
    expect(text('[data-testid="weekly-goal"]')).toContain('1 of 3 this week');
  });

  it('with no numbers from the server (an older server): the device streak and the level, no weekly goal', async () => {
    await kvSet(WEEKS_KEY, [weekKey(Date.now() - 7 * DAY), weekKey(Date.now())]);
    setup({ level: level('bronze', 8, SILVER_NEXT) }, PRIZES);
    await render();
    expect(text('[data-testid="streak"]')).toContain('2 weeks in a row');
    expect($('[data-testid="weekly-goal"]')).toBeNull();
    expect(text('[data-testid="reward-headline"]')).toBe('17 more cases to Silver');
  });

  it('an old cached config without the streak and weekly-goal settings does not break the card', async () => {
    useSession.setState({ licence: claimsFor({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ weekly: { cases: 1 }, streak: { weeks: 1, lastWeek: WEEK } }) }), online: true });
    const { streak: _s, weeklyGoal: _w, ...old } = DEFAULT_ENGAGEMENT_SETTINGS;
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: old } as never });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('17 more cases to Silver');
    expect(text('[data-testid="streak"]')).toContain('1 week in a row');
    expect($('[data-testid="weekly-goal"]')).toBeNull();
  });

  it('the invite is the last thing the card points at (every medal reached, no level)', async () => {
    useSession.setState({ licence: claimsFor({ level: level('gold', 1200, null) }), online: true });
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } } } as never });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('Invite a colleague');
    expect(text('[data-testid="reward-prize"]')).toBe('Prize: +2 free credits');
    expect(text('[data-testid="reward-note"]')).toBe('You both get free credits.');
    expect($('[data-testid="reward-ring"]')!.getAttribute('role')).toBeNull(); // nothing to count: decoration
  });

  it('works in Arabic with the Arabic plural forms, and the ring runs the other way round', async () => {
    await i18n.changeLanguage('ar');
    setup({ level: level('bronze', 22, SILVER_NEXT), rewards: rewardsOf({ weekly: { cases: 2 } }) }, { weeklyGoal: { enabled: true, cases: 3, giftCredits: 1 } });
    await render();
    expect(text('[data-testid="reward-headline"]')).toBe('بقيت حالة واحدة لبلوغ هدف هذا الأسبوع');
    expect(text('[data-testid="reward-prize"]')).toBe('الجائزة: +رصيد مجاني واحد');
    expect(text('[data-testid="weekly-goal"]')).toContain('2 من 3 هذا الأسبوع');
    expect(text('[data-testid="medals-see-all"]')).toBe('عرض الكل');
    expect(host!.querySelector('[data-testid="medals"] [data-medal="10"]')!.getAttribute('aria-label')).toBe('يد ثابتة، 10 حالات: تم تحقيقه');
    await i18n.changeLanguage('en');
    await remount();
    // The same level in Arabic: 3 -> few ("حالات"), 2 -> two ("حالتان"), 11 -> many ("حالة").
    for (const [cases, expected] of [
      [22, 'بقيت 3 حالات للوصول إلى فضي'],
      [23, 'بقيت حالتان للوصول إلى فضي'],
      [14, 'بقيت 11 حالة للوصول إلى فضي'],
    ] as const) {
      await act(async () => root?.unmount());
      host!.remove();
      await i18n.changeLanguage('ar');
      setup({ level: level('bronze', cases, SILVER_NEXT) });
      await render();
      expect(text('[data-testid="reward-headline"]')).toBe(expected);
    }
    await i18n.changeLanguage('en');
  });
});

describe('the ring', () => {
  const renderRing = async (reduced: boolean) => {
    const { renderToString } = await import('react-dom/server');
    mockMedia({ reduced });
    return renderToString(<ProgressRing value={1} max={2} size={64} stroke={6} label="x" />);
  };
  const offsetOf = (html: string) => Number(/stroke-dashoffset="([\d.]+)"/.exec(html)![1]);
  const circumference = 2 * Math.PI * ((64 - 6) / 2);

  it('fills from empty on the first paint, and is drawn at its value at once when the device asks for reduced motion', async () => {
    expect(offsetOf(await renderRing(false))).toBeCloseTo(circumference, 1); // empty: it fills a moment later
    expect(offsetOf(await renderRing(true))).toBeCloseTo(circumference / 2, 1); // half full, no animation
  });

  it('is a named progress bar with the words as its value text, and the transition is switched off for reduced motion', async () => {
    const html = await renderRing(true);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuetext="x"');
    expect(html).toContain('motion-reduce:transition-none');
  });
});

describe('the level-up moment', () => {
  it('shows "You reached Silver" with the gift once, and Got it makes it go for good (also after a restart)', async () => {
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    useBilling.setState({ notifications: [{ id: 'lv', type: 'level_reached', data: { level: 'silver', giftCredits: 2 }, readAt: null, createdAt: new Date(Date.now() - 60_000).toISOString() }] as never });
    await render();
    const moment = $('[data-testid="level-up"]')!;
    expect(moment.getAttribute('role')).toBe('status');
    expect(text('[data-testid="level-up-title"]')).toBe('You reached Silver');
    expect(text('[data-testid="gift-total"]')).toBe('+2 free credits');
    expect(moment.textContent).not.toContain('For reaching'); // the level's own gift line is not repeated under the title
    expect($('[data-testid="gift-row"]')).toBeNull(); // one panel, not two
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(true);
    // The confetti ran once for the level, and one haptic tick.
    expect(celebrate).toHaveBeenCalledWith('level');
    expect(celebrate.mock.calls.filter((c) => c[0] === 'level')).toHaveLength(1);
    expect(vibrate).toHaveBeenCalledTimes(1);
    await click($('[data-testid="gift-got-it"]'));
    await settle();
    expect($('[data-testid="level-up"]')).toBeNull();
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(false);
    expect(await kvGet(LEVEL_SEEN_KEY, null)).toBe('silver');
    await remount();
    expect($('[data-testid="level-up"]')).toBeNull();
    expect($('[data-testid="gift-row"]')).toBeNull(); // the gift was acknowledged with it
    expect(celebrate.mock.calls.filter((c) => c[0] === 'level')).toHaveLength(1); // not again
  });

  it('a level reached without a gift is just the title and Got it', async () => {
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    await render();
    expect(text('[data-testid="level-up-title"]')).toBe('You reached Silver');
    expect($('[data-testid="gift-total"]')).toBeNull();
    expect($('[data-testid="gift-got-it"]')).not.toBeNull();
  });

  it('the first look on a device only notes the level (nothing to celebrate); a lower level is noted quietly', async () => {
    await kvSet(LEVEL_SEEN_KEY, null);
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    await render();
    expect($('[data-testid="level-up"]')).toBeNull();
    expect(await kvGet(LEVEL_SEEN_KEY, null)).toBe('silver');
    expect(celebrate).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
    await kvSet(LEVEL_SEEN_KEY, 'gold');
    await remount();
    expect($('[data-testid="level-up"]')).toBeNull();
    expect(await kvGet(LEVEL_SEEN_KEY, null)).toBe('silver');
  });

  it('with celebrations off the moment is not shown (it is only noted)', async () => {
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) }, { celebrations: false });
    await render();
    expect($('[data-testid="level-up"]')).toBeNull();
  });

  it('no haptic tick under reduced motion (the panel itself still shows)', async () => {
    mockMedia({ reduced: true });
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    await render();
    expect($('[data-testid="level-up"]')).not.toBeNull();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('on a phone it opens the box by itself even for a level without a gift (a saved "closed" is not touched)', async () => {
    mockMedia({ phone: true });
    await kvSet(REWARDS_OPEN_KEY, false);
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    await render();
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="level-up"]')).not.toBeNull();
    expect(await kvGet(REWARDS_OPEN_KEY, true)).toBe(false);
    await click($('[data-testid="gift-got-it"]'));
    await settle(120);
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    await render();
    expect(text('[data-testid="level-up-title"]')).toBe('وصلت إلى فضي');
    await i18n.changeLanguage('en');
  });
});

describe('streak and weekly-goal gifts from the licence card', () => {
  const recent = (id: string, kind: 'streak' | 'weekly', cases = 1, ago = 60_000) => ({ id, kind, cases, at: Date.now() - ago });

  it('a weekly-goal gift shows the gift row with its reason, once; Got it keeps it away, even when the wallet later reports the same row', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 1, recent: [recent('w1', 'weekly')] }) }, PRIZES);
    await render();
    const row = $('[data-testid="gift-row"]')!;
    expect(row.textContent).toContain('+1 free credit');
    expect(row.textContent).toContain('You reached this week’s goal');
    await click($('[data-testid="gift-got-it"]'));
    await settle();
    expect($('[data-testid="gift-row"]')).toBeNull();
    // The wallet answer arrives with the same row (same id): still nothing new.
    useBilling.setState({ wallet: { balance: 0, negative: false, pricePerCase: 500, casesLeft: 0, giftsEarned: 1, enabled: true, minTopup: 0, topupAmounts: [], tiers: [], level: null, currency: 'EGP', ledger: [{ id: 'w1', kind: 'bonus', amount: 500, caseRef: null, cycle: null, paymentRequestId: null, levelId: null, createdAt: new Date(Date.now() - 60_000).toISOString() }] } as never });
    await settle();
    expect($('[data-testid="gift-row"]')).toBeNull();
  });

  it('a streak gift is worded as such, and two gifts stack into one total', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 3, recent: [recent('s1', 'streak', 1, 120_000), recent('w1', 'weekly', 2, 60_000)] }) }, PRIZES);
    await render();
    expect(text('[data-testid="gift-total"]')).toBe('+3 free credits');
    const lines = [...host!.querySelectorAll('[data-testid="gift-line"]')].map((l) => l.textContent);
    expect(lines).toEqual(['+2 · You reached this week’s goal', '+1 · For keeping your streak going']);
  });

  it('a gift that arrives while the app is open gets the happy moment (confetti and a tick); the first card seen does not', async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 1, recent: [recent('w1', 'weekly')] }) }, PRIZES);
    await render();
    expect(celebrate).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
    await act(async () => useSession.setState({ licence: claimsFor({ level: level('bronze', 9, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 2, recent: [recent('s1', 'streak', 1, 1000), recent('w1', 'weekly')] }) }) }));
    expect(celebrate).toHaveBeenCalledWith('credits');
    expect(vibrate).toHaveBeenCalledTimes(1);
    // The same card again: nothing more.
    await act(async () => useSession.setState({ licence: claimsFor({ level: level('bronze', 9, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 2, recent: [recent('s1', 'streak', 1, 1000), recent('w1', 'weekly')] }) }) }));
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 1, recent: [recent('s1', 'streak')] }) }, PRIZES);
    await render();
    expect($('[data-testid="gift-row"]')!.textContent).toContain('لأنك واصلت سلسلتك');
    await i18n.changeLanguage('en');
  });
});

describe('the medals pop-up', () => {
  it('"See all" lists all eight medals with their names, what is reached, how far the next ones are, and the day when this device saw one reached', async () => {
    const day = Date.UTC(2026, 8, 12, 10);
    await kvSet(MEDAL_DATES_KEY, { '25': day });
    setup({ level: level('bronze', 26, SILVER_NEXT) });
    await render();
    await click($('[data-testid="medals-see-all"]'));
    await settle(220);
    const d = dialog()!;
    expect(d.textContent).toContain('Your medals');
    const rows = [...d.querySelectorAll<HTMLElement>('li[data-medal]')];
    expect(rows.map((r) => r.dataset.medal)).toEqual(['1', '10', '25', '50', '100', '250', '500', '1000']);
    expect(rows.map((r) => r.hasAttribute('data-reached'))).toEqual([true, true, true, false, false, false, false, false]);
    expect(rows[0]!.textContent).toContain('First case');
    expect(rows[0]!.textContent).toContain('Reached'); // no day known for this one
    expect(rows[2]!.textContent).toContain('Growing skill');
    expect(rows[2]!.textContent).toContain(`Reached ${on(day)}`);
    expect(rows[3]!.textContent).toContain('Trusted name');
    expect(rows[3]!.textContent).toContain('24 more cases');
    expect(rows[7]!.textContent).toContain('Legend');
    expect(d.querySelector('[data-testid="medals-next"]')!.textContent).toBe('Next: Trusted name: 24 more cases');
  });

  it('every medal reached: the pop-up says thank you', async () => {
    setup({ level: level('gold', 1200, null) });
    await render();
    await click($('[data-testid="medals-see-all"]'));
    await settle(220);
    expect(dialog()!.querySelector('[data-testid="medals-next"]')!.textContent).toBe('You have every medal. Thank you!');
  });
});

describe('the gift history pop-up', () => {
  const open = async () => {
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 9 }) }, PRIZES);
    await render();
    await click($('[data-testid="gifts-earned"]'));
    await settle(220);
  };
  const body = () => dialog()!.querySelector<HTMLElement>('[data-testid="gift-history"]')!;

  it('asks the server only when it opens, and lists the gifts newest first: what, how many, when', async () => {
    gifts.mockResolvedValue({
      gifts: [
        { id: 'a', kind: 'level', cases: 2, levelId: 'silver', at: Date.UTC(2026, 8, 12, 10) },
        { id: 'b', kind: 'streak', cases: 1, at: Date.UTC(2026, 8, 5, 10) },
        { id: 'c', kind: 'weekly', cases: 1, at: Date.UTC(2026, 7, 29, 10) },
        { id: 'd', kind: 'invite', cases: 2, at: Date.UTC(2026, 7, 20, 10) },
        { id: 'e', kind: 'campaign', cases: 3, at: Date.UTC(2026, 7, 1, 10) },
      ],
    });
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 9 }) }, PRIZES);
    await render();
    expect(text('[data-testid="gifts-earned"]')).toBe('9 free credits earned so far');
    expect(gifts).not.toHaveBeenCalled(); // never on the page
    await click($('[data-testid="gifts-earned"]'));
    await settle(220);
    expect(gifts).toHaveBeenCalledTimes(1);
    const rows = [...body().querySelectorAll('li')].map((li) => li.textContent);
    expect(rows).toEqual([
      `Reached Silver · +2 credits · ${on(Date.UTC(2026, 8, 12, 10))}`,
      `4 weeks in a row · +1 credit · ${on(Date.UTC(2026, 8, 5, 10))}`,
      `Weekly goal · +1 credit · ${on(Date.UTC(2026, 7, 29, 10))}`,
      `Invited a colleague · +2 credits · ${on(Date.UTC(2026, 7, 20, 10))}`,
      `A gift from CaseCapture · +3 credits · ${on(Date.UTC(2026, 7, 1, 10))}`,
    ]);
  });

  it('is a loading state first, with a status for screen readers', async () => {
    gifts.mockImplementation(() => new Promise(() => undefined));
    await open();
    expect(body().querySelector('[role="status"]')!.textContent).toBe('Loading your gifts');
    expect(body().querySelector('li')).toBeNull();
  });

  it('empty: "No gifts yet. Your first one is N cases away." with the distance to the nearest prize', async () => {
    gifts.mockResolvedValue({ gifts: [] });
    await open();
    expect(body().textContent).toContain('No gifts yet. Your first one is 3 cases away.'); // the weekly goal (3 away) is nearer than the level (17)
  });

  it('empty with no prize in reach: the plain sentence', async () => {
    gifts.mockResolvedValue({ gifts: [] });
    setup({ level: level('bronze', 8, { ...SILVER_NEXT, giftCredits: 0 }), rewards: rewardsOf({ giftsEarned: 9 }) });
    await render();
    await click($('[data-testid="gifts-earned"]'));
    await settle(220);
    expect(body().textContent).toContain('No gifts yet. They show here when you earn them.');
  });

  it('error: says so and Try again loads it', async () => {
    gifts.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ gifts: [{ id: 'a', kind: 'weekly', cases: 1, at: Date.UTC(2026, 8, 12, 10) }] });
    await open();
    expect(body().querySelector('[role="alert"]')!.textContent).toContain('We could not load your gifts.');
    await click([...body().querySelectorAll('button')].find((b) => b.textContent === 'Try again'));
    await settle(80);
    expect(gifts).toHaveBeenCalledTimes(2);
    expect(body().querySelector('li')!.textContent).toBe(`Weekly goal · +1 credit · ${on(Date.UTC(2026, 8, 12, 10))}`);
  });

  it('offline: no request is made and it says so; it loads by itself when the connection is back', async () => {
    gifts.mockResolvedValue({ gifts: [] });
    useSession.setState({ online: false });
    setup({ level: level('bronze', 8, SILVER_NEXT), rewards: rewardsOf({ giftsEarned: 9 }) }, PRIZES);
    useSession.setState({ online: false });
    await render();
    await click($('[data-testid="gifts-earned"]'));
    await settle(220);
    expect(gifts).not.toHaveBeenCalled();
    expect(body().querySelector('[role="alert"]')!.textContent).toContain('You are offline.');
    expect([...body().querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
    await act(async () => useSession.setState({ online: true }));
    await settle(80);
    expect(gifts).toHaveBeenCalledTimes(1);
    expect(body().querySelector('[role="alert"]')).toBeNull();
  });

  it('a network failure that the transport calls "offline" reads as offline', async () => {
    const { ApiError } = await import('@/features/auth/api');
    gifts.mockRejectedValue(new ApiError(0, 'offline', 'offline'));
    await open();
    expect(body().textContent).toContain('You are offline.');
  });

  it('works in Arabic with the Arabic plural of the cases', async () => {
    await i18n.changeLanguage('ar');
    gifts.mockResolvedValue({
      gifts: [
        { id: 'a', kind: 'weekly', cases: 2, at: Date.UTC(2026, 8, 12, 10) },
        { id: 'b', kind: 'invite', cases: 5, at: Date.UTC(2026, 8, 10, 10) },
        { id: 'c', kind: 'campaign', cases: 11, at: Date.UTC(2026, 8, 1, 10) },
      ],
    });
    await open();
    const rows = [...body().querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(rows[0]).toContain('الهدف الأسبوعي');
    expect(rows[0]).toContain('+2 رصيد');
    expect(rows[1]).toContain('+5 رصيد');
    expect(rows[2]).toContain('+11 رصيد');
    await i18n.changeLanguage('en');
  });
});

describe('the level-up moment: Invite beside Got it', () => {
  const reach = async () => {
    await kvSet(LEVEL_SEEN_KEY, 'bronze');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    useBilling.setState({ notifications: [{ id: 'lv', type: 'level_reached', data: { level: 'silver', giftCredits: 2 }, readAt: null, createdAt: new Date(Date.now() - 60_000).toISOString() }] as never });
    await render();
  };

  it('has an Invite button next to Got it; Got it stays the primary (navy, last) action', async () => {
    await reach();
    const invite = $('[data-testid="level-up-invite"]') as HTMLButtonElement;
    const gotIt = $('[data-testid="gift-got-it"]') as HTMLButtonElement;
    expect(invite).not.toBeNull();
    expect(invite.textContent).toBe('Invite +2'); // the owner's number, the same wording as the chip on a phone
    expect(invite.getAttribute('aria-label')).toBe('Invite a colleague, get 2 free credits');
    expect(invite.getAttribute('aria-haspopup')).toBe('dialog');
    expect(invite.parentElement).toBe(gotIt.parentElement);
    expect(invite.compareDocumentPosition(gotIt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // Got it is last
    expect(gotIt.getAttribute('data-pill')).toBe('solid'); // the strong one
    expect(invite.getAttribute('data-pill')).toBe('onGold'); // the quiet one
    expect(invite.className).toContain('after:-inset-y-2'); // the 28px pill keeps a 44px touch area
  });

  it('opens the one invite pop-up without taking the moment away, and Got it still dismisses it', async () => {
    await reach();
    await click($('[data-testid="level-up-invite"]'));
    await settle(200);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    expect($('[data-testid="level-up"]')).not.toBeNull();
    useInviteDialog.getState().set(false);
    await settle(200);
    await click($('[data-testid="gift-got-it"]'));
    await settle();
    expect($('[data-testid="level-up"]')).toBeNull();
  });

  it('is not there when invites are off, or the data has not loaded', async () => {
    for (const patch of [{ data: { ...READY, enabled: false }, state: 'ready' as const }, { data: null, state: 'loading' as const }]) {
      useReferral.setState(patch);
      await reach();
      expect($('[data-testid="level-up"]')).not.toBeNull();
      expect($('[data-testid="level-up-invite"]')).toBeNull();
      expect($('[data-testid="gift-got-it"]')).not.toBeNull();
      await act(async () => root?.unmount());
      host!.remove();
      root = host = null;
    }
  });

  it('is just "Invite" when there is nothing in it for the inviter, and not shown on a plain gift row', async () => {
    useReferral.setState({ data: { ...READY, inviterCredits: 0 } });
    await reach();
    expect($('[data-testid="level-up-invite"]')!.textContent).toBe('Invite');
    expect($('[data-testid="level-up-invite"]')!.getAttribute('aria-label')).toBe('Invite a colleague');
    await act(async () => root?.unmount());
    host!.remove();
    root = host = null;
    useReferral.setState({ data: READY });
    await kvSet(LEVEL_SEEN_KEY, 'silver');
    setup({ level: level('silver', 26, { ...GOLD_NEXT }) });
    useBilling.setState({ notifications: [{ id: 'g1', type: 'referral_reward', data: { role: 'inviter', credits: 2, amount: 1000, trigger: 'first_export' }, readAt: null, createdAt: new Date(Date.now() - 60_000).toISOString() }] as never });
    await render();
    expect($('[data-testid="gift-row"]')).not.toBeNull();
    expect($('[data-testid="level-up-invite"]')).toBeNull();
  });

  it('works in Arabic, on a phone too (open row: the moment is in the card)', async () => {
    await i18n.changeLanguage('ar');
    mockMedia({ phone: true });
    await reach();
    const invite = $('[data-testid="level-up-invite"]')!;
    expect(invite.textContent).toBe('ادع +2');
    expect(invite.getAttribute('aria-label')).toBe(i18n.t('invite.headline', { count: 2 }));
    expect($('[data-testid="level-up"]')!.contains(invite)).toBe(true);
    await i18n.changeLanguage('en');
  });
});
