import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, type LevelInfo, type LicenceClaims, type ReferralDto, type SubscriptionResponse, type WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvDelete, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useBilling } from '@/features/billing/store';
import { useCheckout } from '@/features/billing/checkoutStore';
import { useReferral } from '@/features/referral/store';
import { useNewCase } from '@/features/cases/newCase';
import { useSettings } from '@/app/stores';
import { weekKey, WEEKS_KEY } from '@/features/engagement/weekStreak';
import { CasesHero } from './CasesHero';
import { ALMOST_SEEN_KEY, GIFTS_SEEN_KEY, MEDAL_SEEN_KEY, REWARDS_OPEN_KEY } from './useRewards';
import { useGiftSignals, type GiftAck } from './rewardSignals';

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
  useBilling.setState({ subscription: null, wallet: null, plans: null, notifications: [], subState: { status: 'idle', error: null } });
  useGiftSignals.setState({ signals: [] });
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

  it('Renew opens the "how long?" pop-up right here, with or without the prices loaded, and never changes the page', async () => {
    setup({ plan: { limit: 5, used: 4 }, balance: 0 });
    await render();
    expect(bar('plan').getAttribute('data-tone')).toBe('low');
    // Home: the prices are not loaded yet. The pop-up loads them itself.
    expect(useBilling.getState().plans).toBeNull();
    await act(async () => button('Renew')!.click());
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });

    useCheckout.setState({ target: null });
    useBilling.setState({ plans: { plans: [{ code: 'pro', name: { en: 'Monthly plan', ar: 'الشهرية' }, casesPerMonth: 5 }] } as never });
    await act(async () => button('Renew')!.click());
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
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

  // Prices already on screen's store (the hero does not load them itself): n plans, so the "one plan" rule can be decided without a network.
  const withPlans = (codes: string[]) =>
    useBilling.setState({
      plans: { plans: codes.map((code) => ({ code, name: { en: code, ar: code }, priceMonthly: 10_000, priceYearly: null, casesPerMonth: 15, yearlyBonusCases: 0 })), packs: [] } as never,
      plansState: { status: 'ready', error: null },
    });

  it('a free trial dentist with one case left gets See plans, which goes to the plans when there are several to compare', async () => {
    setup({ trial: { limit: 3, used: 2 }, walletOff: true });
    withPlans(['monthly', 'pro']);
    await render();
    expect(bar('trial').textContent).toContain('1 of 3 left');
    expect(bar('trial').textContent).toContain('Next case uses this');
    await act(async () => button('See plans')!.click());
    expect(where).toBe('/subscription#plans');
    expect(useCheckout.getState().target).toBeNull();
  });

  it('a free trial dentist, with exactly one paid plan on offer, gets the "Choose your plan" pop-up right here (bar and notice alike)', async () => {
    setup({ trial: { limit: 3, used: 2 }, walletOff: true });
    withPlans(['monthly']);
    await render();
    await act(async () => button('See plans')!.click());
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });
    useCheckout.setState({ target: null });
    act(() => root?.unmount());
    host!.remove();
    setup({ trial: { limit: 3, used: 3 }, balance: 0 });
    await render();
    await act(async () => $('[data-testid="notice-plans"]')!.click());
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });
    expect($('[data-testid="notice-plans"]')!.textContent).toBe('See plans');
  });

  it('on the Plans page the plans are right there: a trial dentist’s See plans scrolls to them even with one plan', async () => {
    setup({ trial: { limit: 3, used: 3 }, balance: 0 });
    withPlans(['monthly']);
    const scroll = vi.fn();
    await render('plans', { onSeePlans: scroll });
    await act(async () => $('[data-testid="notice-plans"]')!.click());
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(useCheckout.getState().target).toBeNull();
  });

  it('nothing left: says so, with Recharge and See plans', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0 });
    await render();
    expect(text()).toContain('Nothing covers your next case');
    expect($('[data-testid="notice-recharge"]')).not.toBeNull();
    // A dentist on a plan renews right here: the same pop-up, no page change, and the button says so.
    expect($('[data-testid="notice-plans"]')!.textContent).toBe('Renew plan');
    await act(async () => $('[data-testid="notice-plans"]')!.click());
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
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
    expect($('[data-testid="gifts-earned"]')!.textContent).toBe('4 gift cases earned so far');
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

/* ------------------------------ the compact layout ------------------------------ */

describe('CasesHero compact layout', () => {
  it('top line, in order: logo mark, greeting, the total, the invite chip, New case', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const top = $('[data-testid="hero-top"]')!;
    const logo = top.querySelector('svg[aria-label="CaseCapture"]');
    const parts = [logo, top.querySelector('h1'), top.querySelector('[aria-live="polite"]'), top.querySelector('[data-invite-chip]'), [...top.querySelectorAll('button')].find((b) => /new case/i.test(b.textContent ?? ''))];
    expect(parts.every(Boolean)).toBe(true);
    for (let i = 0; i < parts.length - 1; i++) expect(parts[i]!.compareDocumentPosition(parts[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    // The mark, not the full logo: a roughly square view box.
    const [, , w, h] = logo!.getAttribute('viewBox')!.split(' ').map(Number);
    expect(w! / h!).toBeLessThan(1.6);
    // Greeting and total share one line group.
    expect(top.querySelector('h1')!.parentElement).toBe(top.querySelector('[aria-live="polite"]')!.parentElement);
  });

  it('the body is two columns from 768px up: bars on the left, the rewards box on the right, no width cap', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const body = $('[data-testid="hero-body"]')!;
    expect(body.className).toContain('md:grid-cols-[1.2fr_1fr]');
    expect(body.children).toHaveLength(2);
    expect(body.children[0]).toBe($('[data-testid="hero-bars"]'));
    expect(body.children[1]).toBe($('[data-testid="rewards"]'));
    expect(host!.innerHTML).not.toContain('max-w-[720px]');
  });

  it('without anything to reward (no level, celebrations off) the bars take the whole width', async () => {
    setup({ plan: { limit: 5, used: 1 } }, { celebrations: false });
    await render();
    expect($('[data-testid="rewards"]')).toBeNull();
    expect($('[data-testid="hero-body"]')!.className).not.toContain('grid-cols-[');
  });

  it('each bar is a tight block: name and value on one row, then one line with the info, the tag and the pill button', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const plan = bar('plan');
    const renew = plan.querySelector<HTMLElement>('[data-testid="action-plan-renew"]')!;
    const info = [...plan.querySelectorAll('p')].find((p) => /Used up/.test(p.textContent ?? ''))!;
    expect(renew.parentElement).toBe(info.parentElement);
    expect(info.textContent).toMatch(/^ends \d+ \w+ · Used up, now using your credits$/);
    const recharge = bar('credits').querySelector<HTMLElement>('[data-testid="action-credits-recharge"]')!;
    const line = recharge.parentElement!;
    expect(line.textContent).toContain('Never expire');
    expect(line.textContent).toContain('Next case uses this');
    // Looks like a small pill but keeps a 44px touch target (28px + 8px above and below).
    expect(renew.className).toContain('h-7');
    expect(renew.className).toContain('after:-inset-y-2');
    // Slim 6px bars.
    expect(plan.querySelector('[role="progressbar"]')!.className).toContain('h-1.5');
  });

  it('the Plans page uses the same body, with the total first and no greeting', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render('plans');
    expect($('[data-testid="hero-top"]')).toBeNull();
    expect($('[data-testid="hero-body"]')!.className).toContain('md:grid-cols-[1.2fr_1fr]');
    expect(host!.querySelector('section')!.firstElementChild!.getAttribute('aria-live')).toBe('polite');
    expect($('[data-testid="rewards"]')).not.toBeNull();
  });
});

/* ------------------------------ the rewards box ------------------------------ */

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const referral = (id: string, agoMs = 60_000, credits = 2, role = 'inviter') => ({ id, type: 'referral_reward', data: { role, credits, amount: credits * 500, trigger: 'first_export' }, readAt: null, createdAt: ago(agoMs) });
const levelGift = (id: string, agoMs = 60_000) => ({ id, type: 'level_reached', data: { level: 'silver', giftCredits: 2 }, readAt: null, createdAt: ago(agoMs) });
const seen = (ack: Partial<GiftAck> = {}) => kvSet(GIFTS_SEEN_KEY, { ids: [], at: Date.now() - 24 * 3600_000, ...ack });
const withGifts = (list: unknown[]) => useBilling.setState({ notifications: list as never });
const remount = async () => {
  act(() => root?.unmount());
  host!.remove();
  await render();
};

describe('CasesHero rewards box', () => {
  it('a new gift: the box glows, a highlight row says what and why, and the credits bar pulses once', async () => {
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const box = $('[data-testid="rewards"]')!;
    expect(box.hasAttribute('data-glow')).toBe(true);
    expect(box.className).toContain('hero-glow');
    expect(box.querySelector('.hero-glow-shine')).not.toBeNull();
    const row = $('[data-testid="gift-row"]')!;
    expect(row.getAttribute('role')).toBe('status');
    expect(row.textContent).toContain('+2 free cases');
    expect(row.textContent).toContain('For inviting a colleague');
    expect(row.querySelector('button')!.textContent).toBe('Got it');
    expect(bar('credits').querySelector('[data-pct]')!.className).toContain('hero-pulse');
    expect(bar('plan').querySelector('[data-pct]')!.className).not.toContain('hero-pulse');
  });

  it('Got it acknowledges: the row and the glow go, it is remembered on the device, and the same gift never glows again', async () => {
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    await act(async () => $('[data-testid="gift-got-it"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 80)));
    expect($('[data-testid="gift-row"]')).toBeNull();
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(false);
    expect((await kvGet<GiftAck | null>(GIFTS_SEEN_KEY, null))!.ids).toEqual(['n:a']);
    // Come back later (a fresh mount, the same notification delivered again): nothing glows.
    await remount();
    expect($('[data-testid="gift-row"]')).toBeNull();
    // A different, newer gift does.
    withGifts([referral('a'), levelGift('b', 10_000)]);
    await remount();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+2 free cases');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('You reached Silver');
  });

  it('several gifts stack into one total with at most three reasons, then "and N more"', async () => {
    await seen();
    withGifts([referral('a', 50_000), levelGift('b', 40_000), referral('c', 30_000, 1, 'invitee'), referral('d', 20_000, 3), referral('e', 10_000)]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+10 free cases');
    expect(host!.querySelectorAll('[data-testid="gift-line"]')).toHaveLength(3);
    expect($('[data-testid="gift-more"]')!.textContent).toBe('and 2 more');
    expect($('[data-testid="gift-line"]')!.textContent).toBe('+2 · For inviting a colleague'); // newest first
  });

  it('the same gift from the notification and the wallet ledger shows once', async () => {
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    const ledger = [{ id: 'row1', kind: 'bonus', amount: 1000, caseRef: null, cycle: null, paymentRequestId: null, levelId: null, createdAt: ago(55_000) }];
    useBilling.setState({ wallet: { balance: 6000, negative: false, pricePerCase: 500, casesLeft: 12, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: null, currency: 'EGP', ledger } as WalletResponse });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+2 free cases');
    expect(host!.querySelectorAll('[data-testid="gift-line"]')).toHaveLength(1);
  });

  it('a gift pushed by another feature (a campaign) shows with its own words', async () => {
    await seen();
    useGiftSignals.setState({ signals: [{ ids: ['campaign:eid'], cases: 3, reason: 'campaign', label: 'Eid gift', at: Date.now() - 1000 }] });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+3 free cases');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('Eid gift');
  });

  it('gifts already acknowledged, or older than the first-run window, do not show', async () => {
    await seen({ ids: ['n:a'] });
    withGifts([referral('a'), referral('old', 3 * 24 * 3600_000)]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="gift-row"]')).toBeNull();
  });

  it('with no note on the device yet, the first look counts the last day only and then remembers', async () => {
    withGifts([referral('new', 3 * 3600_000), referral('old', 3 * 24 * 3600_000)]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+2 free cases');
    expect(await kvGet(GIFTS_SEEN_KEY, null)).not.toBeNull();
  });

  it('celebrations off: no glow, no streak, no medals, no pulse; the plain gift row still shows as information', async () => {
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER }, { celebrations: false });
    await render();
    const box = $('[data-testid="rewards"]')!;
    expect(box.hasAttribute('data-glow')).toBe(false);
    expect(box.className).not.toContain('hero-glow');
    expect(box.querySelector('.hero-glow-shine')).toBeNull();
    expect($('[data-testid="gift-row"]')).not.toBeNull();
    expect($('[data-testid="streak"]')).toBeNull();
    expect($('[data-testid="medals"]')).toBeNull();
    expect(bar('credits').querySelector('[data-pct]')!.className).not.toContain('hero-pulse');
  });

  it('almost there: 3 or fewer cases to the next level reads encouraging and the bar gets a spark; further away it does not', async () => {
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 23 } });
    await render();
    const level = $('[data-testid="level-bar"]')!;
    expect(level.textContent).toContain('Only 2 more cases to Silver: +2 free cases');
    expect(level.hasAttribute('data-almost')).toBe(true);
    expect($('[data-testid="level-spark"]')).not.toBeNull();
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 20 } });
    await render();
    expect($('[data-testid="level-bar"]')!.textContent).toContain('5 more cases to Silver');
    expect($('[data-testid="level-spark"]')).toBeNull();
  });

  it('a medal reached since the last visit shines once; the first visit ever does not, and notes where the dentist stands', async () => {
    await kvSet(MEDAL_SEEN_KEY, 10);
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26 } });
    await render();
    const fresh = host!.querySelector<HTMLElement>('[data-medal][data-new]')!;
    expect(fresh.dataset.medal).toBe('25');
    expect(fresh.className).toContain('hero-medal-new');
    await kvSet(MEDAL_SEEN_KEY, 25);
    await remount();
    expect(host!.querySelector('[data-new]')).toBeNull();
    // First ever look: nothing shines, and the highest medal is remembered.
    await kvDelete(MEDAL_SEEN_KEY);
    await remount();
    expect(host!.querySelector('[data-new]')).toBeNull();
    expect(await kvGet(MEDAL_SEEN_KEY, null)).toBe(25);
  });

  it('works in Arabic: gift total and reasons use Arabic plurals', async () => {
    await i18n.changeLanguage('ar');
    await seen();
    withGifts([referral('a', 20_000, 2), levelGift('b', 10_000)]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: { ...SILVER, cases: 23 } });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe(i18n.t('hero.giftTotal', { count: 4 }));
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+4 حالات مجانية');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('وصلت إلى فضي');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('لأنك دعوت زميلًا');
    expect($('[data-testid="level-bar"]')!.textContent).toContain('بقيت حالتان فقط للوصول إلى فضي');
    expect(button(i18n.t('hero.gotIt'))).toBeDefined();
    await i18n.changeLanguage('en');
  });
});

/* ------------------------------ reduced motion ------------------------------ */

describe('reduced motion', () => {
  it('bars are drawn at their width at once (no first-paint grow); with motion allowed they start empty', async () => {
    const { renderToString } = await import('react-dom/server');
    const { I18nextProvider } = await import('react-i18next');
    const { SourceBar } = await import('./SourceBar');
    const bar = { id: 'plan', planName: 'Pro', unit: 'cases', left: 3, max: 5, showOf: true, pct: 60, tone: 'normal', isNext: false, unlimited: false, endsAt: null, note: null, followOn: null, action: null } as never;
    const html = () => renderToString(<I18nextProvider i18n={i18n}><SourceBar bar={bar} index={0} pulse={false} offline={false} onAction={() => undefined} /></I18nextProvider>);
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    expect(html()).toContain('width:60%');
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    expect(html()).toContain('width:0%');
    window.matchMedia = real;
  });
});

/* ------------------------------ the phone form (below 768px) ------------------------------ */

const realMatchMedia = window.matchMedia;
/** Pretend the screen is a phone: every "max-width" query matches (so "min-width" ones and reduced motion do not). */
const mockPhone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && /max-width/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
};

describe('CasesHero on a phone', () => {
  beforeEach(() => mockPhone(true));
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('top: logo mark and greeting, the total right under it, the small invite chip; no New case button (the bottom bar has it)', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(host!.querySelector('section')!.hasAttribute('data-compact')).toBe(true);
    const top = $('[data-testid="hero-top"]')!;
    const parts = [top.querySelector('svg[aria-label="CaseCapture"]'), top.querySelector('h1'), top.querySelector('[data-invite-chip]'), top.querySelector('[aria-live="polite"]')];
    expect(parts.every(Boolean)).toBe(true);
    for (let i = 0; i < parts.length - 1; i++) expect(parts[i]!.compareDocumentPosition(parts[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    expect(top.querySelector('h1')!.className).toContain('truncate');
    expect(top.querySelector('[data-invite-chip]')!.textContent).toBe('Invite +2');
    expect(top.querySelector('[data-invite-chip]')!.getAttribute('aria-label')).toBe('Invite a colleague, get 2 free cases');
    expect(button(/new case/i)).toBeUndefined();
    expect($('[aria-live="polite"]')!.textContent).toBe('12 cases ready to use');
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(1);
  });

  it('the New case button is hidden on phones only: with the phone query off it is back', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    mockPhone(false);
    await render();
    expect(button(/new case/i)).toBeDefined();
    expect(host!.querySelector('section')!.hasAttribute('data-compact')).toBe(false);
    expect($('[data-testid="bar-plan"]')!.hasAttribute('data-compact')).toBe(false);
  });

  it('each source is one row: name, the Next tag, the value, and (only when it matters) a hint and a text button; no separate info line', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 28 }, balance: 6000 });
    await render();
    const plan = bar('plan');
    expect(plan.hasAttribute('data-compact')).toBe(true);
    expect(plan.children).toHaveLength(2); // the row and the bar: nothing else
    const row = plan.children[0] as HTMLElement;
    expect(row.textContent).toContain('Monthly plan');
    expect(row.textContent).toContain('0 of 5');
    expect(row.textContent).toContain('Used up');
    expect(row.textContent).not.toContain('ends'); // far away: no date
    expect(row.textContent).not.toContain('using your credits');
    const renew = plan.querySelector<HTMLElement>('[data-testid="action-plan-renew"]')!;
    expect(row.contains(renew)).toBe(true);
    expect(renew.className).toContain('after:-inset-y-2'); // 44px touch area
    expect(plan.querySelector('[role="progressbar"]')!.className).toContain('h-[5px]');

    const credits = bar('credits');
    expect(credits.children).toHaveLength(2);
    const crow = credits.children[0] as HTMLElement;
    expect(crow.textContent).toContain('Credits');
    expect(crow.textContent).toContain('Next');
    expect(crow.textContent).toContain('12 credits');
    expect(crow.querySelector('[data-testid="action-credits-recharge"]')).not.toBeNull();
    // The evergreen line is not shown, but is kept in the tooltip and the accessible name.
    expect(credits.textContent).not.toContain('Never expire');
    expect(credits.getAttribute('title')).toContain('Never expire');
    expect(credits.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toContain('Never expire');
    expect(credits.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toContain('Credits wallet');
  });

  it('the plan end date shows as a small suffix only when it ends within a week', async () => {
    setup({ plan: { limit: 5, used: 1, endsInDays: 3 }, balance: 0 });
    await render();
    expect(bar('plan').children[0]!.textContent).toMatch(/ends \d+ \w{3}/);
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 1, endsInDays: 20 }, balance: 0 });
    await render();
    expect(bar('plan').children[0]!.textContent).not.toContain('ends');
  });

  it('actions call the same handlers as before', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    await act(async () => $('[data-testid="action-credits-recharge"]')!.click());
    expect(useCheckout.getState().target).toEqual({ kind: 'topup', topupAmount: 0 });
    useCheckout.setState({ target: null });
    await act(async () => $('[data-testid="action-plan-renew"]')!.click());
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
  });

  it('the rewards box is one slim row, collapsed by default: level name, a small bar, 8/25, the streak and a chevron', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const toggle = $('[data-testid="rewards-toggle"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="rewards-body"]')).toBeNull();
    expect(toggle.textContent).toContain('Bronze');
    expect(toggle.textContent).toContain('8/25');
    expect($('[data-testid="streak-mini"]')).toBeNull(); // no streak recorded yet
    expect(toggle.getAttribute('aria-label')).toContain('Bronze level: 8 of 25 cases');
    // The mini bar is decoration inside the button: the button's own name carries the numbers.
    expect(toggle.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('tapping expands it (aria-expanded) to the next-reward line, the streak, the medals and the gifts earned, and the choice is remembered', async () => {
    await kvSet(WEEKS_KEY, [weekKey(Date.now())]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    const wallet = { balance: 6000, negative: false, pricePerCase: 500, casesLeft: 12, giftsEarned: 4, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: SILVER, currency: 'EGP', ledger: [] } as WalletResponse;
    useBilling.setState({ wallet });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="streak-mini"]')!.textContent).toBe('1');
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    const body = $('[data-testid="rewards-body"]')!;
    expect(body.textContent).toContain('17 more cases to Silver: +2 free cases');
    expect(body.querySelector('[data-testid="streak"]')).not.toBeNull();
    expect(body.querySelectorAll('[data-medal]')).toHaveLength(5);
    expect(body.textContent).toContain('4 gift cases earned so far');
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(true);
    // A fresh visit starts open, and tapping again closes it for good.
    await remount();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect(await kvGet(REWARDS_OPEN_KEY, true)).toBe(false);
  });

  it('a new gift opens it by itself with the glow, never hidden behind a tap; Got it brings it back to the remembered (closed) state', async () => {
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(true);
    expect($('[data-testid="gift-row"]')!.textContent).toContain('+2 free cases');
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(false); // the dentist's own choice was not touched
    await act(async () => $('[data-testid="gift-got-it"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect($('[data-testid="gift-row"]')).toBeNull();
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(false);
  });

  it('it also opens when a level is almost reached (the first time), and for a medal reached since the last visit', async () => {
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 23 } });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="rewards-body"]')!.textContent).toContain('Only 2 more cases to Silver: +2 free cases');
    expect($('[data-testid="level-spark"]')).not.toBeNull();
    // Already pointed out before: it stays closed.
    await kvSet(ALMOST_SEEN_KEY, 'Silver');
    await remount();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="level-spark"]')).not.toBeNull(); // the spark on the mini bar stays
    // A new medal (25 reached, 10 was the last one seen).
    await kvSet(ALMOST_SEEN_KEY, null);
    await kvSet(MEDAL_SEEN_KEY, 10);
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26 } });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect(host!.querySelector('[data-new]')!.getAttribute('data-medal')).toBe('25');
  });

  it('celebrations off: the row still shows the level but no streak, no medals and no glow', async () => {
    await kvSet(WEEKS_KEY, [weekKey(Date.now())]);
    setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { celebrations: false });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.textContent).toContain('Bronze');
    expect($('[data-testid="streak-mini"]')).toBeNull();
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    expect($('[data-testid="medals"]')).toBeNull();
    expect($('[data-testid="streak"]')).toBeNull();
  });

  it('the Plans page uses the same phone form without the greeting', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render('plans');
    expect($('[data-testid="hero-top"]')).toBeNull();
    expect(host!.querySelector('h1')).toBeNull();
    expect(bar('credits').hasAttribute('data-compact')).toBe(true);
    expect($('[data-testid="rewards"]')!.hasAttribute('data-compact')).toBe(true);
    expect(host!.querySelector('section')!.firstElementChild!.getAttribute('aria-live')).toBe('polite');
  });

  it('works in Arabic: short chip, short labels and values, the flipped Next tag', async () => {
    await i18n.changeLanguage('ar');
    useSettings.setState({ doctor: 'يوسف' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    expect($('[data-invite-chip]')!.textContent).toBe(i18n.t('invite.chipMini', { count: 2 }));
    expect($('[data-invite-chip]')!.textContent).toBe('ادعُ +2');
    const crow = bar('credits').children[0]!;
    expect(crow.textContent).toContain('الرصيد');
    expect(crow.textContent).toContain('التالي');
    expect(crow.querySelector('svg.rtl\\:-scale-x-100')).not.toBeNull();
    expect(bar('plan').children[0]!.textContent).toContain('0 من 5');
    expect(bar('plan').children[0]!.textContent).toContain('استُهلكت');
    expect($('[data-testid="rewards-toggle"]')!.textContent).toContain('برونزي');
    await i18n.changeLanguage('en');
  });
});
