import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, type LevelInfo, type LicenceClaims, type ReferralDto, type SubscriptionResponse, type WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useBilling } from '@/features/billing/store';
import { useCheckout } from '@/features/billing/checkoutStore';
import { useReferral } from '@/features/referral/store';
import { useNewCase } from '@/features/cases/newCase';
import { useSettings } from '@/app/stores';
import { weekKey, WEEKS_KEY } from '@/features/engagement/weekStreak';
import { CasesHero } from './CasesHero';

const DAY = 24 * 60 * 60 * 1000;
const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const SILVER: LevelInfo = { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, cases: 8, next: { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 25, giftCredits: 2 } };

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let where = '';
const showNew = vi.fn();

function Where() {
  const loc = useLocation();
  where = `${loc.pathname}${loc.hash}`;
  return null;
}

interface Opts {
  plan?: { limit: number | null; used: number; bonus?: number; endsInDays?: number };
  trial?: { limit: number; used: number };
  balance?: number;
  walletOff?: boolean;
  noWallet?: boolean;
  level?: LevelInfo;
}
const nowMs = () => Date.now();

function claimsFor(o: Opts): LicenceClaims {
  const plan = o.plan;
  const trial = o.trial ?? { limit: 3, used: 0 };
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: plan ? { id: 'pro', name: 'Monthly plan', billing: 'monthly' } : { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: plan
      ? { monthlyLimit: plan.limit, usedThisPeriod: plan.used, periodStart: nowMs() - 10 * DAY, periodEnd: nowMs() + 20 * DAY, bonusRemaining: plan.bonus ?? 0, trialLimit: 3, trialUsed: 3, isTrial: false }
      : { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: trial.limit, trialUsed: trial.used, isTrial: true },
    subscriptionEnd: plan ? nowMs() + (plan.endsInDays ?? 20) * DAY : null,
    countRule: 'export',
    ...(o.noWallet ? {} : { wallet: { balance: o.balance ?? 0, pricePerCase: 500, enabled: !o.walletOff } }),
    ...(o.level ? { level: o.level } : {}),
    offlineUntil: nowMs() + DAY,
    serverTime: nowMs(),
    iat: 0,
    exp: 0,
  };
}

function setup(o: Opts = {}, engagement: Partial<typeof DEFAULT_ENGAGEMENT_SETTINGS> = {}) {
  useSession.setState({ licence: claimsFor(o), online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, ...engagement } } as never });
}

async function render(variant: 'home' | 'plans' = 'home', props: { onSeePlans?: () => void } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Where />
        <CasesHero variant={variant} {...props} />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}

const $ = (sel: string) => host!.querySelector<HTMLElement>(sel);
const text = () => host!.textContent ?? '';
const button = (label: string | RegExp) => [...host!.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;
const bar = (id: string) => $(`[data-testid="bar-${id}"]`)!;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `hero-ui-${++n}`;
  await openUserDb(userId);
  sessionStorage.clear();
  showNew.mockClear();
  where = '';
  useNewCase.setState({ show: showNew });
  useSettings.setState({ doctor: '' });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
  useBilling.setState({ subscription: null, wallet: null, plans: null, subState: { status: 'idle', error: null } });
  useCheckout.setState({ target: null });
  useSession.setState({ licence: null, online: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('CasesHero on Home', () => {
  it('greets the dentist by name, in the page heading, with the total, the New case button and the invite chip', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const h1 = host!.querySelector('h1')!;
    expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Yousef$/);
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    expect($('[aria-live="polite"]')!.textContent).toBe('12 cases ready to use');
    expect(host!.querySelector('svg[aria-label="CaseCapture"]')).not.toBeNull();
    expect(button('Start a new case') ?? button(/new case/i)).toBeDefined();
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(1);
    expect(host!.querySelector('[data-invite-chip]')!.textContent).toBe('Invite & get 2 free cases');
    // The section is named by the heading.
    expect(host!.querySelector('section')!.getAttribute('aria-labelledby')).toBe(h1.id);
  });

  it('does not double the title when the name already has Dr., and has no name part when none is saved', async () => {
    useSettings.setState({ doctor: 'Dr. Mona' });
    setup({ plan: { limit: 5, used: 1 } });
    await render();
    expect(host!.querySelector('h1')!.textContent).toMatch(/, Dr\. Mona$/);
    act(() => root?.unmount());
    host!.remove();
    useSettings.setState({ doctor: '' });
    await render();
    expect(host!.querySelector('h1')!.textContent).toMatch(/^Good (morning|afternoon|evening)$/);
  });

  it('the New case button opens the new-case dialog', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render();
    await act(async () => button(/new case/i)!.click());
    expect(showNew).toHaveBeenCalledTimes(1);
  });

  it('the owner example: plan 0 of 5 and 12 credits; the credits bar says it is next; every bar is a progressbar with a spoken text', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const plan = bar('plan');
    expect(plan.textContent).toContain('0 of 5 left');
    expect(plan.textContent).toContain('Used up, now using your credits');
    expect(plan.textContent).not.toContain('Next case uses this');
    expect(plan.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('Monthly plan: 0 of 5 cases left');
    const credits = bar('credits');
    expect(credits.textContent).toContain('12 credits');
    expect(credits.textContent).toContain('Never expire');
    expect(credits.textContent).toContain('Next case uses this');
    expect(credits.getAttribute('data-next')).toBe('');
    expect(credits.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('Credits wallet: 12 credits');
    expect(host!.querySelectorAll('[data-next]')).toHaveLength(1);
    // Level strip: 8 of 25, the next level and its gift.
    const level = $('[data-testid="level-bar"]')!;
    expect(level.textContent).toContain('Bronze level');
    expect(level.textContent).toContain('8 of 25 cases');
    expect(level.textContent).toContain('17 more cases to Silver: +2 free cases');
    expect(level.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('8');
  });

  it('the bars start empty and then fill (first paint), and the widths match the model', async () => {
    setup({ plan: { limit: 10, used: 4 }, balance: 1500 });
    await render();
    const fill = bar('plan').querySelector<HTMLElement>('[data-pct]')!;
    expect(fill.dataset.pct).toBe('60');
    expect(fill.style.width).toBe('60%');
  });

  it('Renew goes to the plans when their prices are not loaded, and opens that plan\'s checkout when they are', async () => {
    setup({ plan: { limit: 5, used: 4 }, balance: 0 });
    await render();
    expect(bar('plan').getAttribute('data-tone')).toBe('low');
    await act(async () => button('Renew')!.click());
    expect(where).toBe('/subscription#plans');
    expect(useCheckout.getState().target).toBeNull();

    act(() => root?.unmount());
    host!.remove();
    useBilling.setState({ plans: { plans: [{ code: 'pro', name: { en: 'Monthly plan', ar: 'الشهرية' }, casesPerMonth: 5 }] } as never });
    await render();
    await act(async () => button('Renew')!.click());
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', planCode: 'pro', billing: 'monthly' });
  });

  it('Recharge opens the credits checkout', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    await act(async () => button('Recharge')!.click());
    expect(useCheckout.getState().target).toEqual({ kind: 'topup', topupAmount: 0 });
  });

  it('Recharge and Renew are switched off with a reason while offline', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    useSession.setState({ online: false });
    await render();
    expect(button('Recharge')!.disabled).toBe(true);
    expect(button('Recharge')!.title).toBe('Needs an internet connection');
    expect(button('Renew')!.disabled).toBe(true);
  });

  it('a free trial dentist with one case left gets See plans, which goes to the plans', async () => {
    setup({ trial: { limit: 3, used: 2 }, walletOff: true });
    await render();
    expect(bar('trial').textContent).toContain('1 of 3 left');
    expect(bar('trial').textContent).toContain('Next case uses this');
    await act(async () => button('See plans')!.click());
    expect(where).toBe('/subscription#plans');
  });

  it('nothing left: says so, with Recharge and See plans', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0 });
    await render();
    expect(text()).toContain('Nothing covers your next case');
    expect($('[data-testid="notice-recharge"]')).not.toBeNull();
    await act(async () => $('[data-testid="notice-plans"]')!.click());
    expect(where).toBe('/subscription#plans');
    expect(host!.querySelectorAll('[data-next]')).toHaveLength(0);
    expect($('[aria-live="polite"]')!.textContent).toBe('0 cases ready to use');
  });

  it('an unlimited plan reads "Unlimited"', async () => {
    setup({ plan: { limit: null, used: 30 }, balance: 0 });
    await render();
    expect($('[aria-live="polite"]')!.textContent).toBe('Unlimited cases ready to use');
    expect(bar('plan').textContent).toContain('Unlimited');
    expect(bar('plan').querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('Monthly plan: unlimited cases');
  });

  it('an old licence card without a wallet or a level shows the plan and nothing broken', async () => {
    setup({ plan: { limit: 5, used: 2 }, noWallet: true });
    await render();
    expect(host!.querySelectorAll('[data-testid^="bar-"]')).toHaveLength(1);
    expect($('[data-testid="level-bar"]')).toBeNull();
    expect($('[aria-live="polite"]')!.textContent).toBe('3 cases ready to use');
  });

  it('shows the streak and the medals; this week not done yet says how to keep the streak', async () => {
    const last = weekKey(Date.now() - 7 * DAY);
    const before = weekKey(Date.now() - 14 * DAY);
    await kvSet(WEEKS_KEY, [before, last]);
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26, id: 'silver' } });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    const streak = $('[data-testid="streak"]')!;
    expect(streak.textContent).toContain('2 weeks in a row');
    expect(streak.textContent).toContain('Export a case this week to keep it going');
    const medals = [...host!.querySelectorAll<HTMLElement>('[data-medal]')];
    expect(medals.map((m) => m.dataset.medal)).toEqual(['1', '10', '25', '50', '100']);
    expect(medals.map((m) => m.hasAttribute('data-reached'))).toEqual([true, true, true, false, false]);
    expect(medals.find((m) => m.hasAttribute('data-latest'))!.dataset.medal).toBe('25');
    expect(medals[2]!.getAttribute('aria-label')).toBe('25 cases: reached');
    expect(medals[3]!.getAttribute('aria-label')).toBe('50 cases: 24 to go');
    expect(medals[0]!.getAttribute('aria-label')).toBe('1 case: reached');
  });

  it('this week done: the streak says so', async () => {
    await kvSet(WEEKS_KEY, [weekKey(Date.now())]);
    setup({ plan: { limit: 5, used: 1 } });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="streak"]')!.textContent).toContain('1 week in a row');
    expect($('[data-testid="streak"]')!.textContent).toContain('This week is done');
  });

  it('celebrations off hide the streak and the medals', async () => {
    await kvSet(WEEKS_KEY, [weekKey(Date.now())]);
    setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { celebrations: false });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="streak"]')).toBeNull();
    expect($('[data-testid="medals"]')).toBeNull();
    expect($('[data-testid="level-bar"]')).not.toBeNull();
  });

  it('levels off hide the level bar', async () => {
    setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } });
    await render();
    expect($('[data-testid="level-bar"]')).toBeNull();
  });

  it('shows the greeting and the New case button while the licence is not there yet, with a loading placeholder for the numbers', async () => {
    await render();
    expect(host!.querySelector('h1')).not.toBeNull();
    expect(button(/new case/i)).toBeDefined();
    expect($('[role="status"][aria-label="Loading your cases"]')).not.toBeNull();
    expect(host!.querySelector('section')!.getAttribute('aria-busy')).toBe('true');
  });

  it('works in Arabic: Arabic words, Arabic plurals and a right-to-left flipped marker', async () => {
    await i18n.changeLanguage('ar');
    useSettings.setState({ doctor: 'يوسف' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    expect(host!.querySelector('h1')!.textContent).toMatch(/، د\. يوسف$/);
    expect($('[aria-live="polite"]')!.textContent).toBe(i18n.t('hero.total', { count: 12 }));
    expect($('[aria-live="polite"]')!.textContent).toContain('حالة جاهزة للاستخدام');
    expect(bar('credits').textContent).toContain(i18n.t('hero.nextCase'));
    expect(bar('credits').querySelector('svg.rtl\\:-scale-x-100')).not.toBeNull();
    expect(button(i18n.t('hero.recharge'))).toBeDefined();
    await i18n.changeLanguage('en');
  });
});

describe('CasesHero on the Plans page', () => {
  it('is only the numbers: no logo, no greeting heading, no New case, no invite chip', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render('plans');
    expect(host!.querySelector('h1')).toBeNull();
    expect(host!.querySelector('h2')).toBeNull();
    expect(host!.querySelector('svg[aria-label="CaseCapture"]')).toBeNull();
    expect(button(/new case/i)).toBeUndefined();
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
    expect(host!.querySelector('section')!.getAttribute('aria-label')).toBe('Your cases');
    expect($('[aria-live="polite"]')!.textContent).toBe('12 cases ready to use');
    expect(bar('credits').textContent).toContain('Next case uses this');
  });

  it('See plans calls the page\'s own scroll when it gives one', async () => {
    setup({ trial: { limit: 3, used: 3 }, balance: 0 });
    const scroll = vi.fn();
    await render('plans', { onSeePlans: scroll });
    await act(async () => $('[data-testid="notice-plans"]')!.click());
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(where).toBe('/');
  });

  it('uses the server answers once the page has loaded them: the queued plan, the gift cases and a negative balance', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    const sub = {
      current: { planCode: 'pro', planName: { en: 'Pro', ar: 'برو' }, billing: 'monthly', endsAt: new Date(Date.now() + 20 * DAY).toISOString() },
      usage: { monthlyLimit: 5, usedThisPeriod: 5, periodEnd: new Date(Date.now() + 20 * DAY).toISOString(), bonusRemaining: 0 },
      trial: { limit: 3, used: 3 },
      scheduled: [{ planName: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: '2026-11-01T00:00:00.000Z' }],
    } as unknown as SubscriptionResponse;
    const wallet = { balance: -300, negative: true, pricePerCase: 500, casesLeft: 0, giftsEarned: 4, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: null, currency: 'EGP', ledger: [] } as WalletResponse;
    useBilling.setState({ subscription: sub, wallet });
    await render('plans');
    expect(text()).toContain('Next: Pro Plus starts');
    expect(text()).toContain('Your credits are below zero');
    expect(bar('plan').textContent).toContain('Pro');
    expect(bar('credits').textContent).toContain('4 gift cases earned so far');
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('shows a loading placeholder, and an error with Retry when the plan could not be loaded', async () => {
    await render('plans');
    expect($('[role="status"][aria-label="Loading your cases"]')).not.toBeNull();
    act(() => root?.unmount());
    host!.remove();
    const retry = vi.fn(async () => undefined);
    useBilling.setState({ subState: { status: 'error', error: 'network' }, loadSubscription: retry });
    await render('plans');
    expect($('[role="alert"]')!.textContent).toContain('We could not load your plan');
    await act(async () => button('Try again')!.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
