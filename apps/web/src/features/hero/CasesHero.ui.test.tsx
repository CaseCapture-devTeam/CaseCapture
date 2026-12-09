import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, nextChargeSource, type LevelInfo, type LicenceClaims, type ReferralDto, type SubscriptionResponse, type WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvDelete, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useBilling } from '@/features/billing/store';
import { useAddCases, useCheckout } from '@/features/billing/checkoutStore';
import { formatDate } from '@/features/billing/logic';
import { referralApi, useReferral } from '@/features/referral/store';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { useNewCase } from '@/features/cases/newCase';
import { useSettings } from '@/app/stores';
import { FULL_VIEWBOX, ICON_PATHS } from '@/ui/brandPaths';
import { weekKey, WEEKS_KEY } from '@/features/engagement/weekStreak';
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { CasesHero } from './CasesHero';
import { QUEUED_PLAN_KEY } from './queuedPlan';
import { dayKey, INVITE_NUDGE_KEY, SHOW_SMART_LINE } from './smartLine';
import { INVITE_WAIT_MS } from './useSmartLine';
import type { HeroWork } from './heroWork';
import { ALMOST_SEEN_KEY, GIFTS_SEEN_KEY, MEDAL_SEEN_KEY, REWARDS_OPEN_KEY } from './useRewards';
import { useGiftSignals, type GiftAck } from './rewardSignals';
import { chooseMotion } from '@/features/motion/testkit';

const DAY = 24 * 60 * 60 * 1000;
const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const SILVER: LevelInfo = { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, cases: 8, next: { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 25, giftCredits: 2 } };

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let where = '';
/** The smart line is hidden (`SHOW_SMART_LINE`); its own tests switch it on for the page they render. */
let forceSmartLine = false;
const showNew = vi.fn();

function Where() {
  const loc = useLocation();
  where = `${loc.pathname}${loc.hash}`;
  return null;
}

interface Opts {
  plan?: { limit: number | null; used: number; bonus?: number; endsInDays?: number; year?: boolean; name?: string };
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
    plan: plan ? { id: 'pro', name: plan.name ?? 'Monthly plan', billing: plan.year ? 'yearly' : 'monthly' } : { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: plan
      ? { monthlyLimit: plan.limit, usedThisPeriod: plan.used, periodStart: nowMs() - 10 * DAY, periodEnd: nowMs() + 20 * DAY, bonusRemaining: plan.bonus ?? 0, trialLimit: 3, trialUsed: 3, isTrial: false, ...(plan.year ? { period: 'year' as const } : {}) }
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

async function render(variant: 'home' | 'plans' = 'home', props: { onSeePlans?: () => void; work?: HeroWork | null } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Where />
        <CasesHero variant={variant} {...(forceSmartLine ? { smartLine: true } : {})} {...props} />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}

const $ = (sel: string) => host!.querySelector<HTMLElement>(sel);
const text = () => host!.textContent ?? '';
/** The grid row a part of the wide box sits on, as [first row, rows it spans] (the box places every part on an explicit row). */
const gridRow = (el: HTMLElement): [number, number] => {
  const m = /grid-row:\s*(\d+) \/ span (\d+)/.exec(el.getAttribute('style') ?? '');
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
};
/** Opens the "Your case balance" pop-up (it is drawn outside the box, in the page's overlay layer) and says what it shows. */
const dialogText = async (): Promise<string> => {
  await act(async () => $('[data-testid="balance-details"]')!.click());
  await act(async () => new Promise((r) => setTimeout(r, 220)));
  return document.body.querySelector<HTMLElement>('[role="dialog"]')?.textContent ?? '';
};
const button = (label: string | RegExp) => [...host!.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;
/** A date as the quiet line writes it: "23 Oct" (the year only when it is not this one). `days` from now. */
const shortOn = (days: number, lang = 'en-GB') => {
  const d = new Date(Date.now() + days * DAY);
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `hero-ui-${++n}`;
  await openUserDb(userId);
  sessionStorage.clear();
  showNew.mockClear();
  track.mockClear();
  where = '';
  useNewCase.setState({ show: showNew });
  useSettings.setState({ doctor: '' });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
  useBilling.setState({ subscription: null, wallet: null, plans: null, notifications: [], subState: { status: 'idle', error: null } });
  useGiftSignals.setState({ signals: [] });
  useCheckout.setState({ target: null });
  useAddCases.setState({ open: false, goToPlans: null });
  useSession.setState({ licence: null, online: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  forceSmartLine = false;
  useReferral.getState().reset();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('CasesHero on Home', () => {
  it('greets the dentist by name, in the page heading, with the case balance, the New case button and the Invite button', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const h1 = host!.querySelector('h1')!;
    expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Yousef$/);
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    expect($('[aria-live="polite"]')!.textContent).toBe('12 credits');
    expect(host!.querySelector('svg[aria-label="CaseCapture"]')).not.toBeNull();
    expect(button('Start a new case') ?? button(/new case/i)).toBeDefined();
    // On a wide screen the Invite button is part of the balance card (the chip is the phone's), with the owner's prize under it.
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(0);
    expect(host!.querySelectorAll('[data-testid="balance-invite"]')).toHaveLength(1);
    expect($('[data-testid="balance-invite"]')!.textContent).toBe('Invite+2 free');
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

  it('the owner example: plan 0 of 5 and 12 credits: ONE row with the small name and icon above the big number (a button) and the pill; the quiet line is for screen readers only', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 20 }, balance: 6000, level: SILVER });
    await render();
    const row = $('[data-testid="hero-balance"]')!;
    expect(host!.querySelectorAll('[data-testid="hero-balance"]')).toHaveLength(1);
    expect(row.getAttribute('role')).toBe('group');
    const total = $('[data-testid="hero-total"]')!;
    expect(total.textContent).toBe('12 credits');
    expect(total.className).toContain('font-bold');
    // The name is drawn small above the number, with its icon; it is not read a second time (the button's name says it). The detail line is not drawn, but is in the page for screen readers.
    const label = $('[data-testid="hero-label"]')!;
    expect(label.textContent).toBe('Balance');
    expect(label.className).not.toContain('sr-only');
    expect(label.querySelector('svg')).not.toBeNull();
    expect(label.getAttribute('aria-hidden')).toBe('true');
    expect(label.nextElementSibling).not.toBeNull();
    expect(label.compareDocumentPosition($('[data-testid="balance-details"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.getAttribute('aria-labelledby')).toBe(label.id);
    const detail = $('[data-testid="hero-detail"]')!;
    expect(detail.textContent).toBe(`Plan 0 of 5 · ends ${shortOn(20)} · Credits 12`);
    expect(detail.className).toContain('sr-only');
    // The number is a button (44px high) that opens the details; its name says so, and the detail line describes it.
    const open = $('[data-testid="balance-details"]')!;
    expect(open.tagName).toBe('BUTTON');
    expect(open.contains(total)).toBe(true);
    expect(open.getAttribute('aria-label')).toBe('Balance: 12 credits. Show details');
    expect(open.getAttribute('aria-haspopup')).toBe('dialog');
    expect(open.className).toContain('min-h-11');
    expect(open.querySelector('svg.lucide-chevron-right')).toBeNull(); // no arrow (owner 2026-11-28)
    expect(open.getAttribute('aria-describedby')!.split(' ')).toContain(detail.id);
    expect($('[data-testid="hero-total-live"]')!.getAttribute('aria-live')).toBe('polite');
    // Nothing of the old rows is left: no row per source, no bars, no Renew / See plans pills.
    expect(host!.querySelectorAll('[data-testid^="bar-"]')).toHaveLength(0);
    expect(host!.querySelectorAll('[data-testid^="action-"]')).toHaveLength(0);
    for (const old of ['Renew', 'See plans', 'Monthly plan', 'Credits wallet', 'Never expire', 'Used up, now using your credits']) expect(text(), old).not.toContain(old);
    // The Next reward card: the level, the ring at 8 of 25, the nearest reward and its prize. The ring is the only progress bar left in the box.
    expect($('[data-testid="reward-kicker"]')!.textContent).toBe('Bronze level');
    expect($('[data-testid="reward-headline"]')!.textContent).toBe('17 more cases to Silver');
    expect($('[data-testid="reward-prize"]')!.textContent).toBe('Prize: +2 free credits');
    const ring = $('[data-testid="reward-ring"]')!;
    expect(ring.getAttribute('role')).toBe('progressbar');
    expect(ring.getAttribute('aria-valuenow')).toBe('8');
    expect(ring.getAttribute('aria-valuemax')).toBe('25');
    expect(ring.getAttribute('aria-valuetext')).toBe('17 more cases to Silver. Prize: +2 free credits');
    expect(ring.textContent).toContain('8');
    expect(ring.textContent).toContain('/25');
    expect(host!.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  });

  it('which source the next case uses is said to screen readers only: no visual tag', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(text()).not.toContain('Next case uses this');
    expect(host!.querySelectorAll('[data-next]')).toHaveLength(0);
    const row = $('[data-testid="hero-balance"]')!;
    const description = $('[data-testid="hero-next-uses"]')!;
    expect($('[data-testid="balance-details"]')!.getAttribute('aria-describedby')!.split(' ')).toContain(description.id);
    expect(description.textContent).toBe('The next export uses your credits.');
    expect(description.className).toContain('sr-only');
    expect(row.getAttribute('aria-labelledby')).not.toBeNull();
    // The plan still has cases: the plan is next.
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 1 }, balance: 6000 });
    await render();
    expect($('[data-testid="hero-next-uses"]')!.textContent).toBe('The next export uses your plan.');
  });

  it('the detail line only has the parts that apply, in the order the cases are used', async () => {
    // A free trial: the free cases, then the credits (even at zero, while the wallet is on).
    setup({ trial: { limit: 3, used: 2 }, balance: 0 });
    await render();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('1 credit');
    expect($('[data-testid="hero-detail"]')!.textContent).toBe('Free credits 1 of 3 · Credits 0');
    act(() => root?.unmount());
    host!.remove();
    // Wallet off and empty: no credits part at all.
    setup({ trial: { limit: 3, used: 1 }, walletOff: true });
    await render();
    expect($('[data-testid="hero-detail"]')!.textContent).toBe('Free credits 2 of 3');
    act(() => root?.unmount());
    host!.remove();
    // Extra cases (a pack) between the plan and the credits, only while there are some.
    setup({ plan: { limit: 5, used: 5, bonus: 3, endsInDays: 20 }, balance: 6000 });
    await render();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('15 credits');
    expect($('[data-testid="hero-detail"]')!.textContent).toBe(`Plan 0 of 5 · ends ${shortOn(20)} · Extra credits 3 · Credits 12`);
    act(() => root?.unmount());
    host!.remove();
    // An unlimited plan has no number to count: "Unlimited plan", and when it ends.
    setup({ plan: { limit: null, used: 30, endsInDays: 20 }, balance: 0 });
    await render();
    expect($('[data-testid="hero-detail"]')!.textContent).toBe(`Unlimited plan · ends ${shortOn(20)} · Credits 0`);
  });

  it('says "renews" only when a renewal is already queued behind the plan, "ends" otherwise (a plan does not renew by itself)', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 5 }, balance: 6000 });
    const startsAt = new Date(Date.now() + 5 * DAY).toISOString();
    await kvSet(QUEUED_PLAN_KEY, { name: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt });
    await render();
    expect($('[data-testid="hero-detail"]')!.textContent).toContain(`renews ${shortOn(5)}`);
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Pro Plus starts');
  });

  it('the Recharge button: the one white button of the "get more cases" group, 44px high, opens the chooser right here and never changes the page', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(host!.querySelectorAll('[data-testid="balance-add"]')).toHaveLength(1);
    const add = $('[data-testid="balance-add"]')!;
    expect(add.tagName).toBe('BUTTON');
    expect(add.textContent).toBe('Recharge');
    expect(add.className).toContain('bg-white');
    expect(add.className).toContain('min-h-11');
    // It is in the action column, after the number (the balance group and the get-more group are siblings there, no card around either).
    expect($('[data-testid="hero-side"]')!.contains(add)).toBe(true);
    expect($('[data-testid="hero-balance"]')!.contains(add)).toBe(false);
    expect($('[data-testid="hero-total"]')!.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(useAddCases.getState().open).toBe(false);
    await act(async () => add.click());
    expect(useAddCases.getState().open).toBe(true);
    expect(where).toBe('/');
  });

  it('the pill is not switched off offline (the chooser says what the connection is needed for) and is hidden for an unlimited plan', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    useSession.setState({ online: false });
    await render();
    expect(($('[data-testid="balance-add"]') as HTMLButtonElement).disabled).toBe(false);
    act(() => root?.unmount());
    host!.remove();
    useSession.setState({ online: true });
    setup({ plan: { limit: null, used: 30 }, balance: 0 });
    await render();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('Unlimited');
    expect($('[data-testid="balance-add"]')).toBeNull();
    expect(button('Recharge')).toBeUndefined();
  });

  it('the number turns amber at exactly one case and at none, and nowhere else', async () => {
    const tone = () => $('[data-testid="hero-balance"]')!.getAttribute('data-tone');
    const amber = () => $('[data-testid="hero-total"]')!.className.includes('bg-reward');
    setup({ plan: { limit: 5, used: 1 }, walletOff: true });
    await render();
    expect([tone(), amber(), $('[data-testid="hero-total"]')!.textContent]).toEqual(['normal', false, '4 credits']);
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 4 }, walletOff: true });
    await render();
    expect([tone(), amber(), $('[data-testid="hero-total"]')!.textContent]).toEqual(['low', true, '1 credit']);
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 5 }, walletOff: true });
    await render();
    expect([tone(), amber(), $('[data-testid="hero-total"]')!.textContent]).toEqual(['empty', true, 'No credits left']);
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: null, used: 30 }, balance: 0 });
    await render();
    expect([tone(), amber()]).toEqual(['normal', false]);
  });

  it('a free trial dentist gets the same pill, and the page stays where it is', async () => {
    setup({ trial: { limit: 3, used: 2 }, walletOff: true });
    await render();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('1 credit');
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(useAddCases.getState().open).toBe(true);
    expect(where).toBe('/');
  });

  it('on the Plans page the plans are right there: the page\'s own scroll is where Recharge sends a trial dentist with several plans', async () => {
    setup({ trial: { limit: 3, used: 3 }, balance: 0 });
    const scroll = vi.fn();
    await render('plans', { onSeePlans: scroll });
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(useAddCases.getState().goToPlans).toBe(scroll);
    // On Home there is no override: the Plans page is the default.
    act(() => root?.unmount());
    host!.remove();
    useAddCases.getState().hide();
    await render('home');
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(useAddCases.getState().goToPlans).toBeNull();
  });

  it('nothing left: says so in amber, with ONE Recharge button in the notice instead of Renew / See plans', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0 });
    await render();
    expect(text()).toContain('Nothing covers your next export');
    expect(text()).toContain('Recharge to keep exporting.');
    const notice = $('[data-testid="notice-add"]')!;
    expect(notice.textContent).toBe('Recharge');
    for (const old of ['notice-recharge', 'notice-plans']) expect($(`[data-testid="${old}"]`)).toBeNull();
    expect(button('Renew plan')).toBeUndefined();
    expect(button('See plans')).toBeUndefined();
    await act(async () => notice.click());
    expect(useAddCases.getState().open).toBe(true);
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toBeNull();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('No credits left');
  });

  it('new design, nothing left: no "Nothing covers" line and only ONE Recharge button in the box (owner 2026-12-01)', async () => {
    window.sessionStorage.setItem('diagnoseProto', 'b');
    try {
      setup({ plan: { limit: 5, used: 5 }, balance: 0 });
      await render();
      expect($('[data-testid="hero-notices"]')).toBeNull();
      expect(text()).not.toContain('Recharge to keep exporting.');
      expect($('[data-testid="notice-add"]')).toBeNull();
      expect($('[data-testid="balance-add"]')).not.toBeNull();
      expect($('[data-testid="hero-total"]')!.textContent).toBe('No credits left');
    } finally {
      window.sessionStorage.removeItem('diagnoseProto');
    }
  });

  it('an unlimited plan reads "Unlimited"', async () => {
    setup({ plan: { limit: null, used: 30 }, balance: 0 });
    await render();
    expect($('[aria-live="polite"]')!.textContent).toBe('Unlimited');
    expect($('[data-testid="hero-next-uses"]')!.textContent).toBe('The next export uses your plan.');
  });

  it('an old licence card without a wallet or a level shows the plan and nothing broken', async () => {
    setup({ plan: { limit: 5, used: 2, endsInDays: 20 }, noWallet: true });
    await render();
    expect($('[data-testid="level-bar"]')).toBeNull();
    expect($('[aria-live="polite"]')!.textContent).toBe('3 credits');
    expect($('[data-testid="hero-detail"]')!.textContent).toBe(`Plan 3 of 5 · ends ${shortOn(20)}`);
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
    expect(streak.textContent).toContain('Add a case this week to keep it going');
    // The medals: the last one reached and the next two (all of them are behind "See all").
    const medals = [...host!.querySelectorAll<HTMLElement>('[data-testid="medals"] [data-medal]')];
    expect(medals.map((m) => m.dataset.medal)).toEqual(['25', '50', '100']);
    expect(medals.map((m) => m.hasAttribute('data-reached'))).toEqual([true, false, false]);
    expect(medals.find((m) => m.hasAttribute('data-latest'))!.dataset.medal).toBe('25');
    expect(medals[0]!.getAttribute('aria-label')).toBe('Growing skill, 25 cases: reached');
    expect(medals[1]!.getAttribute('aria-label')).toBe('Trusted name, 50 cases: 24 to go');
    expect($('[data-testid="medals-see-all"]')!.textContent).toBe('See all');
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
    // The level still shows (it is its own switch): the card points at the next level.
    expect($('[data-testid="reward-headline"]')!.textContent).toBe('17 more cases to Silver');
  });

  it('levels off hide the level: the card points at the next medal instead', async () => {
    setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } });
    await render();
    expect($('[data-testid="reward-kicker"]')!.textContent).toBe('Next reward');
    expect($('[data-testid="reward-headline"]')!.textContent).toBe('2 more cases to the Steady hand medal');
    expect(text()).not.toContain('Silver');
  });

  it('shows the greeting and the New case button while the licence is not there yet, with a loading placeholder for the numbers', async () => {
    await render();
    expect(host!.querySelector('h1')).not.toBeNull();
    expect(button(/new case/i)).toBeDefined();
    expect($('[role="status"][aria-label="Loading your balance"]')).not.toBeNull();
    expect(host!.querySelector('section')!.getAttribute('aria-busy')).toBe('true');
    // New case needs no licence: it is the real button while the two groups under it are placeholders.
    expect($('[data-testid="hero-side"]')!.firstElementChild).toBe(button(/new case/i));
  });

  it('works in Arabic: the name, the number with its Arabic plural, the quiet line and the pill', async () => {
    await i18n.changeLanguage('ar');
    useSettings.setState({ doctor: 'يوسف' });
    setup({ plan: { limit: 5, used: 5, endsInDays: 20 }, balance: 6000, level: SILVER });
    await render();
    expect(host!.querySelector('h1')!.textContent).toMatch(/، د\. يوسف$/);
    expect($('[data-testid="hero-balance"]')!.textContent).toContain('الرصيد');
    expect($('[data-testid="hero-total"]')!.textContent).toBe(i18n.t('hero.balance.cases', { count: 12 }));
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 رصيد');
    expect($('[data-testid="hero-detail"]')!.textContent).toMatch(/^الباقة 0 من 5 · تنتهي .+ · الرصيد 12$/);
    expect($('[data-testid="balance-add"]')!.textContent).toBe('اشحن الرصيد');
    expect($('[data-testid="hero-next-uses"]')!.textContent).toBe('التصدير القادم يخصم من رصيدك.');
    // The Arabic forms of the number: none, one, two, a few, many.
    expect([0, 1, 2, 5, 12].map((count) => i18n.t('hero.balance.cases', { count }))).toEqual(['0 رصيد', 'رصيد واحد', '2 رصيد', '5 رصيد', '12 رصيد']);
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
    expect(host!.querySelector('section')!.getAttribute('aria-label')).toBe('Your balance');
    // The same single row as on Home: the balance, the quiet line and the pill. No source rows, no bars.
    expect(host!.querySelectorAll('[data-testid="hero-balance"]')).toHaveLength(1);
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
    expect($('[data-testid="hero-total-live"]')!.getAttribute('aria-live')).toBe('polite');
    expect($('[data-testid="hero-detail"]')!.textContent).toContain('Plan 0 of 5');
    expect(host!.querySelectorAll('[data-testid^="bar-"]')).toHaveLength(0);
    expect(host!.querySelectorAll('[data-testid^="action-"]')).toHaveLength(0);
    // No bar per source: the only progress bar is the reward ring, and the card has no New case button here.
    expect(host!.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
    expect($('[data-testid="reward-new-case"]')).toBeNull();
    expect(text()).not.toContain('Monthly plan');
    expect(text()).not.toContain('Credits wallet');
  });

  it('Recharge opens the chooser, and passes the page\'s own scroll on for a trial dentist with several plans', async () => {
    setup({ trial: { limit: 3, used: 3 }, balance: 0 });
    const scroll = vi.fn();
    await render('plans', { onSeePlans: scroll });
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(useAddCases.getState().open).toBe(true);
    expect(useAddCases.getState().goToPlans).toBe(scroll);
    expect(where).toBe('/');
    // Nothing is navigated by the box itself: the scroll runs only when the chooser sends the dentist to the plans.
    expect(scroll).not.toHaveBeenCalled();
  });

  it('uses the server answers once the page has loaded them: the queued plan, the gift cases and a negative balance', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    const sub = {
      current: { planCode: 'pro', planName: { en: 'Pro', ar: 'برو' }, billing: 'monthly', endsAt: new Date(Date.now() + 20 * DAY).toISOString() },
      usage: { monthlyLimit: 5, usedThisPeriod: 5, periodEnd: new Date(Date.now() + 20 * DAY).toISOString(), bonusRemaining: 0 },
      trial: { limit: 3, used: 3 },
      scheduled: [{ planName: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: new Date(Date.now() + 30 * DAY).toISOString() }],
    } as unknown as SubscriptionResponse;
    const wallet = { balance: -300, negative: true, pricePerCase: 500, casesLeft: 0, giftsEarned: 4, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: null, currency: 'EGP', ledger: [] } as WalletResponse;
    useBilling.setState({ subscription: sub, wallet });
    await render('plans');
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Pro Plus starts');
    expect(text()).toContain('Your credits are below zero');
    // The queued plan is a renewal behind this one, so the line says renews; the negative balance reads as zero credits.
    expect($('[data-testid="hero-detail"]')!.textContent).toMatch(/^Plan 0 of 5 · renews .+ · Credits 0$/);
    expect($('[data-testid="gifts-earned"]')!.textContent).toBe('4 free credits earned so far');
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('shows a loading placeholder, and an error with Retry when the plan could not be loaded', async () => {
    await render('plans');
    expect($('[role="status"][aria-label="Loading your balance"]')).not.toBeNull();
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

describe('CasesHero, two columns: loading, error, Arabic', () => {
  it('the loading skeleton has the same shape as the real box: two columns, the hairline, the three groups spread (no card on the right), and no layout is invented', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    await render();
    const wide = $('[data-testid="hero-wide"]')!;
    expect(wide.className).toContain('md:grid-cols-[minmax(0,1fr)_17.5rem]');
    const status = $('[data-testid="hero-main"] [role="status"][aria-label="Loading your balance"]')!;
    expect(status).not.toBeNull();
    const side = $('[data-testid="hero-side"]')!;
    // The same column as the real one: the hairline on the inline-start side, the groups spread, no card (no background, ring or rounded box).
    expect(side.getAttribute('data-mode')).toBe('spread');
    for (const c of ['border-s', 'border-white/20', 'ps-4', 'justify-between', 'col-start-2']) expect(side.className, c).toContain(c);
    for (const c of ['bg-rail', 'ring-1', 'rounded-xl']) expect(side.className, c).not.toContain(c);
    // New case is the real button; the balance and "get more" groups are two placeholders (hidden from screen readers, calm under reduced motion).
    expect(side.children).toHaveLength(3);
    expect(side.children[0]).toBe(button(/new case/i));
    for (const i of [1, 2]) {
      const ph = side.children[i] as HTMLElement;
      expect(ph.getAttribute('data-testid')).toBe('hero-skeleton');
      expect(ph.getAttribute('aria-hidden')).toBe('true');
      expect(ph.className).toContain('motion-reduce:animate-none');
    }
    // It stands in the same grid row as the left skeleton (where the loyalty card will be), so nothing jumps when the licence arrives.
    expect(gridRow(side)).toEqual(gridRow(status));
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
  });

  it('the error keeps the logo, the name and New case, and shows the message with Try again on the left', async () => {
    useBilling.setState({ subState: { status: 'error', error: 'network' } });
    await render();
    expect($('[data-testid="hero-main"] [role="alert"]')!.textContent).toContain('We could not load your plan');
    expect($('[data-testid="hero-side"]')!.querySelectorAll('button')).toHaveLength(1);
    expect($('[data-testid="hero-side"]')!.getAttribute('data-mode')).toBe('compact'); // no loyalty card to line up with
    expect($('[data-testid="hero-balance"]')).toBeNull();
  });

  it('works in Arabic: the Arabic strings in the balance card, a long Arabic name wraps and is never cut off', async () => {
    await i18n.changeLanguage('ar');
    try {
      useSettings.setState({ doctor: 'محمد عبد الرحمن السيد إبراهيم حسن الشريف المصري' });
      setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
      await render();
      const h1 = host!.querySelector('h1')!;
      expect(h1.textContent).toContain('محمد عبد الرحمن السيد إبراهيم حسن الشريف المصري');
      expect(h1.className).not.toContain('truncate');
      expect(h1.className).toContain('break-words');
      expect($('[data-testid="balance-caption"]')!.textContent).toBe('احصل على المزيد من الرصيد');
      expect($('[data-testid="balance-add"]')!.textContent).toBe('اشحن الرصيد');
      expect($('[data-testid="balance-invite"]')!.textContent).toBe('ادع+2 مجانا');
      expect($('[data-testid="balance-invite"]')!.getAttribute('aria-label')).toBe(i18n.t('invite.headline', { count: 2 }));
      expect($('[data-testid="hero-total"]')!.textContent).toBe('12 رصيد');
      // Only logical properties for direction: nothing is pinned to the left or the right.
      expect(host!.innerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-(?:\d|\[)/);
      act(() => root?.unmount());
      host!.remove();
      // Low, in Arabic.
      setup({ plan: { limit: 5, used: 5 } });
      await render();
      expect($('[data-testid="balance-invite"]')!.textContent).toBe('ادع زميلا، +2 مجانا');
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});

/* ------------------------------ the compact layout ------------------------------ */

describe('CasesHero compact layout', () => {
  it('the left column, in order: the full logo, then the name (the h1), then the loyalty card; the balance is not part of it but in the right column', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const main = $('[data-testid="hero-main"]')!;
    const top = $('[data-testid="hero-top"]')!;
    const logo = top.querySelector('svg[aria-label="CaseCapture"]');
    const parts = [logo, top.querySelector('h1'), $('[data-testid="rewards"]')];
    expect(parts.every(Boolean)).toBe(true);
    for (let i = 0; i < parts.length - 1; i++) expect(parts[i]!.compareDocumentPosition(parts[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    expect(main.contains($('[data-testid="rewards"]'))).toBe(true);
    expect(main.contains($('[data-testid="hero-balance"]'))).toBe(false);
    // The top is ONE row: the logo, the divider and the name (no buttons: they are in the right column).
    expect(top.children).toHaveLength(1);
    const row = top.firstElementChild!;
    expect(row.getAttribute('data-testid')).toBe('hero-top-row');
    expect([...row.children].map((c) => c.getAttribute('data-testid'))).toEqual(['hero-logo', 'hero-divider', 'hero-name']);
    expect(top.querySelector('button')).toBeNull();
    expect(row.firstElementChild).toBe($('[data-testid="hero-logo"]'));
    expect(row.children[2]!.contains(top.querySelector('h1'))).toBe(true);
    // The balance (the live number) is in the action column.
    expect($('[data-testid="hero-side"]')!.contains($('[data-testid="hero-total"]'))).toBe(true);
  });

  it('shows the FULL logo (icon + wordmark), not the mark, on the desktop Home box: wide view box, tall enough to read, decoration for screen readers', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const wrap = $('[data-testid="hero-logo"]')!;
    expect(wrap.getAttribute('aria-hidden')).toBe('true'); // the brand is not announced twice
    const logo = wrap.querySelector('svg')!;
    const [, , w, h] = logo.getAttribute('viewBox')!.split(' ').map(Number);
    expect(w! / h!).toBeGreaterThan(3); // icon + "CaseCapture" is about 3.6 times as wide as high; the mark alone is about 1.2
    expect(logo.getAttribute('viewBox')).toBe(FULL_VIEWBOX);
    expect(logo.querySelectorAll('path').length).toBeGreaterThan(ICON_PATHS.length); // the wordmark's letters are drawn too
    for (const c of ['!h-12', 'w-auto', 'max-w-none']) expect(logo.getAttribute('class'), c).toContain(c);
    // Its tone is the always-dark one (the box is navy in light and dark mode).
    expect(logo.innerHTML).toContain('--brand-navy-on-dark');
    expect(host!.querySelectorAll('svg[aria-label="CaseCapture"]')).toHaveLength(1);
  });

  it('the box is two columns from 768px up: the left one flexible, the action column on the right about 280 to 304px wide, no width cap', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const wide = $('[data-testid="hero-wide"]')!;
    expect(wide.className).toContain('md:grid-cols-[minmax(0,1fr)_17.5rem]');
    expect(wide.className).toContain('xl:grid-cols-[minmax(0,1fr)_19rem]');
    expect(wide.children).toHaveLength(2);
    expect(wide.children[0]).toBe($('[data-testid="hero-main"]'));
    expect(wide.children[1]).toBe($('[data-testid="hero-side"]'));
    // The loyalty card fills the left column (it grows), in the same flex column as the name.
    expect($('[data-testid="hero-main"]')!.contains($('[data-testid="rewards"]'))).toBe(true);
    expect($('[data-testid="rewards"]')!.className).toContain('flex-1');
    expect(host!.innerHTML).not.toContain('max-w-[720px]');
    expect($('[data-testid="hero-body"]')).toBeNull();
  });

  it('the right column, top to bottom: New case (white, full width, 48px), then the balance (label, number), then "Get more cases" with Recharge beside Invite; no card', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    // Three groups, each one element of the column: New case, the balance, the get-more group.
    expect(side.children).toHaveLength(3);
    const newCase = side.children[0] as HTMLElement;
    expect(newCase.tagName).toBe('BUTTON');
    expect(newCase.textContent).toBe('New case');
    for (const c of ['bg-white', 'w-full', 'min-h-12']) expect(newCase.className, c).toContain(c);
    // It is the only New case button of the box (the loyalty card has none any more).
    expect([...host!.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? ''))).toHaveLength(1);
    expect($('[data-testid="reward-new-case"]')).toBeNull();
    await act(async () => newCase.click());
    expect(showNew).toHaveBeenCalledTimes(1);
    // The balance group: the small name and the number (the pop-up button). NO card: no background, ring or rounded box on it or on the column.
    const balance = side.children[1] as HTMLElement;
    expect(balance).toBe($('[data-testid="hero-balance"]'));
    expect(balance.getAttribute('data-layout')).toBe('wide');
    expect(balance.getAttribute('role')).toBe('group');
    for (const el of [side, balance, side.children[2] as HTMLElement]) for (const c of ['bg-rail', 'bg-white/', 'ring-1', 'ring-white', 'rounded-xl', 'shadow']) expect(el.className, c).not.toContain(c);
    expect(host!.querySelector('[data-layout="card"]')).toBeNull();
    expect(balance.contains($('[data-testid="hero-label"]'))).toBe(true);
    expect(balance.contains($('[data-testid="balance-details"]'))).toBe(true);
    // The get-more group: the caption over the two buttons.
    const more = side.children[2] as HTMLElement;
    expect(more).toBe($('[data-testid="balance-actions"]'));
    const order = [$('[data-testid="hero-label"]'), $('[data-testid="balance-details"]'), $('[data-testid="balance-caption"]'), $('[data-testid="balance-add"]'), $('[data-testid="balance-invite"]')];
    expect(order.every(Boolean)).toBe(true);
    for (let i = 0; i < order.length - 1; i++) expect(order[i]!.compareDocumentPosition(order[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    expect(more.contains(order[order.length - 1]!)).toBe(true);
    expect($('[data-testid="balance-caption"]')!.textContent).toBe('Get more credits');
    // Two equal buttons side by side.
    const pair = $('[data-testid="balance-add"]')!.parentElement!;
    expect(pair.className).toContain('grid-cols-2');
    expect(pair.children).toHaveLength(2);
    expect($('[data-testid="balance-invite"]')!.parentElement).toBe(pair);
    // The number still opens the pop-up.
    expect(await dialogText()).toContain('Your balance');
  });

  it('the column has only a hairline on its inline-start side (with padding so nothing touches it), and it mirrors in Arabic', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    for (const c of ['border-s', 'border-white/20', 'ps-4']) expect(side.className, c).toContain(c);
    // Logical properties only: nothing pinned to the left or the right (the line follows the writing direction).
    expect(side.className).not.toMatch(/\b(?:border-[lr]|pl-|pr-|ml-|mr-)/);
    expect(side.className).not.toMatch(/\bborder(?:-[a-z]+)?-(?:\d|\[)/); // a one-pixel line, not a thick one
  });

  it('the right column is level with the loyalty card: top edge to bottom edge (same grid row), the logo and the name are above it on the left only', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    const rewards = $('[data-testid="rewards"]')!;
    const top = $('[data-testid="hero-top"]')!;
    expect(side.getAttribute('data-mode')).toBe('spread');
    // The box is a grid; the logo + name is row 1, the loyalty card row 2, the right column is in row 2 too (not in row 1).
    expect(gridRow(top)).toEqual([1, 1]);
    expect(gridRow(rewards)).toEqual([2, 1]);
    expect(gridRow(side)).toEqual([2, 1]);
    // Columns: the logo row runs across the whole box (nothing is beside it), the loyalty card is in the first, the right column in the second.
    expect(top.className).toContain('col-span-full');
    expect(rewards.className).toContain('col-start-1');
    expect(side.className).toContain('col-start-2');
    // The three groups spread evenly from top to bottom of that row; the grid stretches both to the row's height.
    expect(side.className).toContain('justify-between');
    expect(side.className).toContain('flex-col');
    expect(rewards.className).toContain('flex-1');
    // The groups all have the width of the column (so their edges line up).
    expect((side.children[0] as HTMLElement).className).toContain('w-full');
    expect($('[data-testid="balance-actions"]')!.className).not.toMatch(/\bw-(?!full)/);
  });

  it('a notice (or the smart line) sits between the name and the loyalty card on the left, and the right column still lines up with the card, not with the notice', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    useBilling.setState({
      wallet: { balance: -300, negative: true, pricePerCase: 500, casesLeft: 0, giftsEarned: 0, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: SILVER, currency: 'EGP', ledger: [] } as WalletResponse,
    });
    await render();
    const notices = $('[data-testid="hero-notices"]')!;
    expect(notices).not.toBeNull();
    const rewards = $('[data-testid="rewards"]')!;
    const side = $('[data-testid="hero-side"]')!;
    const between = $('[data-testid="hero-between"]')!;
    expect(between.contains(notices)).toBe(true);
    expect(gridRow($('[data-testid="hero-top"]')!)).toEqual([1, 1]);
    expect(gridRow(between)).toEqual([2, 1]);
    expect(gridRow(rewards)).toEqual([3, 1]);
    expect(gridRow(side)).toEqual([3, 1]); // the card's row, not the notice's
    expect(side.getAttribute('data-mode')).toBe('spread');
  });

  it('the Invite button is in the "get more cases" group, shows the owner\'s prize under it, and opens the one invite pop-up', async () => {
    useReferral.setState({ data: { ...READY, inviterCredits: 3 } });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const invite = $('[data-testid="balance-invite"]') as HTMLButtonElement;
    expect($('[data-testid="balance-actions"]')!.contains(invite)).toBe(true);
    expect($('[data-testid="balance-invite-prize"]')!.textContent).toBe('+3 free'); // from the data, not hard-coded
    expect(invite.getAttribute('aria-haspopup')).toBe('dialog');
    expect(invite.getAttribute('aria-label')).toBe('Invite a colleague, get 3 free credits');
    expect(invite.className).toContain('min-h-11');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
    await act(async () => invite.click());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Invite a colleague, get 3 free credits');
  });

  it('with invites switched off Recharge takes the whole width and nothing talks about inviting', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="balance-invite"]')).toBeNull();
    expect($('[data-testid="balance-caption"]')).toBeNull();
    expect($('[data-invite-chip]')).toBeNull();
    const add = $('[data-testid="balance-add"]')!;
    expect(add.className).toContain('w-full');
    expect(add.parentElement).toBe($('[data-testid="hero-side"]')); // one group of its own, the third of the column
    expect(text()).not.toMatch(/invite/i);
  });

  it('a prize of 0 is never promised: the Invite button is just "Invite"', async () => {
    useReferral.setState({ data: { ...READY, inviterCredits: 0 } });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="balance-invite"]')!.textContent).toBe('Invite');
    expect($('[data-testid="balance-invite-prize"]')).toBeNull();
    expect(host!.textContent).not.toContain('+0');
    expect($('[data-testid="balance-invite"]')!.getAttribute('aria-label')).toBe('Invite a colleague');
  });

  it('the invite is not promised once this month\'s limit of rewarded invites is used up', async () => {
    useReferral.setState({ data: { ...READY, monthlyCap: 2, rewardedThisMonth: 2 } });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="balance-invite"]')!.textContent).toBe('Invite');
    expect($('[data-testid="balance-invite-prize"]')).toBeNull();
  });

  it('LOW balance (one case left, or none): Invite moves above Recharge, full width, soft gold glow, "Invite a colleague, +2 free"; Recharge sits under it, full width', async () => {
    setup({ plan: { limit: 5, used: 4 } }, {});
    await render();
    const card = $('[data-testid="hero-balance"]')!;
    expect(card.getAttribute('data-low')).toBe('');
    const invite = $('[data-testid="balance-invite"]')!;
    const add = $('[data-testid="balance-add"]')!;
    expect(invite.textContent).toBe('Invite a colleague, +2 free');
    expect(invite.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const el of [invite, add]) expect(el.className).toContain('w-full');
    expect(invite.className).toContain('invite-chip');
    expect(invite.className).toContain('invite-chip-calm'); // gold but not glowing: Recharge is the glowing button
    expect(add.className).toContain('recharge-glow'); // the soft gold glow (index.css)
    expect(invite.className).toContain('bg-grad-reward');
    expect(invite.parentElement).toBe(add.parentElement);
    expect($('[data-testid="balance-actions"]')!.getAttribute('data-order')).toBe('invite-first');
    expect($('[data-testid="balance-caption"]')).toBeNull();
    expect($('[data-testid="balance-invite-prize"]')).toBeNull();
  });

  it('no cases at all is low too, and an unlimited plan never is', async () => {
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    expect($('[data-testid="hero-balance"]')!.getAttribute('data-low')).toBe('');
    expect($('[data-testid="balance-actions"]')!.getAttribute('data-order')).toBe('invite-first');
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: null, used: 0 } });
    await render();
    expect($('[data-testid="hero-balance"]')!.hasAttribute('data-low')).toBe(false);
    expect($('[data-testid="balance-add"]')).toBeNull(); // nothing to add to an unlimited plan
    expect($('[data-testid="balance-invite"]')).not.toBeNull(); // inviting is still offered, in the normal form
    expect($('[data-testid="balance-invite"]')!.textContent).toBe('Invite+2 free');
    act(() => root?.unmount());
    host!.remove();
    // Two cases left is not low (the number is not amber either).
    setup({ plan: { limit: 5, used: 3 } });
    await render();
    expect($('[data-testid="hero-balance"]')!.hasAttribute('data-low')).toBe(false);
    expect($('[data-testid="balance-actions"]')!.hasAttribute('data-order')).toBe(false);
  });

  it('low and invites off: Recharge alone, full width', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    expect($('[data-testid="hero-balance"]')!.getAttribute('data-low')).toBe('');
    expect($('[data-testid="balance-invite"]')).toBeNull();
    expect($('[data-testid="balance-add"]')!.className).toContain('w-full');
  });

  it('every group of the action column has the same width (all full width of the column) and the groups spread from top to bottom', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    expect(side.className).toContain('flex-col');
    expect(side.className).toContain('justify-between'); // spread evenly, level with the loyalty card's top and bottom
    expect(side.className).toContain('min-w-0');
    expect(side.children[0]!.className).toContain('w-full'); // New case
    expect(side.children[1]!.className).toContain('min-w-0'); // the balance
    expect(side.children[2]!.className).not.toMatch(/\bw-(?!full)/); // the get-more group: no width of its own, the column's
    expect(side.children[2]!.className).not.toContain('flex-1'); // nothing stretches: the spacing is the column's
  });

  it('LOW balance without a card: Invite (glowing, full width) above Recharge (full width), both groups of the column, nothing boxed', async () => {
    setup({ plan: { limit: 5, used: 4 } });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    expect(side.children).toHaveLength(3);
    const actions = $('[data-testid="balance-actions"]')!;
    expect(side.children[2]).toBe(actions);
    expect(actions.getAttribute('data-order')).toBe('invite-first');
    expect(actions.className).not.toMatch(/rounded|ring|bg-/);
    expect($('[data-testid="balance-invite"]')!.className).toContain('invite-chip');
  });

  it('an unlimited plan with invites off: only New case and the balance (no Recharge, no Invite), still without a card', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: null, used: 0 } });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    expect([...side.children]).toEqual([button(/new case/i), $('[data-testid="hero-balance"]')]);
    expect($('[data-testid="balance-add"]')).toBeNull();
    expect($('[data-testid="balance-invite"]')).toBeNull();
    expect(side.className).toContain('justify-between');
  });

  it('without anything to reward (no level, celebrations off) the left column is just the logo and the name; the right column sits beside them, compact and top-aligned, still without a card', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 1 } }, { celebrations: false });
    await render();
    expect($('[data-testid="rewards"]')).toBeNull();
    const main = $('[data-testid="hero-main"]')!;
    expect([...main.children]).toEqual([$('[data-testid="hero-top"]')]);
    expect($('[data-testid="hero-wide"]')!.className).toContain('md:grid-cols-[minmax(0,1fr)_17.5rem]');
    const side = $('[data-testid="hero-side"]')!;
    expect(side.children).toHaveLength(3);
    expect(side.getAttribute('data-mode')).toBe('compact');
    expect(gridRow(side)).toEqual([1, 1]); // level with the logo
    expect(side.className).toContain('justify-start'); // together at the top, not stretched
    expect(side.className).not.toContain('justify-between');
    for (const c of ['border-s', 'border-white/20', 'ps-4']) expect(side.className, c).toContain(c);
    for (const c of ['bg-rail', 'ring-1', 'rounded-xl']) expect(side.className, c).not.toContain(c);
  });

  it('with a notice but no loyalty card the compact column spans the whole left column (the hairline runs its full height), from the logo down', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 }, { celebrations: false });
    useBilling.setState({
      wallet: { balance: -300, negative: true, pricePerCase: 500, casesLeft: 0, giftsEarned: 0, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: null, currency: 'EGP', ledger: [] } as WalletResponse,
    });
    await render();
    expect($('[data-testid="rewards"]')).toBeNull();
    expect($('[data-testid="hero-notices"]')).not.toBeNull();
    const side = $('[data-testid="hero-side"]')!;
    expect(side.getAttribute('data-mode')).toBe('compact');
    expect(gridRow(side)).toEqual([1, 2]); // rows 1 and 2: the logo + name and the notice
  });

  it('on a phone the balance is a cell of the box\'s grid: plain centred text with the number button in it, and Recharge is the next cell; the detail line is not drawn', async () => {
    mockPhone(true);
    try {
      setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
      await render();
      const row = $('[data-testid="hero-balance"]')!;
      const add = $('[data-testid="balance-add"]')!;
      const detail = $('[data-testid="hero-detail"]')!;
      // The balance group holds the label and the number button only; Recharge is its sibling cell in the grid, not inside it.
      expect(row.parentElement).toBe($('[data-testid="hero-actions"]'));
      expect(add.parentElement).toBe(row.parentElement);
      expect(row.contains(add)).toBe(false);
      expect(detail.className).toContain('sr-only'); // read by screen readers, not drawn
      // The number is one line of text with the plural built in; no bar, no tag, no extra row for an action.
      expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
      expect(row.querySelectorAll('[role="progressbar"]')).toHaveLength(0);
      expect([...row.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual(['balance-details']);
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });

  it('the Plans page: the loyalty card on the left, the balance and "Get more cases" on the right, no card, a hairline, centred against the loyalty card (no greeting, no New case button)', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render('plans');
    expect($('[data-testid="hero-top"]')).toBeNull();
    expect($('h1')).toBeNull();
    const wide = $('[data-testid="hero-wide"]')!;
    expect(wide.className).toContain('md:grid-cols-[minmax(0,1fr)_17.5rem]');
    expect(wide.children[0]).toBe($('[data-testid="hero-main"]'));
    expect($('[data-testid="hero-main"]')!.firstElementChild).toBe($('[data-testid="rewards"]'));
    const side = $('[data-testid="hero-side"]')!;
    expect(side.firstElementChild).toBe($('[data-testid="hero-balance"]'));
    expect(side.children).toHaveLength(2); // the balance and the get-more group
    expect(side.getAttribute('data-mode')).toBe('centre');
    expect(side.className).toContain('justify-center');
    for (const c of ['border-s', 'border-white/20', 'ps-4']) expect(side.className, c).toContain(c);
    for (const c of ['bg-rail', 'ring-1', 'rounded-xl']) expect(side.className, c).not.toContain(c);
    // Level with the loyalty card (the same grid row).
    expect(gridRow(side)).toEqual(gridRow($('[data-testid="rewards"]')!));
    expect([...host!.querySelectorAll('button')].some((b) => /new case/i.test(b.textContent ?? ''))).toBe(false);
    // The same group: number, Recharge, Invite.
    for (const id of ['balance-details', 'balance-add', 'balance-invite']) expect($(`[data-testid="${id}"]`), id).not.toBeNull();
    expect(host!.querySelector('section')!.getAttribute('aria-label')).toBe('Your balance');
  });

  it('the Plans page with nothing to reward: the balance and "get more cases" alone, in the width of the action column, no card and no hairline (nothing to part from)', async () => {
    setup({ plan: { limit: 5, used: 1 } }, { celebrations: false });
    await render('plans');
    expect($('[data-testid="rewards"]')).toBeNull();
    expect($('[data-testid="hero-main"]')).toBeNull();
    expect($('[data-testid="hero-wide"]')!.className).toContain('md:max-w-[19rem]');
    expect($('[data-testid="hero-balance"]')).not.toBeNull();
    const side = $('[data-testid="hero-side"]')!;
    expect(side.className).not.toContain('border-s');
    for (const c of ['bg-rail', 'ring-1', 'rounded-xl']) expect(side.className, c).not.toContain(c);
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
  it('a new gift: the box glows, a highlight row says what and why, and the balance pulses once', async () => {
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
    expect(row.textContent).toContain('+2 free credits');
    expect(row.textContent).toContain('For inviting a colleague');
    expect(row.querySelector('button')!.textContent).toBe('Got it');
    expect($('[data-testid="hero-total"]')!.className).toContain('hero-pulse');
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
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+2 free credits');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('You reached Silver');
  });

  it('several gifts stack into one total with at most three reasons, then "and N more"', async () => {
    await seen();
    withGifts([referral('a', 50_000), levelGift('b', 40_000), referral('c', 30_000, 1, 'invitee'), referral('d', 20_000, 3), referral('e', 10_000)]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+10 free credits');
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
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+2 free credits');
    expect(host!.querySelectorAll('[data-testid="gift-line"]')).toHaveLength(1);
  });

  it('a gift pushed by another feature (a campaign) shows with its own words', async () => {
    await seen();
    useGiftSignals.setState({ signals: [{ ids: ['campaign:eid'], cases: 3, reason: 'campaign', label: 'Eid gift', at: Date.now() - 1000 }] });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+3 free credits');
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
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+2 free credits');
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
    expect($('[data-testid="hero-total"]')!.className).not.toContain('hero-pulse');
  });

  it('almost there: 3 or fewer cases to the next level turns the ring amber (the words say the same); further away it stays white', async () => {
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 23 } });
    await render();
    expect($('[data-testid="reward-headline"]')!.textContent).toBe('2 more cases to Silver');
    expect($('[data-testid="reward-prize"]')!.textContent).toBe('Prize: +2 free credits');
    expect($('[data-testid="reward-headline"]')!.hasAttribute('data-almost')).toBe(true);
    expect($('[data-testid="reward-ring"]')!.getAttribute('data-tone')).toBe('amber');
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 20 } });
    await render();
    expect($('[data-testid="reward-headline"]')!.textContent).toBe('5 more cases to Silver');
    expect($('[data-testid="reward-headline"]')!.hasAttribute('data-almost')).toBe(false);
    expect($('[data-testid="reward-ring"]')!.getAttribute('data-tone')).toBe('white');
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
    expect($('[data-testid="gift-total"]')!.textContent).toBe('+4 رصيد مجاني');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('وصلت إلى فضي');
    expect($('[data-testid="gift-row"]')!.textContent).toContain('لأنك دعوت زميلا');
    expect($('[data-testid="reward-headline"]')!.textContent).toBe('بقيت حالتان للوصول إلى فضي');
    expect($('[data-testid="reward-prize"]')!.textContent).toBe('الجائزة: +2 رصيد مجاني');
    expect(button(i18n.t('hero.gotIt'))).toBeDefined();
    await i18n.changeLanguage('en');
  });
});

/* ------------------------------ reduced motion ------------------------------ */

describe('reduced motion', () => {
  it('the ring is drawn at its value at once only when Motion is Off; a phone that asks for less motion grows it gently, like everyone else', async () => {
    const { renderToString } = await import('react-dom/server');
    const { useGrown } = await import('./HeroAction');
    function Probe() {
      return <span>{String(useGrown())}</span>;
    }
    const real = window.matchMedia;
    chooseMotion('off');
    expect(renderToString(<Probe />)).toContain('true');
    chooseMotion('auto');
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    expect(renderToString(<Probe />)).toContain('false');
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    expect(renderToString(<Probe />)).toContain('false');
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

  it('the top: [full logo, the sync + bell cluster] and the name as the headline under the logo; then the 2 x 2 grid (New case, invite chip, balance, Recharge); no small greeting, no smart line', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(host!.querySelector('section')!.hasAttribute('data-compact')).toBe(true);
    const top = $('[data-testid="hero-top"]')!;
    const actions = $('[data-testid="hero-actions"]')!;
    expect(top.contains(actions)).toBe(false);
    expect($('[data-testid="hero-body"]')!.contains(actions)).toBe(true);
    const parts = [
      top.querySelector('svg[aria-label="CaseCapture"]'),
      top.querySelector('[data-testid="phone-status"]'),
      top.querySelector('h1'),
      actions,
      $('[data-testid="hero-total"]'),
    ];
    expect(parts.every(Boolean), parts.map(Boolean).join()).toBe(true);
    for (let i = 0; i < parts.length - 1; i++) expect(parts[i]!.compareDocumentPosition(parts[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    // The small greeting line is gone; the status cluster is the quiet sync icon and the bell.
    expect(top.querySelector('p[aria-hidden]')).toBeNull();
    expect(top.querySelector('[data-testid="phone-status"] [data-sync-state]')!.getAttribute('data-sync-state')).toBe('synced');
    expect(top.querySelector('[data-testid="phone-status"] [data-bell="bare"]')).not.toBeNull();
    // The FULL logo (icon + wordmark), not the mark: a wide view box, 24px high, never squashed, hidden from screen readers.
    const logo = top.querySelector('svg[aria-label="CaseCapture"]')!;
    expect(logo.getAttribute('viewBox')).toBe(FULL_VIEWBOX);
    const [, , w, h] = logo.getAttribute('viewBox')!.split(' ').map(Number);
    expect(w! / h!).toBeGreaterThan(3);
    for (const c of ['!h-8', 'w-auto', 'max-w-none']) expect(logo.getAttribute('class'), c).toContain(c);
    const wrap = $('[data-testid="hero-logo"]')!;
    expect(wrap.getAttribute('aria-hidden')).toBe('true');
    expect(wrap.className).toContain('shrink-0');
    expect(wrap.contains(logo)).toBe(true);
    expect(logo.querySelectorAll('path').length).toBeGreaterThan(ICON_PATHS.length);
    expect(host!.querySelectorAll('svg[aria-label="CaseCapture"]')).toHaveLength(1);
    // The chip is not in the first row: it is the New case button's sibling in the grid.
    const chip = $('[data-invite-chip]')!;
    expect(chip.parentElement).toBe(actions);
    expect(top.querySelector('[data-testid="phone-status"]')!.contains(chip)).toBe(false);
    expect(chip.textContent).toBe('Invite +2'); // the phone query is mocked as the narrowest phone
    expect(chip.getAttribute('aria-label')).toBe('Invite a colleague, get 2 free credits');
    expect(chip.className).toContain('min-h-[46px]');
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(1);
    // The balance is drawn in the grid below (not in the top block); the smart line is not there.
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
    expect($('[data-testid="hero-total-live"]')!.getAttribute('aria-live')).toBe('polite');
    expect($('[data-testid="hero-total"]')!.className).not.toContain('sr-only');
    expect(top.contains($('[data-testid="hero-total"]'))).toBe(false);
    expect($('[data-testid="smart-line"]')).toBeNull();
  });

  it('exactly one New case button in the box on a phone: the solid white one, first cell of the grid, the whole cell wide, and it opens the New case dialog', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const buttons = [...host!.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? ''));
    expect(buttons).toHaveLength(1);
    const btn = buttons[0]!;
    const actions = $('[data-testid="hero-actions"]')!;
    expect(btn.parentElement).toBe(actions);
    expect(actions.firstElementChild).toBe(btn);
    for (const c of ['min-h-[46px]', 'w-full', 'rounded-xl', 'bg-white', 'text-rail', 'font-semibold']) expect(btn.className, c).toContain(c);
    expect(btn.className).not.toContain('col-span-2'); // invites are on: it shares the row with the chip
    expect(btn.querySelector('svg')).not.toBeNull();
    // Beside the chip, button first (the chip is the second cell).
    const chip = actions.querySelector('[data-invite-chip]')!;
    expect(btn.nextElementSibling).toBe(chip);
    expect(actions.className).toContain('grid');
    await act(async () => btn.click());
    expect(showNew).toHaveBeenCalledTimes(1);
  });

  it('the sync icon and the bell sit in the first row (logo at the start, cluster at the end), 12px above the name, so no touch area reaches the name, the button or the chip', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const top = $('[data-testid="hero-top"]')!;
    const rows = [...top.children];
    expect(rows).toHaveLength(2); // the logo row and the name; the buttons are the grid under the top block
    expect(rows[0]!.querySelector('[data-testid="phone-status"]')).not.toBeNull();
    expect(rows[0]!.querySelector('svg[aria-label="CaseCapture"]')).not.toBeNull();
    // The logo is the row's first child (the start side, also in Arabic), the cluster the last one, pushed to the end by an auto margin.
    expect(rows[0]!.firstElementChild).toBe($('[data-testid="hero-logo"]'));
    expect(rows[0]!.lastElementChild).toBe($('[data-testid="phone-status"]'));
    expect($('[data-testid="phone-status"]')!.className).toContain('ms-auto');
    expect(rows[1]).toBe($('[data-testid="hero-name"]'));
    expect(rows[1]!.querySelector('h1')).not.toBeNull();
    expect($('[data-testid="hero-top"]')!.nextElementSibling).toBe($('[data-testid="hero-body"]'));
    // The cluster's 44px boxes reach about 10px under the first row; the name row starts 12px (mt-3) under it, the grid 10px under the name.
    expect(rows[1]!.className).toContain('mt-3');
    expect($('[data-testid="hero-body"]')!.className).toContain('mt-2.5');
    expect($('[data-testid="phone-status"]')!.className).toContain('-my-2.5');
  });

  it('wider phones get the short invite wording in the second cell, and with invites off New case takes both columns of the first row', async () => {
    window.matchMedia = ((q: string) => ({ matches: /max-width/.test(q) && !q.includes('399'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-invite-chip]')!.textContent).toBe('Get 2 free credits');
    expect($('[data-invite-chip]')!.className).toContain('min-h-[46px]');
    act(() => root?.unmount());
    host!.remove();
    useReferral.setState({ data: null, state: 'idle' });
    await render();
    expect($('[data-invite-chip]')).toBeNull();
    const actions = $('[data-testid="hero-actions"]')!;
    const newCase = button(/new case/i)!;
    expect(actions.firstElementChild).toBe(newCase);
    expect(newCase.className).toContain('col-span-2');
    // The second row is unchanged: the balance, then Recharge.
    expect([...actions.children].map((c) => c.getAttribute('data-testid'))).toEqual([null, 'hero-balance', 'balance-add']);
  });
  it('the name is the one h1: bold, wrapping (never cut off), auto direction, with the greeting for screen readers', async () => {
    useSettings.setState({ doctor: 'Yousef Samy' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const all = host!.querySelectorAll('h1');
    expect(all).toHaveLength(1);
    const h1 = all[0]!;
    expect(h1.getAttribute('dir')).toBe('auto');
    expect(h1.className).toContain('break-words');
    expect(h1.className).toContain('font-bold');
    expect(h1.className).toContain('text-[20px]');
    for (const cut of ['truncate', 'line-clamp', 'text-ellipsis', 'whitespace-nowrap', 'overflow-hidden']) expect(h1.className, cut).not.toContain(cut);
    // What the eye sees is the name; what is announced is the greeting and the name.
    const visible = [...h1.childNodes].filter((n) => !(n instanceof HTMLElement && n.classList.contains('sr-only'))).map((n) => n.textContent).join('');
    expect(visible).toBe('Dr. Yousef Samy');
    expect(h1.querySelector('.sr-only')!.textContent).toMatch(/^Good (morning|afternoon|evening), $/);
    expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Yousef Samy$/);
    expect(host!.querySelector('section')!.getAttribute('aria-labelledby')).toBe(h1.id);
  });
  it('a very long name wraps over lines and is all there; an Arabic name keeps its own direction', async () => {
    const long = 'Mohamed Abdelrahman El-Sayed Ibrahim Hassan Al-Mahdy Abdelfattah';
    useSettings.setState({ doctor: long });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(host!.querySelector('h1')!.textContent).toContain(`Dr. ${long}`);
    expect(host!.querySelector('h1')!.className).toContain('break-words');
    expect(host!.querySelector('h1')!.className).not.toContain('truncate');
    act(() => root?.unmount());
    host!.remove();
    useSettings.setState({ doctor: 'يوسف سامي' });
    await render();
    expect(host!.querySelector('h1')!.textContent).toMatch(/Good (morning|afternoon|evening), د\. يوسف سامي$/);
    expect(host!.querySelector('h1')!.getAttribute('dir')).toBe('auto');
  });

  it('with no name set the greeting itself is the h1 (the box is never headless): no hidden prefix, still exactly one h1, the chip and button in the second row', async () => {
    useSettings.setState({ doctor: '' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    const h1 = host!.querySelector('h1')!;
    expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening)$/);
    expect(h1.querySelector('.sr-only')).toBeNull();
    expect($('[data-testid="hero-top"] p[aria-hidden]')).toBeNull();
    expect(h1.getAttribute('dir')).toBe('auto');
    expect(h1.className).toContain('font-bold');
    expect(h1.className).toContain('text-[20px]');
    const top = $('[data-testid="hero-top"]')!;
    const order = [top.querySelector('svg[aria-label="CaseCapture"]'), top.querySelector('[data-testid="phone-status"]'), h1, $('[data-testid="hero-actions"]')];
    expect(order.every(Boolean)).toBe(true);
    for (let i = 0; i < order.length - 1; i++) expect(order[i]!.compareDocumentPosition(order[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    expect($('[data-testid="hero-actions"]')!.querySelector('[data-invite-chip]')).not.toBeNull();
  });
  it('the sync + bell cluster is on the dark tone here, and the sync icon is quiet (no words when all is well)', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const status = $('[data-testid="phone-status"]')!;
    expect(status.querySelector('[data-sync-state]')!.textContent).toBe('');
    expect(status.querySelector('[data-sync-state] > span')!.className).toContain('text-white/75');
    expect(status.querySelector('[data-bell="bare"]')!.className).toContain('text-white');
    expect(status.querySelectorAll('button')).toHaveLength(2);
  });

  it('the New case button is the same one on a bigger screen: with the phone query off it is in the right column, not in a second row', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    mockPhone(false);
    await render();
    // ONE New case button: in the action column (the loyalty card's own is gone).
    const buttons = [...host!.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? ''));
    expect(buttons).toHaveLength(1);
    expect($('[data-testid="hero-side"]')!.firstElementChild).toBe(buttons[0]);
    expect($('[data-testid="rewards"]')!.contains(buttons[0]!)).toBe(false);
    await act(async () => buttons[0]!.click());
    expect(showNew).toHaveBeenCalledTimes(1);
    expect($('[data-testid="hero-actions"]')).toBeNull();
    expect(host!.querySelector('section')!.hasAttribute('data-compact')).toBe(false);
    // The number is bigger in the balance card.
    expect($('[data-testid="hero-total"]')!.className).toContain('text-[32px]');
  });

  it('the balance is plain centred text in its cell on a phone: the number button (about 20px bold), the Recharge outline button beside it; the name is drawn small above the number and the quiet line is only for screen readers; no row per source', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 28 }, balance: 6000 });
    await render();
    const row = $('[data-testid="hero-balance"]')!;
    expect(host!.querySelectorAll('[data-testid="hero-balance"]')).toHaveLength(1);
    expect(host!.querySelectorAll('[data-testid^="bar-"]')).toHaveLength(0);
    expect($('[data-testid="hero-total"]')!.className).toContain('text-[20px]');
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
    expect($('[data-testid="hero-label"]')!.className).not.toContain('sr-only');
    expect($('[data-testid="hero-label"]')!.querySelector('svg')).not.toBeNull();
    // Everything the quiet line says is still in the page, for screen readers; the details pop-up shows it to everyone else.
    expect($('[data-testid="hero-detail"]')!.textContent).toBe(`Plan 0 of 5 · ends ${shortOn(28)} · Credits 12`);
    expect($('[data-testid="hero-detail"]')!.className).toContain('sr-only');
    // The number button has a 44px touch area from its invisible ::after (it reaches up over the small label).
    expect($('[data-testid="balance-details"]')!.className).toContain('after:-inset-y-[9px]');
    // Recharge: one, the outline style (transparent, white text, a white ring), at least 44px high.
    const add = $('[data-testid="balance-add"]')!;
    expect(row.contains(add)).toBe(false);
    expect(add.className).toContain('min-h-[46px]');
    expect(add.className).toContain('bg-transparent');
    expect(add.className).not.toMatch(/(^|\s)bg-white(\s|$)/);
  });

  it('which source is next is only said to screen readers on a phone too (no "Next" tag), and the row is a named group', async () => {
    setup({ trial: { limit: 3, used: 3 }, balance: 6000 });
    await render();
    expect(text()).not.toContain('Next case uses this');
    expect($('[data-testid="hero-next-uses"]')!.className).toContain('sr-only');
    expect($('[data-testid="hero-next-uses"]')!.textContent).toBe('The next export uses your credits.');
    expect($('[data-testid="hero-balance"]')!.getAttribute('role')).toBe('group');
    expect($('[data-testid="hero-detail"]')!.textContent).toBe('Free credits 0 of 3 · Credits 12');
  });

  it('nothing covers the next case: the box has the white pill in the row and one quiet Recharge in the notice, both opening the same chooser', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0 });
    await render();
    expect($('[data-testid="balance-add"]')!.className).toContain('ring-reward/85');
    expect($('[data-testid="notice-add"]')!.dataset.pill).toBe('glass');
    expect($('[data-testid="notice-add"]')!.className).toContain('ring-white/50');
    expect($('[data-testid="notice-add"]')!.className).toContain('after:-inset-y-2'); // 44px touch area
    expect(host!.querySelectorAll('[data-pill="primary"]')).toHaveLength(0);
    for (const id of ['notice-recharge', 'notice-plans', 'action-plan-renew', 'action-credits-recharge']) expect($(`[data-testid="${id}"]`), id).toBeNull();
    await act(async () => $('[data-testid="notice-add"]')!.click());
    expect(useAddCases.getState().open).toBe(true);
    useAddCases.getState().hide();
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(useAddCases.getState().open).toBe(true);
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toBeNull();
  });

  it('offline: Recharge is still there (the chooser explains what needs the connection)', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    useSession.setState({ online: false });
    await render();
    expect(($('[data-testid="balance-add"]') as HTMLButtonElement).disabled).toBe(false);
    expect(host!.querySelectorAll('[disabled]')).toHaveLength(0);
  });

  it('the rewards box is one slim row that is OPEN by default: a trophy, ONE line with the goal and the prize, the streak and a chevron (no bar while open), with the full card under it and no second New case button', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const toggle = $('[data-testid="rewards-toggle"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="rewards"]')!.hasAttribute('data-open')).toBe(true);
    expect($('[data-testid="rewards-body"]')!.textContent).toContain('17 more cases to Silver');
    expect($('[data-testid="rewards-body"]')!.textContent).toContain('Prize: +2 free credits');
    expect($('[data-testid="rewards-body"]')!.querySelectorAll('[data-medal]')).toHaveLength(3);
    expect($('[data-testid="reward-new-case"]')).toBeNull(); // a phone already has two New case buttons
    // The collapsed row: ONE line with the goal and the prize.
    expect($('[data-testid="reward-row"]')!.textContent).toBe('17 to Silver · +2 free');
    expect(toggle.textContent).toContain('17 to Silver · +2 free');
    expect($('[data-testid="streak-mini"]')).toBeNull(); // no streak recorded yet
    expect(toggle.getAttribute('aria-label')).toContain('17 more cases to Silver. Prize: +2 free credits');
    // Still a slim row with a 44px touch area (the invisible ::after reaches 6px above and below its 32px).
    expect(toggle.className).toContain('min-h-8');
    expect(toggle.className).toContain('after:-inset-y-1.5');
    // The trophy is decoration inside the button: the button's own name carries the meaning. No mini ring any more, and no bar while the card is open (its big ring says it).
    expect(toggle.querySelector('[role="progressbar"]')).toBeNull();
    expect(toggle.querySelector('[data-testid="reward-ring-mini"]')).toBeNull();
    expect(toggle.querySelector('[data-testid="reward-icon"]')!.getAttribute('class')).toContain('lucide-trophy');
    expect(toggle.querySelector('[data-testid="reward-bar"]')).toBeNull();
    expect($('[data-testid="rewards-body"] [data-testid="reward-ring"]')).not.toBeNull();
  });

  it('a saved "closed" stays closed (the dentist\'s own choice), and tapping opens it', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="rewards-body"]')).toBeNull();
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(true);
  });

  it('it shows the next-reward line, the streak, the medals and the gifts earned, and tapping closes it for good (remembered)', async () => {
    await kvSet(WEEKS_KEY, [weekKey(Date.now())]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    const wallet = { balance: 6000, negative: false, pricePerCase: 500, casesLeft: 12, giftsEarned: 4, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: SILVER, currency: 'EGP', ledger: [] } as WalletResponse;
    useBilling.setState({ wallet });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="streak-mini"]')!.textContent).toBe('1');
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    const body = $('[data-testid="rewards-body"]')!;
    expect(body.textContent).toContain('17 more cases to Silver');
    expect(body.querySelector('[data-testid="streak"]')).not.toBeNull();
    expect(body.querySelectorAll('[data-medal]')).toHaveLength(3);
    expect(body.textContent).toContain('4 free credits earned so far');
    // Nothing was saved yet: the default is open. Tapping closes it, and a fresh visit stays closed.
    expect(await kvGet(REWARDS_OPEN_KEY, 'unset')).toBe('unset');
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect(await kvGet(REWARDS_OPEN_KEY, true)).toBe(false);
    await remount();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('a new gift opens it by itself with the glow, never hidden behind a tap; Got it brings it back to the remembered (closed) state', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(true);
    expect($('[data-testid="gift-row"]')!.textContent).toContain('+2 free credits');
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(false); // the dentist's own choice was not touched
    await act(async () => $('[data-testid="gift-got-it"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect($('[data-testid="gift-row"]')).toBeNull();
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="rewards"]')!.hasAttribute('data-glow')).toBe(false);
  });

  it('the level-up moment (a gift and a new medal together): tapping closes it on the same frame and it stays closed when the medal stops shining 4 seconds later', async () => {
    await kvSet(MEDAL_SEEN_KEY, 10);
    await seen();
    withGifts([referral('a')]);
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26 } });
    await render();
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect(host!.querySelector('[data-new]')!.getAttribute('data-medal')).toBe('25');
    act(() => $('[data-testid="rewards-toggle"]')!.click());
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false'); // no waiting: the same frame
    expect($('[data-testid="rewards-body"]')).toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 4_600)));
    expect(await kvGet(MEDAL_SEEN_KEY, 0)).toBe(25); // the medal timer has fired
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="rewards-body"]')).toBeNull();
  }, 15_000);

  it('a saved "closed" is never drawn open on the way in, and a tap is immediate', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const opened: boolean[] = [];
    const watch = new MutationObserver(() => opened.push($('[data-testid="rewards-body"]') !== null));
    watch.observe(host, { childList: true, subtree: true });
    await act(async () =>
      root!.render(
        <MemoryRouter>
          <CasesHero variant="home" />
        </MemoryRouter>,
      ),
    );
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    watch.disconnect();
    expect(opened.some(Boolean)).toBe(false);
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    act(() => $('[data-testid="rewards-toggle"]')!.click());
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="rewards-body"]')).not.toBeNull();
  });

  it('it also opens when a level is almost reached (the first time), and for a medal reached since the last visit', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 23 } });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-testid="rewards-body"]')!.textContent).toContain('2 more cases to Silver');
    expect($('[data-testid="rewards-body"] [data-testid="reward-ring"]')!.getAttribute('data-tone')).toBe('amber');
    expect($('[data-testid="reward-bar"]')).toBeNull(); // open: the big ring says it, no bar
    // Already pointed out before: it stays closed.
    await kvSet(ALMOST_SEEN_KEY, 'Silver');
    await remount();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect($('[data-testid="rewards-toggle"]')!.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-testid="reward-bar"]')!.getAttribute('data-tone')).toBe('amber'); // the amber tone stays, now on the bar of the closed row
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
    expect($('[data-testid="rewards-toggle"]')!.textContent).toContain('17 to Silver');
    expect($('[data-testid="streak-mini"]')).toBeNull();
    expect($('[data-testid="rewards-body"]')).not.toBeNull();
    expect($('[data-testid="medals"]')).toBeNull();
    expect($('[data-testid="streak"]')).toBeNull();
  });

  it('the Plans page uses the same phone form without the greeting', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render('plans');
    expect($('[data-testid="hero-top"]')).toBeNull();
    expect(host!.querySelector('h1')).toBeNull();
    expect($('[data-testid="hero-label"]')!.textContent).toBe('Balance');
    expect($('[data-testid="hero-total"]')!.className).toContain('text-[20px]');
    expect($('[data-testid="rewards"]')!.hasAttribute('data-compact')).toBe(true);
    expect(host!.querySelector('section')!.firstElementChild).toBe($('[data-testid="hero-body"]'));
    // One row of the same grid: the balance (centred text), then Recharge (outline); no New case, no invite.
    expect([...$('[data-testid="hero-actions"]')!.children].map((c) => c.getAttribute('data-testid'))).toEqual(['hero-balance', 'balance-add']);
  });

  it('works in Arabic: short chip, the Arabic name and number, the quiet line and the pill on the phone', async () => {
    await i18n.changeLanguage('ar');
    useSettings.setState({ doctor: 'يوسف' });
    setup({ plan: { limit: 5, used: 5, endsInDays: 28 }, balance: 6000, level: SILVER });
    await render();
    expect($('[data-invite-chip]')!.textContent).toBe(i18n.t('invite.chipMini', { count: 2 }));
    expect($('[data-invite-chip]')!.textContent).toBe('ادع +2');
    expect($('[data-testid="hero-label"]')!.textContent).toBe('الرصيد');
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 رصيد');
    expect($('[data-testid="balance-details"]')!.getAttribute('aria-label')).toBe('الرصيد: 12 رصيد. عرض التفاصيل');
    expect($('[data-testid="hero-detail"]')!.textContent).toMatch(/^الباقة 0 من 5 · تنتهي .+ · الرصيد 12$/);
    expect($('[data-testid="balance-add"]')!.textContent).toBe('اشحن الرصيد');
    expect($('[data-testid="rewards-toggle"]')!.textContent).toContain('17 للوصول إلى فضي · +2 مجانا');
    // The top: the Arabic comma ends the screen-reader-only greeting, the Arabic name is the headline.
    expect(host!.querySelector('h1 .sr-only')!.textContent).toMatch(/،\s$/);
    expect(host!.querySelector('h1')!.textContent).toMatch(/، د\. يوسف$/);
    await i18n.changeLanguage('en');
  });
});

/* ------------------------------ tablet and desktop: the headline ------------------------------ */

describe('CasesHero on a tablet or desktop', () => {
  beforeEach(() => mockPhone(false));
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('the name under the logo is the bold headline (one h1, the greeting only for screen readers); no small greeting, no status cluster (the rail has them); New case is in the action column', async () => {
    useSettings.setState({ doctor: 'Yousef Samy' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render('home', { work: { count: 4, resume: null } });
    const top = $('[data-testid="hero-top"]')!;
    const h1 = top.querySelector('h1')!;
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Yousef Samy$/);
    expect(h1.querySelector('.sr-only')!.textContent).toMatch(/^Good (morning|afternoon|evening), $/); // only the name is seen
    for (const c of ['text-[22px]', 'sm:text-[24px]', 'font-bold', 'break-words']) expect(h1.className, c).toContain(c);
    expect(h1.getAttribute('dir')).toBe('auto');
    expect(top.querySelector('p[aria-hidden]')).toBeNull();
    expect(top.querySelector('[data-testid="phone-status"]')).toBeNull();
    expect($('[data-testid="hero-actions"]')).toBeNull();
    // The balance is not part of the top: it is the balance card, announced politely when it changes.
    expect(top.querySelector('[data-testid="hero-total"]')).toBeNull();
    const total = $('[data-testid="hero-balance"] [data-testid="hero-total"]')!;
    expect(total.textContent).toBe('12 credits');
    expect($('[data-testid="hero-total-live"]')!.getAttribute('aria-live')).toBe('polite');
    // Full logo, then the name under it; the buttons are in the right column. No smart line.
    expect(top.querySelector('button')).toBeNull();
    expect(top.querySelector('svg[aria-label="CaseCapture"]')!.getAttribute('viewBox')).toBe(FULL_VIEWBOX);
    const newCase = button(/new case/i)!;
    expect($('[data-testid="hero-side"]')!.contains(newCase)).toBe(true);
    const order = [top.querySelector('svg[aria-label="CaseCapture"]'), h1, newCase, total];
    for (let i = 0; i < order.length - 1; i++) expect(order[i]!.compareDocumentPosition(order[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    expect($('[data-testid="smart-line"]')).toBeNull();
    expect($('[data-testid="smart-line-space"]')).toBeNull();
  });
  it('a long name wraps instead of being cut, and no name leaves just the greeting as the headline', async () => {
    useSettings.setState({ doctor: 'Mohamed Abdelrahman El-Sayed Ibrahim Hassan' });
    setup({ plan: { limit: 5, used: 1 } });
    await render();
    expect(host!.querySelector('h1')!.className).not.toContain('truncate');
    expect(host!.querySelector('h1')!.textContent).toContain('Mohamed Abdelrahman El-Sayed Ibrahim Hassan');
    act(() => root?.unmount());
    host!.remove();
    useSettings.setState({ doctor: '' });
    await render();
    expect(host!.querySelector('h1')!.textContent).toMatch(/^Good (morning|afternoon|evening)$/);
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
  });

  it('the Plans page has the same one balance row (the number big and bold) and no smart line, on every size', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render('plans');
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
    expect($('[data-testid="hero-total"]')!.className).toContain('text-[32px]');
    expect($('[data-testid="hero-total"]')!.className).toContain('font-bold');
    expect($('[data-testid="smart-line"]')).toBeNull();
    expect($('[data-testid="smart-line-space"]')).toBeNull();
  });
});

/* ------------------------------ wide screens: the name beside the logo, the balance centred ------------------------------ */

describe('CasesHero wide: the name beside the logo', () => {
  const INLINE = '@[34rem]:';

  it('hero-top is a container; its one row is [logo, divider, name], the name centred on the logo from 34rem and under the logo below it', async () => {
    useSettings.setState({ doctor: 'Yousef Samy' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const top = $('[data-testid="hero-top"]')!;
    expect(top.className).toContain('@container'); // it measures its own column, not the screen (no JavaScript)
    expect(top.className).toContain('min-w-0');
    const row = $('[data-testid="hero-top-row"]')!;
    expect(row.parentElement).toBe(top);
    expect([...row.children].map((c) => c.getAttribute('data-testid'))).toEqual(['hero-logo', 'hero-divider', 'hero-name']);
    // Narrow column: stacked, logo then name, as before. From 34rem: one row, vertically centred.
    for (const c of ['flex', 'flex-col', 'items-start', `${INLINE}flex-row`, `${INLINE}items-center`]) expect(row.className, c).toContain(c);
    const name = $('[data-testid="hero-name"]')!;
    for (const c of ['min-w-0', 'mt-2', `${INLINE}mt-0`, `${INLINE}flex-1`]) expect(name.className, c).toContain(c); // 8px under the logo when stacked, none beside it
    expect(name.contains(top.querySelector('h1'))).toBe(true);
    // The whole container query is in the classes: nothing measures the screen.
    expect(row.className).not.toMatch(/\bmd:|\blg:|\bxl:/);
  });

  it('the logo row takes the whole width of the box when the right column starts lower, so the name fits beside the logo on an upright tablet', async () => {
    useSettings.setState({ doctor: 'Yousef Samy' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    expect($('[data-testid="hero-side"]')!.getAttribute('data-mode')).toBe('spread');
    expect($('[data-testid="hero-top"]')!.className).toContain('col-span-full');
    expect($('[data-testid="hero-top"]')!.className).not.toContain('col-start-1');
  });

  it('with no loyalty card the right column starts at the top beside the logo, so the logo row keeps to the left column', async () => {
    useSettings.setState({ doctor: 'Yousef Samy' });
    setup({ plan: { limit: 5, used: 1 } }, { celebrations: false });
    await render();
    expect($('[data-testid="hero-side"]')!.getAttribute('data-mode')).toBe('compact');
    expect($('[data-testid="hero-top"]')!.className).toContain('col-start-1');
    expect($('[data-testid="hero-top"]')!.className).not.toContain('col-span-full');
  });

  it('the divider is a thin white line (1px, about 30%, about the height of the name, 16px each side), hidden from screen readers, and not drawn below 34rem', async () => {
    useSettings.setState({ doctor: 'Yousef Samy' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const divider = $('[data-testid="hero-divider"]')!;
    expect(divider.getAttribute('aria-hidden')).toBe('true');
    expect(divider.children).toHaveLength(0);
    expect(divider.textContent).toBe('');
    for (const c of ['w-px', 'h-7', 'bg-white/30', 'mx-4', 'shrink-0', 'hidden', `${INLINE}block`]) expect(divider.className, c).toContain(c);
    expect(divider.className).not.toMatch(/\b(?:ml|mr|left|right)-/);
  });

  it('the name is still the one h1 with the same rules: hidden greeting, Dr. handling, auto direction, same size and weight; no name makes the greeting the h1', async () => {
    useSettings.setState({ doctor: 'Dr. Mona' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const h1 = $('[data-testid="hero-name"] h1')!;
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Mona$/); // not "Dr. Dr."
    expect(h1.querySelector('.sr-only')!.textContent).toMatch(/^Good (morning|afternoon|evening), $/);
    expect(h1.getAttribute('dir')).toBe('auto');
    for (const c of ['text-[22px]', 'sm:text-[24px]', 'font-bold', 'break-words', 'min-w-0']) expect(h1.className, c).toContain(c);
    expect(host!.querySelector('section')!.getAttribute('aria-labelledby')).toBe(h1.id);
    act(() => root?.unmount());
    host!.remove();
    useSettings.setState({ doctor: '' });
    await render();
    const bare = $('[data-testid="hero-name"] h1')!;
    expect(bare.textContent).toMatch(/^Good (morning|afternoon|evening)$/);
    expect(bare.querySelector('.sr-only')).toBeNull();
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    // With no name the divider is still part of the row (it is the layout, not the name); the logo stays decoration.
    expect($('[data-testid="hero-logo"]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('a very long name wraps inside its own area (never cut off, never overflowing the logo or the divider)', async () => {
    useSettings.setState({ doctor: 'Mohamed Abdelrahman El-Sayed Ibrahim Hassan Al-Sharif Al-Masri' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const name = $('[data-testid="hero-name"]')!;
    const h1 = name.querySelector('h1')!;
    expect(h1.textContent).toContain('Mohamed Abdelrahman El-Sayed Ibrahim Hassan Al-Sharif Al-Masri');
    expect(h1.className).not.toContain('truncate');
    expect(h1.className).not.toContain('whitespace-nowrap');
    expect(h1.className).toContain('break-words');
    expect(name.className).toContain('min-w-0'); // may shrink below its text, so it wraps instead of pushing the row wider
    expect(name.className).toContain(`${INLINE}flex-1`);
    expect($('[data-testid="hero-logo"]')!.className).toContain('shrink-0'); // the logo and divider keep their size
    expect($('[data-testid="hero-divider"]')!.className).toContain('shrink-0');
    expect(name.className).not.toMatch(/overflow-hidden|truncate/);
  });

  it('in Arabic the same order is in the page (the row mirrors by itself: logo on the right, then the divider, then the name); logical CSS only', async () => {
    await i18n.changeLanguage('ar');
    try {
      useSettings.setState({ doctor: 'محمد عبد الرحمن' });
      setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
      await render();
      const row = $('[data-testid="hero-top-row"]')!;
      expect([...row.children].map((c) => c.getAttribute('data-testid'))).toEqual(['hero-logo', 'hero-divider', 'hero-name']);
      expect(row.querySelector('h1')!.textContent).toContain('محمد عبد الرحمن');
      expect(row.querySelector('h1')!.getAttribute('dir')).toBe('auto');
      expect(row.outerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-(?:\d|\[)/);
      expect(row.className).not.toMatch(/\brtl:/);
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('the Plans page has no logo, no name and no divider; the loading and error boxes keep the logo row with the name', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render('plans');
    for (const id of ['hero-top', 'hero-top-row', 'hero-logo', 'hero-name', 'hero-divider']) expect($(`[data-testid="${id}"]`), id).toBeNull();
    act(() => root?.unmount());
    host!.remove();
    useSession.setState({ licence: null });
    useSettings.setState({ doctor: 'Yousef' });
    await render(); // loading
    expect($('[data-testid="hero-top-row"]')!.children).toHaveLength(3);
    expect($('[data-testid="hero-name"] h1')).not.toBeNull();
    act(() => root?.unmount());
    host!.remove();
    useBilling.setState({ subState: { status: 'error', error: 'network' } });
    await render(); // error
    expect($('[data-testid="hero-top-row"]')!.children).toHaveLength(3);
  });

  it('a phone is untouched: no container, no divider, the name under the logo row exactly as before', async () => {
    mockPhone(true);
    try {
      useSettings.setState({ doctor: 'Yousef' });
      setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
      await render();
      const top = $('[data-testid="hero-top"]')!;
      expect(top.className).not.toContain('@container');
      expect($('[data-testid="hero-top-row"]')).toBeNull();
      expect($('[data-testid="hero-divider"]')).toBeNull();
      expect(top.innerHTML).not.toContain('@[');
      expect($('[data-testid="hero-name"]')!.className).toBe('mt-3 min-w-0');
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });
});

describe('CasesHero wide: the balance is centred in the action column', () => {
  const centred = () => {
    const balance = $('[data-testid="hero-balance"]')!;
    const label = $('[data-testid="hero-label"]')!;
    const open = $('[data-testid="balance-details"]')!;
    return { balance, label, open, block: label.parentElement! };
  };

  it('the label and the number (with its chevron) share one centre line; the caption is centred too; nothing is pinned to the start', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    const { balance, label, open, block } = centred();
    expect(balance.className).toContain('text-center');
    for (const c of ['flex', 'flex-col', 'items-center', 'text-center']) expect(block.className, c).toContain(c);
    expect(label.className).toContain('justify-center');
    for (const c of ['justify-center', 'text-center']) expect(open.className, c).toContain(c);
    expect($('[data-testid="hero-total"]')!.querySelector('span')!.className).toContain('text-center');
    expect($('[data-testid="balance-caption"]')!.className).toContain('text-center');
    // The negative start margin that left-aligned the button is gone, and so is any start-only padding.
    expect(open.className).not.toMatch(/-ms-|-ml-|-mr-|-me-/);
    expect(open.className).not.toContain('text-start');
    expect(balance.outerHTML).not.toMatch(/class="[^"]*\b-m[sel]-/);
    // Still the same button: the pop-up opener, with its name, description, chevron and live region.
    expect(open.tagName).toBe('BUTTON');
    expect(open.getAttribute('aria-haspopup')).toBe('dialog');
    expect(open.getAttribute('aria-label')).toBe('Balance: 12 credits. Show details');
    expect(open.className).toContain('min-h-11');
    expect(open.querySelector('svg.lucide-chevron-right')).toBeNull(); // no arrow: the number stays centred under its name (owner 2026-11-28)
    expect(label.getAttribute('aria-hidden')).toBe('true');
    expect(balance.getAttribute('role')).toBe('group');
    expect(balance.getAttribute('aria-labelledby')).toBe(label.id);
    expect($('[data-testid="hero-total-live"]')!.getAttribute('aria-live')).toBe('polite');
    expect($('[data-testid="hero-total"]')!.className).toContain('text-[32px]');
    expect(await dialogText()).toContain('Your balance');
  });

  it('the pulse is unchanged: the number pulses when the balance changes', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    sessionStorage.setItem('hero.seenTotal', JSON.stringify(99));
    await render();
    expect($('[data-testid="hero-total"]')!.className).toContain('hero-pulse');
  });

  it('low and empty: the gold chip keeps its style and sits centred; Invite stays above Recharge, full width', async () => {
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    const { balance, open, block } = centred();
    const total = $('[data-testid="hero-total"]')!;
    expect(balance.getAttribute('data-tone')).toBe('empty');
    for (const c of ['bg-reward', 'text-on-reward', 'rounded-lg', '!text-[28px]']) expect(total.className, c).toContain(c);
    expect(total.querySelector('svg')).not.toBeNull(); // the warning icon
    for (const c of ['items-center', 'text-center']) expect(block.className, c).toContain(c);
    expect(open.className).toContain('justify-center');
    expect(open.className).not.toMatch(/-ms-/);
    const actions = $('[data-testid="balance-actions"]')!;
    expect(actions.getAttribute('data-order')).toBe('invite-first');
    expect(actions.firstElementChild).toBe($('[data-testid="balance-invite"]'));
    expect($('[data-testid="balance-invite"]')!.className).toContain('w-full');
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 4 } }, {});
    await render();
    expect($('[data-testid="hero-balance"]')!.getAttribute('data-tone')).toBe('low');
    expect($('[data-testid="hero-total"]')!.className).toContain('bg-reward');
  });

  it('unlimited and invites off are centred the same way', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: null, used: 0 } });
    await render();
    const { balance, open, block } = centred();
    expect(balance.className).toContain('text-center');
    expect(block.className).toContain('items-center');
    expect(open.className).toContain('justify-center');
    expect($('[data-testid="hero-total"]')!.textContent).toBe('Unlimited');
    expect($('[data-testid="balance-add"]')).toBeNull();
    expect($('[data-testid="balance-invite"]')).toBeNull();
  });

  it('the Plans page is centred the same way (a loyalty card beside it, and alone)', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render('plans');
    let c = centred();
    expect(c.block.className).toContain('items-center');
    expect(c.label.className).toContain('justify-center');
    expect(c.open.className).toContain('justify-center');
    expect(c.open.className).not.toMatch(/-ms-/);
    expect($('[data-testid="balance-caption"]')!.className).toContain('text-center');
    act(() => root?.unmount());
    host!.remove();
    setup({ plan: { limit: 5, used: 1 } }, { celebrations: false }); // no loyalty card: the compact column
    await render('plans');
    c = centred();
    expect($('[data-testid="hero-side"]')!.getAttribute('data-mode')).toBe('compact');
    expect(c.block.className).toContain('items-center');
    expect(c.open.className).toContain('justify-center');
    expect($('[data-testid="balance-caption"]')!.className).toContain('text-center');
  });

  it('Home without a loyalty card (compact column) is centred too', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    setup({ plan: { limit: 5, used: 1 } }, { celebrations: false });
    await render();
    expect($('[data-testid="hero-side"]')!.getAttribute('data-mode')).toBe('compact');
    const { block, open } = centred();
    expect(block.className).toContain('items-center');
    expect(open.className).toContain('justify-center');
  });

  it('the loading skeleton has the same shape: the number placeholder is centred in the column, the other fills it, and the column keeps its three children', async () => {
    useSettings.setState({ doctor: 'Yousef' });
    await render();
    const side = $('[data-testid="hero-side"]')!;
    expect(side.children).toHaveLength(3);
    const [number, more] = [side.children[1] as HTMLElement, side.children[2] as HTMLElement];
    for (const c of ['self-center', 'h-16', 'w-36', 'max-w-full']) expect(number.className, c).toContain(c);
    expect(more.className).toContain('w-full');
    expect(more.className).not.toContain('self-center');
    expect(number.getAttribute('data-testid')).toBe('hero-skeleton');
    expect(more.getAttribute('data-testid')).toBe('hero-skeleton');
  });

  it('a phone balance is unchanged: it is not given the wide centring classes', async () => {
    mockPhone(true);
    try {
      setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
      await render();
      const row = $('[data-testid="hero-balance"]')!;
      expect(row.getAttribute('data-layout')).toBeNull();
      expect(row.className).toBe('flex min-h-[46px] min-w-0 items-center justify-center');
      expect($('[data-testid="balance-details"]')!.className).toContain("after:content-['']");
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });
});

describe('CasesHero on the Plans page, phone', () => {
  beforeEach(() => mockPhone(true));
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });
  it('no smart line, no status cluster, the same balance row', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render('plans');
    expect($('[data-testid="smart-line"]')).toBeNull();
    expect($('[data-testid="phone-status"]')).toBeNull();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
    expect(host!.querySelectorAll('[data-testid="hero-balance"]')).toHaveLength(1);
  });
});

/* ------------------------------ the phone's 2 x 2 grid ------------------------------ */

describe('CasesHero on a phone: the 2 x 2 grid', () => {
  beforeEach(() => mockPhone(true));
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });
  const cells = () => [...$('[data-testid="hero-actions"]')!.children] as HTMLElement[];
  /** Classes that would make something a box: a fill, a ring, a border, a shadow or rounded corners. */
  const BOX = /(^|\s)(bg-(?!transparent)\S+|ring(-\S+)?|border(-\S+)?|shadow(-\S+)?|rounded(-\S+)?)(?=\s|$)/;

  it('four cells in one grid of two equal columns, in the order New case, Invite, balance, Recharge', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const grid = $('[data-testid="hero-actions"]')!;
    for (const c of ['grid', 'grid-cols-2', 'gap-2', 'items-stretch']) expect(grid.className, c).toContain(c);
    // Equal columns: no fixed or content-sized column, and no cell is narrower than its column.
    expect(grid.className).not.toMatch(/grid-cols-\[/);
    const [newCase, invite, balance, add] = cells();
    expect(cells()).toHaveLength(4);
    expect(newCase!.textContent).toBe('New case');
    expect(invite!.hasAttribute('data-invite-chip')).toBe(true);
    expect(balance).toBe($('[data-testid="hero-balance"]'));
    expect(add).toBe($('[data-testid="balance-add"]'));
    for (const c of [newCase!, invite!, add!]) {
      expect(c.className).toContain('w-full');
      expect(c.className).toContain('rounded-xl');
      expect(c.className).toContain('min-h-[46px]'); // every cell is 46px (never under 44), and grows only when a word wraps
      expect(c.className).not.toMatch(/(^|\s)col-span-2/);
    }
    expect(balance!.className).toContain('min-h-[46px]');
    // Only New case is solid white; Invite is the gold one; Recharge is the outline one.
    expect(newCase!.className).toContain('bg-white');
    expect(invite!.className).toContain('bg-grad-reward');
    expect(invite!.className).not.toContain('rounded-full');
    expect(invite!.className).toContain('justify-center');
    expect(invite!.className).toContain('text-center');
    expect(invite!.querySelector('.invite-chip-shine')).not.toBeNull(); // its shine is kept
    expect(invite!.querySelector('.lucide-chevron-right')).toBeNull();
    expect(add!.className).not.toMatch(/(^|\s)bg-white(\s|$)/);
    // Level with the name above and the loyalty row below: the grid is a plain block child of the box with no extra inline margin or padding.
    expect(grid.className).not.toMatch(/(^|\s)(m[xse]-|p[xse]-|-m)/);
  });

  it('logical CSS only: nothing in the grid is placed with left or right, so Arabic mirrors it', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const html = $('[data-testid="hero-actions"]')!.outerHTML;
    expect(html).not.toMatch(/class="[^"]*\s(ml|mr|pl|pr|left|right|text-left|text-right)-/);
    expect($('[data-testid="balance-details"] svg.lucide-chevron-right')).toBeNull(); // no arrow: the number stays centred under its name
  });

  it('the balance is plain text: no box, no background, no ring; label over number, both centred; still the button for the pop-up with a 44px touch area', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const group = $('[data-testid="hero-balance"]')!;
    const btn = $('[data-testid="balance-details"]')!;
    const total = $('[data-testid="hero-total"]')!;
    const label = $('[data-testid="hero-label"]')!;
    for (const el of [group, group.firstElementChild!, btn, total, label]) expect(el.className.match(BOX)?.[0], el.className).toBeUndefined();
    expect(btn.className).not.toContain('hover:bg');
    for (const c of ['justify-center', 'items-center']) expect(group.className, c).toContain(c);
    expect(group.firstElementChild!.className).toContain('items-center');
    expect(group.firstElementChild!.className).toContain('text-center');
    expect(label.className).toContain('justify-center');
    expect(label.querySelector('svg')).not.toBeNull(); // the ticket icon
    expect(btn.className).toContain('justify-center');
    expect(btn.querySelector('svg.lucide-chevron-right')).toBeNull(); // no arrow: the number stays centred under its name (owner 2026-11-28)
    expect(btn.className).toContain("after:content-['']");
    expect(btn.className).toContain('after:-inset-y-[9px]'); // 17px of number + 2 x 9px = at least 44px
    expect(total.className).toContain('text-[20px]');
    expect(total.className).toContain('font-bold');
    // Screen-reader structure is unchanged.
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-labelledby')).toBe(label.id);
    expect(label.getAttribute('aria-hidden')).toBe('true');
    expect(btn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(btn.getAttribute('aria-label')).toBe('Balance: 12 credits. Show details');
    expect(btn.getAttribute('aria-describedby')).toBe(`${$('[data-testid="hero-detail"]')!.id} ${$('[data-testid="hero-next-uses"]')!.id}`);
    expect($('[data-testid="hero-next-uses"]')!.className).toContain('sr-only');
    expect($('[data-testid="hero-total-live"]')!.getAttribute('aria-live')).toBe('polite');
    expect(group.contains($('[data-testid="hero-total-live"]'))).toBe(true);
  });

  it('the number button opens the "Your case balance" pop-up', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(await dialogText()).toContain('Your balance');
  });

  it('Recharge is the outline button: transparent, white text, a 1.5px white ring at about 75%, rounded, the whole cell wide; it opens the chooser', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const add = $('[data-testid="balance-add"]')!;
    for (const c of ['bg-transparent', 'text-white', 'ring-[1.5px]', 'ring-inset', 'ring-white/75', 'rounded-xl', 'w-full', 'min-h-[46px]']) expect(add.className, c).toContain(c);
    expect(add.className).not.toContain('text-rail');
    expect(add.className).not.toMatch(/(^|\s)bg-white(\s|$)/);
    expect(add.className).not.toContain('shadow');
    expect(add.textContent).toBe('Recharge');
    await act(async () => add.click());
    expect(useAddCases.getState().open).toBe(true);
  });

  it('invites off: New case spans both columns of row 1 and the second row is unchanged', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect($('[data-invite-chip]')).toBeNull();
    const [newCase, balance, add] = cells();
    expect(cells()).toHaveLength(3);
    expect(newCase!.className).toContain('col-span-2');
    expect(balance).toBe($('[data-testid="hero-balance"]'));
    expect(balance!.className).not.toContain('col-span-2');
    expect(add).toBe($('[data-testid="balance-add"]'));
  });

  it('an unlimited plan: there is no Recharge, so the balance spans both columns of row 2 and stays centred', async () => {
    setup({ plan: { limit: null, used: 0 } });
    await render();
    expect($('[data-testid="balance-add"]')).toBeNull();
    const balance = $('[data-testid="hero-balance"]')!;
    expect(balance.className).toContain('col-span-2');
    expect(balance.className).toContain('justify-center');
    expect(balance.firstElementChild!.className).toContain('text-center');
    expect($('[data-testid="hero-total"]')!.textContent).toBe('Unlimited');
    expect(cells()).toHaveLength(3);
    expect(cells()[0]!.className).not.toContain('col-span-2'); // the invite is still there beside New case
  });

  it('invites off AND an unlimited plan: New case and the balance both span the row', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: null, used: 0 } });
    await render();
    expect(cells()).toHaveLength(2);
    expect(cells()[0]!.className).toContain('col-span-2');
    expect(cells()[1]!.className).toContain('col-span-2');
  });

  it('low balance: the number keeps its gold chip (dark text, no new wrapper), the cells keep their order, and the chip is still the invite', async () => {
    setup({ plan: { limit: 5, used: 4 } });
    await render();
    const total = $('[data-testid="hero-total"]')!;
    expect($('[data-testid="hero-balance"]')!.getAttribute('data-tone')).not.toBe('normal');
    for (const c of ['bg-reward', 'text-on-reward', 'rounded-lg', '!text-[20px]']) expect(total.className, c).toContain(c);
    expect(cells().map((c) => c.getAttribute('data-testid') ?? (c.hasAttribute('data-invite-chip') ? 'invite' : 'new'))).toEqual(['new', 'invite', 'hero-balance', 'balance-add']);
    expect($('[data-invite-chip]')!.className).toContain('invite-chip');
  });

  it('no cases left: the number shows its warning icon in the gold chip, can wrap and stays centred (never cut), with the cells in the same order', async () => {
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    const total = $('[data-testid="hero-total"]')!;
    expect(total.textContent).toBe('None left');
    expect($('[data-testid="hero-balance"]')!.getAttribute('data-tone')).toBe('empty');
    expect(total.querySelector('svg.lucide-triangle-alert')).not.toBeNull();
    expect(total.className).toContain('bg-reward');
    const words = total.querySelector(':scope > span')!;
    expect(words.className).toContain('break-words');
    expect(words.className).toContain('text-center');
    expect(total.className).toContain('max-w-full');
    for (const cut of ['truncate', 'text-ellipsis', 'overflow-hidden', 'whitespace-nowrap']) expect(total.className + words.className, cut).not.toContain(cut);
    expect(cells()).toHaveLength(4);
    expect(cells()[2]).toBe($('[data-testid="hero-balance"]'));
    expect(cells()[3]).toBe($('[data-testid="balance-add"]'));
  });

  it('the Plans page is one row of the same grid: the centred balance, then the Recharge outline button', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render('plans');
    const grid = $('[data-testid="hero-actions"]')!;
    expect(grid.className).toContain('grid-cols-2');
    expect(cells().map((c) => c.getAttribute('data-testid'))).toEqual(['hero-balance', 'balance-add']);
    expect($('[data-testid="balance-add"]')!.className).toContain('bg-transparent');
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
    expect(button(/new case/i)).toBeUndefined();
    expect($('[data-testid="hero-body"]')!.className).not.toContain('mt-2.5');
  });

  it('the Plans page on an unlimited plan: the balance alone across both columns', async () => {
    setup({ plan: { limit: null, used: 0 } });
    await render('plans');
    expect(cells()).toHaveLength(1);
    expect(cells()[0]!.className).toContain('col-span-2');
  });

  it('while it loads: New case is real and the two cells under it are skeletons of the same 46px height; the loading status is announced once', async () => {
    await render();
    const grid = $('[data-testid="hero-actions"]')!;
    const skeletons = [...grid.querySelectorAll<HTMLElement>('[data-testid="hero-skeleton"]')];
    expect(skeletons).toHaveLength(2);
    for (const s of skeletons) {
      expect(s.className).toContain('min-h-[46px]');
      expect(s.className).toContain('rounded-xl');
    }
    expect(host!.querySelectorAll('[role="status"][aria-label="Loading your balance"]')).toHaveLength(1);
    expect(skeletons[1]!.getAttribute('aria-hidden')).toBe('true');
    expect(grid.className).toContain('grid-cols-2');
    expect(button(/new case/i)!.parentElement).toBe(grid);
  });

  it('on an error: New case stays, and the message with Try again spans both columns under it', async () => {
    useBilling.setState({ subState: { status: 'error', error: 'network' } });
    await render();
    const grid = $('[data-testid="hero-actions"]')!;
    expect(grid.className).toContain('grid-cols-2');
    const alert = $('[role="alert"]')!;
    expect(grid.contains(alert)).toBe(true);
    expect(alert.parentElement!.className).toContain('col-span-2');
    expect(button('Try again')).toBeDefined();
    expect(button(/new case/i)!.parentElement).toBe(grid);
  });

  it('320px wide: the shortest invite wording and every cell can wrap rather than cut a word', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const chip = $('[data-invite-chip]')!;
    expect(chip.textContent).toBe('Invite +2');
    expect(chip.getAttribute('aria-label')).toBe('Invite a colleague, get 2 free credits');
    expect(chip.className).toContain('min-w-0');
    expect(chip.querySelector('span.min-w-0')).not.toBeNull();
    for (const cut of ['truncate', 'text-ellipsis', 'overflow-hidden', 'whitespace-nowrap']) {
      expect(chip.className, cut).not.toContain(cut);
      expect($('[data-testid="balance-add"]')!.className, cut).not.toContain(cut);
    }
    // Recharge drops its plus under 360px, to leave room for the words.
    expect($('[data-testid="balance-add"]')!.querySelector('svg')!.getAttribute('class')).toContain('max-[359px]:hidden');
  });

  it('Arabic: the same four cells in the same DOM order (the grid mirrors by itself), the Arabic words, the chevron flips', async () => {
    await i18n.changeLanguage('ar');
    useSettings.setState({ doctor: 'يوسف' });
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(cells()).toHaveLength(4);
    expect(cells()[0]!.textContent).toBe(i18n.t('nav.newCase'));
    expect(cells()[1]!.textContent).toBe('ادع +2');
    expect(cells()[2]!.textContent).toContain('الرصيد');
    expect(cells()[2]!.textContent).toContain('12 رصيد');
    expect(cells()[3]!.textContent).toBe('اشحن الرصيد');
    expect($('[data-testid="balance-details"] svg.lucide-chevron-right')).toBeNull(); // no arrow: the number stays centred under its name
    await i18n.changeLanguage('en');
  });

  it('Arabic, unlimited: the word fits the half-width cell on one centred line', async () => {
    await i18n.changeLanguage('ar');
    setup({ plan: { limit: null, used: 0 } });
    await render();
    expect($('[data-testid="hero-total"]')!.textContent).toBe(i18n.t('hero.balance.unlimited'));
    expect($('[data-testid="hero-balance"]')!.className).toContain('col-span-2');
    await i18n.changeLanguage('en');
  });

  it('the notices and the loyalty row sit under the grid, not between its rows', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0, level: SILVER });
    await render();
    const grid = $('[data-testid="hero-actions"]')!;
    expect(grid.contains($('[data-testid="hero-notices"]'))).toBe(false);
    for (const el of [$('[data-testid="hero-notices"]')!, $('[data-testid="rewards"]')!]) expect(grid.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, el.getAttribute('data-testid') ?? '').toBeTruthy();
  });
});

/* ------------------------------ the smart line is hidden ------------------------------ */

describe('the smart line is switched off (hidden at the owner\'s request, 2026-10-03)', () => {
  const finished: HeroWork = { count: 4, resume: null };
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('the one switch is off', () => {
    expect(SHOW_SMART_LINE).toBe(false);
  });

  for (const [name, phone] of [['a wide screen', false], ['a phone', true]] as const) {
    it(`Home on ${name} renders no smart line and keeps no place for one, and nothing is stamped on the device (it would have shown the invite)`, async () => {
      mockPhone(phone);
      setup({ plan: { limit: 5, used: 1 } });
      await render('home', { work: finished }); // on any other day this would be the invite nudge, which stamps today
      await act(async () => new Promise((r) => setTimeout(r, 100)));
      expect($('[data-testid="smart-line"]')).toBeNull();
      expect($('[data-testid="smart-line-space"]')).toBeNull();
      expect($('[data-testid="smart-action"]')).toBeNull();
      expect(text()).not.toMatch(/Continue|Ready when you are|more cases to|Invite a colleague/);
      expect(await kvGet(INVITE_NUDGE_KEY, null)).toBeNull();
    });
  }

  it('the rows start right under the top: the body follows the top block with no smart line between them', async () => {
    mockPhone(true);
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: finished });
    expect($('[data-testid="hero-top"]')!.nextElementSibling).toBe($('[data-testid="hero-body"]'));
  });

  it('the line itself still works when it is switched on for a page (the tests of its sentences rely on it)', async () => {
    forceSmartLine = true;
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: finished });
    expect($('[data-testid="smart-line"]')).not.toBeNull();
  });
});

/* ------------------------------ the smart line ------------------------------ */

describe('the smart line on Home (switched on for these tests: it is hidden in the app, see SHOW_SMART_LINE)', () => {
  beforeEach(() => {
    forceSmartLine = true;
  });
  const finished: HeroWork = { count: 4, resume: null };
  const line = () => $('[data-testid="smart-line"]');
  const lineText = () => line()?.textContent ?? '';
  /** The invite nudge was shown 3 days ago: quiet for now, so the other rules can be seen. */
  const quietInvite = () => kvSet(INVITE_NUDGE_KEY, dayKey(Date.now() - 3 * DAY));
  const remountWith = async (work: HeroWork | null | undefined = finished) => {
    act(() => root?.unmount());
    host!.remove();
    await render('home', work === undefined ? {} : { work });
  };
  afterEach(() => {
    vi.useRealTimers();
    window.matchMedia = realMatchMedia;
    useInviteDialog.getState().set(false);
  });

  it('is one line with one icon and no button when it is only information; it is plain text, not an announcement', async () => {
    await quietInvite();
    setup({ plan: { limit: 5, used: 1 }, level: SILVER });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('level');
    expect(lineText()).toBe('17 more cases to Silver: +2 free credits.');
    expect(line()!.querySelectorAll('svg')).toHaveLength(1);
    expect(line()!.querySelectorAll('button')).toHaveLength(0);
    expect(line()!.getAttribute('role')).toBeNull();
    expect(line()!.querySelector('p')!.className).toContain('break-words');
    expect(line()!.querySelector('p')!.className).not.toContain('truncate');
    expect(line()!.querySelector('p')!.className).not.toContain('line-clamp');
  });

  it('is there on a phone and on a wide screen alike', async () => {
    await quietInvite();
    setup({ plan: { limit: 5, used: 1 }, level: SILVER });
    mockPhone(true);
    await render('home', { work: finished });
    expect(line()).not.toBeNull();
    expect(line()!.className).toContain('text-[13px]');
    mockPhone(false);
    await remountWith();
    expect(line()).not.toBeNull();
    expect(line()!.className).toContain('text-[13.5px]');
  });

  it('1. a first case on this device: "Start" opens the New case dialog', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: { count: 0, resume: null } });
    expect(line()!.dataset.smart).toBe('first-case');
    expect(lineText()).toBe('Your first case takes two minutes.Start');
    const start = $('[data-testid="smart-action"]') as HTMLButtonElement;
    expect(start.textContent).toBe('Start');
    expect(start.dataset.pill).toBe('glass');
    await act(async () => start.click());
    expect(showNew).toHaveBeenCalledTimes(1);
  });

  it('2. an unfinished case: "Continue" goes to that case, and the name is marked as patient data', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: { count: 3, resume: { id: 'case-77', patient: 'Moaz Abd El Fattah' } } });
    expect(line()!.dataset.smart).toBe('continue');
    expect(lineText()).toBe('Continue Moaz Abd El Fattah’s case.Continue');
    const name = line()!.querySelector('[data-patient-field]')!;
    expect(name.textContent).toBe('Moaz Abd El Fattah');
    expect(line()!.querySelectorAll('[data-patient-field]')).toHaveLength(1);
    await act(async () => ($('[data-testid="smart-action"]') as HTMLButtonElement).click());
    expect(where).toBe('/cases/case-77');
  });

  it('a name with markup in it is only text, an empty one says "your last case", and neither is run through the translator', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: { count: 3, resume: { id: 'c1', patient: '<b>Moaz</b> {{name}} $&' } } });
    expect(line()!.querySelector('b')).toBeNull();
    expect(line()!.querySelector('[data-patient-field]')!.textContent).toBe('<b>Moaz</b> {{name}} $&');
    await remountWith({ count: 3, resume: { id: 'c1', patient: '   ' } });
    expect(lineText()).toBe('Continue your last case.Continue');
    expect(line()!.querySelector('[data-patient-field]')).toBeNull();
  });

  it('a name too long for two lines on a small phone is left out of the sentence, and the button still goes to the case', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: { count: 3, resume: { id: 'case-9', patient: 'Mohamed Abdelrahman El-Sayed Ibrahim Hassan' } } });
    expect(lineText()).toBe('Continue your last case.Continue');
    expect(line()!.querySelector('[data-patient-field]')).toBeNull();
    await act(async () => ($('[data-testid="smart-action"]') as HTMLButtonElement).click());
    expect(where).toBe('/cases/case-9');
  });

  it('the name never leaves the device, and Home asks the server for nothing about plans while the line is on screen', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in this test'));
    try {
      setup({ plan: { limit: 5, used: 1 } });
      await render('home', { work: { count: 3, resume: { id: 'c1', patient: 'Moaz' } } });
      await act(async () => new Promise((r) => setTimeout(r, 60)));
      for (const [url, init] of send.mock.calls) expect(`${String(url)} ${String((init as RequestInit | undefined)?.body ?? '')}`).not.toContain('Moaz');
      expect(send.mock.calls.filter(([url]) => /billing|subscription|payment|notifications|wallet/.test(String(url)))).toHaveLength(0);
    } finally {
      send.mockRestore();
    }
  });

  it('3. invite: the Invite button opens the same pop-up as the chip (one dialog), and the line says what the dentist gets', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('invite');
    expect(lineText()).toBe('Invite a colleague and get 2 free credits.Invite');
    await act(async () => ($('[data-testid="smart-action"]') as HTMLButtonElement).click());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    // The Invite button of the balance card opens the very same pop-up: still one (only one host draws it).
    expect(host!.querySelectorAll('[data-testid="balance-invite"]')).toHaveLength(1);
    await act(async () => $('[data-testid="balance-invite"]')!.click());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  it('"you both" when the colleague gets the same number', async () => {
    useReferral.setState({ data: { ...READY, inviterCredits: 2, inviteeCredits: 2 } });
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: finished });
    expect(lineText()).toBe('Invite a colleague: you both get 2 free credits.Invite');
  });

  it('the invite is shown once, then stays quiet for a week, then comes back (the day is kept on the device)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const day = (d: number) => new Date(2026, 9, d, 12).getTime();
    setup({ plan: { limit: 5, used: 1 }, level: SILVER });
    vi.setSystemTime(day(6));
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('invite');
    expect(await kvGet(INVITE_NUDGE_KEY, null)).toBe('2026-10-06'); // stamped the day it was first shown
    // The evening of that day, a second look: still there, and not stamped again.
    vi.setSystemTime(new Date(2026, 9, 6, 22).getTime());
    await remountWith();
    expect(line()!.dataset.smart).toBe('invite');
    expect(await kvGet(INVITE_NUDGE_KEY, null)).toBe('2026-10-06');
    // D+1 and D+7: quiet, the level line instead, and the stamp is left alone.
    for (const d of [7, 13]) {
      vi.setSystemTime(day(d));
      await remountWith();
      expect(line()!.dataset.smart, `day ${d}`).toBe('level');
      expect(await kvGet(INVITE_NUDGE_KEY, null)).toBe('2026-10-06');
    }
    // D+8: it may come back, and is stamped again.
    vi.setSystemTime(day(14));
    await remountWith();
    expect(line()!.dataset.smart).toBe('invite');
    expect(await kvGet(INVITE_NUDGE_KEY, null)).toBe('2026-10-14');
  });

  it('invites switched off by the owner, or no invite data for this dentist: no invite line, and nothing is stamped', async () => {
    setup({ plan: { limit: 5, used: 1 } }, { referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, enabled: false } });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('ready');
    expect(await kvGet(INVITE_NUDGE_KEY, null)).toBeNull(); // never stamped: it was never shown
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    setup({ plan: { limit: 5, used: 1 } });
    await remountWith();
    expect(line()!.dataset.smart).toBe('ready');
  });

  it('4. three or fewer cases to the next level; further away the level line is only the default', async () => {
    await quietInvite();
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 23 } });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('almost');
    expect(lineText()).toBe('2 more cases to Silver: +2 free credits.');
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 22 } });
    await remountWith();
    expect(lineText()).toBe('3 more cases to Silver: +2 free credits.');
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 21 } });
    await remountWith();
    expect(line()!.dataset.smart).toBe('level');
  });

  it('5. a streak of two weeks without an export this week, on a Thursday: "Export one case by Friday to keep it"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 8, 12)); // Thursday; weeks start on Saturday
    await kvSet(INVITE_NUDGE_KEY, '2026-10-04'); // the invite was last shown on Sunday 4 Oct: quiet until 12 Oct
    await kvSet(WEEKS_KEY, [weekKey(Date.now() - 14 * DAY), weekKey(Date.now() - 7 * DAY)]);
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('streak-keep');
    expect(lineText()).toBe('2 weeks in a row. Export one case by Friday to keep it.');
    // The same streak on a Monday is only the plain line.
    vi.setSystemTime(new Date(2026, 9, 5, 12));
    await remountWith();
    expect(line()!.dataset.smart).toBe('streak');
    expect(lineText()).toBe('2 weeks in a row');
  });

  it('6. a new medal: announced as a status; the first visit ever shows nothing', async () => {
    await kvSet(MEDAL_SEEN_KEY, 10);
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26, id: 'silver' } });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('medal');
    expect(lineText()).toBe('New medal: 25 cases documented.');
    expect(line()!.getAttribute('role')).toBe('status');
    expect(line()!.querySelectorAll('button')).toHaveLength(0);
    await kvDelete(MEDAL_SEEN_KEY);
    await remountWith();
    expect(line()!.dataset.smart).not.toBe('medal');
  });

  it('the medal line stays when the rewards box lets the medal go four seconds later (and the next visit does not have it)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await kvSet(MEDAL_SEEN_KEY, 10);
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26, id: 'silver' } });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <MemoryRouter>
          <CasesHero variant="home" work={finished} smartLine />
        </MemoryRouter>,
      ),
    );
    const settle = async (ms: number) => {
      for (let i = 0; i < Math.ceil(ms / 50); i++) await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
    };
    await settle(300);
    expect(lineText()).toBe('New medal: 25 cases documented.');
    expect($('[data-medal][data-new]')).not.toBeNull(); // the rewards box shines it
    // Four seconds on, the rewards box counts it as seen and stops shining it...
    await settle(5000);
    expect(await kvGet(MEDAL_SEEN_KEY, null)).toBe(25);
    expect($('[data-medal][data-new]')).toBeNull();
    // ... but the line is not swapped under the reader's eyes, now or later.
    expect(lineText()).toBe('New medal: 25 cases documented.');
    await settle(30_000);
    expect(line()!.dataset.smart).toBe('medal');
    // A fresh visit: the medal is old news.
    vi.useRealTimers();
    await remountWith();
    expect(line()!.dataset.smart).not.toBe('medal');
  });

  it('7. the default: the level; with levels off the streak; with celebrations off too, "Ready when you are."', async () => {
    await quietInvite();
    await kvSet(WEEKS_KEY, [weekKey(Date.now() - 7 * DAY), weekKey(Date.now())]);
    setup({ plan: { limit: 5, used: 1 }, level: SILVER });
    await render('home', { work: finished });
    expect(line()!.dataset.smart).toBe('level');
    setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } });
    await remountWith();
    expect(line()!.dataset.smart).toBe('streak');
    expect(lineText()).toBe('2 weeks in a row');
    setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false }, celebrations: false });
    await remountWith();
    expect(line()!.dataset.smart).toBe('ready');
    expect(lineText()).toBe('Ready when you are.');
  });

  it('never a renew, recharge or money line, even when the plan is used up and the wallet is empty', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 2 }, balance: 0 });
    await render('home', { work: finished });
    expect(lineText()).not.toMatch(/renew|recharge|plan|price|save/i);
    expect(line()!.querySelectorAll('[data-pill]')).toHaveLength(1); // only the invite button
  });

  it('while the page\'s cases are still loading there is no sentence yet, but its height is kept so nothing jumps', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: null });
    expect(line()).toBeNull();
    expect($('[data-testid="smart-line-space"]')).not.toBeNull();
    expect($('[data-testid="smart-line-space"]')!.className).toContain('min-h-7');
    expect($('[data-testid="smart-line-space"]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('a line, with a button or without, is never shorter than the place that was kept for it (28px, the height of the small button), so it does not move the box', async () => {
    await quietInvite();
    setup({ plan: { limit: 5, used: 1 }, level: SILVER });
    await render('home', { work: finished }); // a sentence only
    expect(line()!.className).toContain('min-h-7');
    expect(line()!.querySelector('[data-pill]')).toBeNull();
    await remountWith({ count: 3, resume: { id: 'c1', patient: 'Moaz' } }); // a sentence and a button
    expect(line()!.className).toContain('min-h-7');
    expect(line()!.querySelector('[data-pill]')).not.toBeNull();
  });


  describe('while the invite numbers are still on their way (they come from the network)', () => {
    const space = () => $('[data-testid="smart-line-space"]');
    const loading = () => useReferral.setState({ data: null, state: 'loading' });
    const arrive = () => act(async () => useReferral.setState({ data: READY, state: 'ready' }));

    it('on a day the invite is due the line waits, and then shows the invite: no other sentence in between, so nothing swaps', async () => {
      loading();
      setup({ plan: { limit: 5, used: 1 }, level: SILVER });
      await render('home', { work: finished });
      expect(line()).toBeNull();
      expect(space()).not.toBeNull(); // its place is kept
      await act(async () => new Promise((r) => setTimeout(r, 120)));
      expect(line()).toBeNull(); // still waiting
      await arrive();
      expect(line()!.dataset.smart).toBe('invite');
      expect(space()).toBeNull();
    });

    it('the first request is the one the line waits for: the store starts it, and the line shows when it answers', async () => {
      let answer: (r: ReferralDto) => void = () => undefined;
      const pending = new Promise<ReferralDto>((r) => (answer = r));
      const get = vi.spyOn(referralApi, 'get').mockReturnValue(pending);
      const realLoad = useReferral.getInitialState().load;
      try {
        useReferral.setState({ data: null, state: 'idle', load: realLoad });
        setup({ plan: { limit: 5, used: 1 }, level: SILVER });
        await render('home', { work: finished });
        expect(get).toHaveBeenCalledTimes(1);
        expect(line()).toBeNull();
        await act(async () => answer(READY));
        await act(async () => new Promise((r) => setTimeout(r, 20)));
        expect(line()!.dataset.smart).toBe('invite');
      } finally {
        get.mockRestore();
      }
    });

    it('the lines that come before the invite do not wait for it', async () => {
      loading();
      setup({ plan: { limit: 5, used: 1 } });
      await render('home', { work: { count: 0, resume: null } });
      expect(line()!.dataset.smart).toBe('first-case');
      await remountWith({ count: 3, resume: { id: 'c1', patient: 'Moaz' } });
      expect(line()!.dataset.smart).toBe('continue');
    });

    it('a quiet day does not wait: the invite could not be shown anyway', async () => {
      await quietInvite();
      loading();
      setup({ plan: { limit: 5, used: 1 }, level: SILVER });
      await render('home', { work: finished });
      expect(line()!.dataset.smart).toBe('level');
      await arrive();
      expect(line()!.dataset.smart).toBe('level'); // and it does not change when the numbers arrive
    });

    it('invites switched off by the owner do not wait', async () => {
      loading();
      setup({ plan: { limit: 5, used: 1 }, level: SILVER }, { referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, enabled: false } });
      await render('home', { work: finished });
      expect(line()!.dataset.smart).toBe('level');
    });

    it('offline, or a failed request, is an answer too: the line carries on without the invite, and does not swap if the numbers come later', async () => {
      useReferral.setState({ data: null, state: 'offline' });
      setup({ plan: { limit: 5, used: 1 }, level: SILVER });
      await render('home', { work: finished });
      expect(line()!.dataset.smart).toBe('level');
      await arrive(); // back online: the numbers arrive while the line is being read
      expect(line()!.dataset.smart).toBe('level');
      // The next visit has them from the start.
      await remountWith();
      expect(line()!.dataset.smart).toBe('invite');
      useReferral.setState({ data: null, state: 'error' });
      await remountWith();
      expect(line()!.dataset.smart).toBe('level');
    });

    it('a request that never answers is not waited for forever: after a few seconds the line shows without the invite, and stays', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      loading();
      setup({ plan: { limit: 5, used: 1 }, level: SILVER });
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () =>
        root!.render(
          <MemoryRouter>
            <CasesHero variant="home" work={finished} smartLine />
          </MemoryRouter>,
        ),
      );
      const settle = async (ms: number) => {
        for (let i = 0; i < Math.ceil(ms / 50); i++) await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
      };
      await settle(INVITE_WAIT_MS - 500);
      expect(line()).toBeNull();
      await settle(1000);
      expect(line()!.dataset.smart).toBe('level');
      await arrive(); // very late
      expect(line()!.dataset.smart).toBe('level');
      expect(await kvGet(INVITE_NUDGE_KEY, null)).toBeNull();
    });
  });

  it('a page that does not tell what the cases are gets the lines that need no cases', async () => {
    setup({ plan: { limit: 5, used: 1 } });
    await render('home');
    expect(line()!.dataset.smart).toBe('invite');
  });

  it('no line while the hero itself is loading', async () => {
    await render('home', { work: finished }); // no licence yet
    expect(line()).toBeNull();
    expect($('[data-testid="smart-line-space"]')).toBeNull();
  });

  it('Arabic: the sentence, the button and the patient name read right to left with the name in its own direction', async () => {
    await i18n.changeLanguage('ar');
    setup({ plan: { limit: 5, used: 1 } });
    await render('home', { work: { count: 3, resume: { id: 'c1', patient: 'معاذ عبد الفتاح' } } });
    expect(lineText()).toBe('تابع حالة معاذ عبد الفتاح.تابع');
    expect(line()!.querySelector('[data-patient-field]')!.tagName).toBe('BDI');
    expect(line()!.querySelector('p')!.getAttribute('dir')).toBe('auto');
    await remountWith({ count: 0, resume: null });
    expect(lineText()).toBe('أول حالة لك تستغرق دقيقتين فقط.ابدأ');
    await i18n.changeLanguage('en');
  });
});

/* ------------------------------ a renewal that is already queued ------------------------------ */

describe('the queued plan on Home (the Plans page was never opened)', () => {
  const future = () => new Date(Date.now() + 4 * DAY).toISOString();
  const queuedNotice = (startsAt = future()) => ({
    id: 'q1',
    type: 'payment_approved',
    data: { kind: 'plan', name: { en: 'Pro Plus', ar: 'برو بلس' }, scheduled: true, startsAt, endsAt: new Date(Date.now() + 34 * DAY).toISOString() },
    readAt: null,
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
  });
  // What the queued plan changes in the box: the plan's date in the quiet line (renews instead of ends). The "Next: ..." line is not in the box any more: the pop-up has it.
  const queued = async () => (await dialogText()).includes('Next: ');
  const planDate = () => /(renews|ends) \d/.exec($('[data-testid="hero-detail"]')?.textContent ?? '')?.[1];
  const subscription = (scheduled: unknown[]) =>
    ({
      current: { planCode: 'pro', planName: { en: 'Pro', ar: 'برو' }, billing: 'monthly', endsAt: new Date(Date.now() + 5 * DAY).toISOString() },
      usage: { monthlyLimit: 5, usedThisPeriod: 1, periodEnd: new Date(Date.now() + 5 * DAY).toISOString(), bonusRemaining: 0 },
      trial: { limit: 3, used: 3 },
      scheduled,
    }) as unknown as SubscriptionResponse;

  it('a plan ending in 5 days with nothing queued: the line says it ends, there is no next-plan notice', async () => {
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    await render();
    expect(await queued()).toBe(false);
    expect(planDate()).toBe('ends');
    // The Recharge pill is the only way in; there is no separate Renew pill any more.
    expect($('[data-testid="action-plan-renew"]')).toBeNull();
    expect(host!.querySelectorAll('[data-testid="balance-add"]')).toHaveLength(1);
  });

  it('a "payment approved, starts later" notice that sync already delivered is enough: the next plan is shown, and the line says renews', async () => {
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    useBilling.setState({ subscription: null, notifications: [queuedNotice()] as never });
    await render();
    expect(planDate()).toBe('renews');
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toMatch(/Next: Pro Plus starts \d+ \w+ \d{4}/);
  });

  it('it is remembered on the device, so the next visit (nothing delivered, nothing loaded, even offline) still knows', async () => {
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    useBilling.setState({ subscription: null, notifications: [queuedNotice()] as never });
    await render();
    expect(await kvGet<{ name: unknown; startsAt: string } | null>(QUEUED_PLAN_KEY, null)).toMatchObject({ name: { en: 'Pro Plus' } });
    act(() => root?.unmount());
    host!.remove();
    useBilling.setState({ subscription: null, notifications: [] });
    useSession.setState({ online: false });
    await render();
    expect(planDate()).toBe('renews');
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Pro Plus starts');
  });

  it('only the device stamp (an earlier session): same', async () => {
    await kvSet(QUEUED_PLAN_KEY, { name: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: future() });
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    await render();
    expect(planDate()).toBe('renews');
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Pro Plus starts');
  });

  it('an old notice does not overwrite a newer stamp that the subscription gave: the later date stays on the box and on the device', async () => {
    // The renewal was queued for day 4 (that notice is still among the kept ones); the plan was extended since, and the
    // subscription put the renewal on day 30. The device wrote that down a minute ago.
    const later = new Date(Date.now() + 30 * DAY).toISOString();
    const stamp = { name: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: later, savedAt: new Date(Date.now() - 60_000).toISOString() };
    await kvSet(QUEUED_PLAN_KEY, stamp);
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    const notice = queuedNotice();
    useBilling.setState({ subscription: null, notifications: [notice] as never });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(text()).not.toContain('Next: ');
    const dlg = await dialogText();
    expect(dlg).toContain(`Next: Pro Plus starts ${formatDate(later, 'en')}`);
    expect(dlg).not.toContain(formatDate(notice.data.startsAt, 'en'));
    expect(await kvGet(QUEUED_PLAN_KEY, null)).toEqual(stamp); // not overwritten with the old date
  });

  it('a notice that arrives after the stamp was written is believed (an earlier start replaces it)', async () => {
    const later = new Date(Date.now() + 30 * DAY).toISOString();
    await kvSet(QUEUED_PLAN_KEY, { name: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: later, savedAt: new Date(Date.now() - 2 * 3600_000).toISOString() });
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    const notice = queuedNotice(); // created an hour ago: after the stamp
    useBilling.setState({ subscription: null, notifications: [notice] as never });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain(`Next: Pro Plus starts ${formatDate(notice.data.startsAt, 'en')}`);
    expect(await kvGet<{ startsAt: string; savedAt?: string } | null>(QUEUED_PLAN_KEY, null)).toMatchObject({ startsAt: notice.data.startsAt, savedAt: expect.any(String) });
  });

  it('a stamp whose start date has passed does not count: nothing is queued any more', async () => {
    await kvSet(QUEUED_PLAN_KEY, { name: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: new Date(Date.now() - DAY).toISOString() });
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    await render();
    expect(planDate()).toBe('ends');
    expect(await queued()).toBe(false);
  });

  it('an old notice of a plan that has started does not count either', async () => {
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    useBilling.setState({ subscription: null, notifications: [queuedNotice(new Date(Date.now() - DAY).toISOString())] as never });
    await render();
    expect(planDate()).toBe('ends');
    expect(await queued()).toBe(false);
  });

  it('the loaded subscription wins: it says nothing is queued, so the line says ends again and the old stamp is cleared; when it says one is queued, that is stamped', async () => {
    await kvSet(QUEUED_PLAN_KEY, { name: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: future() });
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    useBilling.setState({ subscription: subscription([]), notifications: [queuedNotice()] as never });
    await render();
    expect(planDate()).toBe('ends');
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(await kvGet(QUEUED_PLAN_KEY, null)).toBeNull();
    act(() => root?.unmount());
    host!.remove();
    useBilling.setState({ subscription: subscription([{ planName: { en: 'Max', ar: 'ماكس' }, startsAt: future() }]), notifications: [] });
    await render();
    expect(planDate()).toBe('renews');
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Max starts');
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(await kvGet(QUEUED_PLAN_KEY, null)).toMatchObject({ name: { en: 'Max', ar: 'ماكس' } });
  });

  it('used up with a plan queued: the notice and the same single balance row, with the Recharge pill', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 5 }, balance: 6000 });
    useBilling.setState({ subscription: null, notifications: [queuedNotice()] as never });
    await render();
    expect($('[data-testid="balance-add"]')).not.toBeNull();
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Pro Plus starts');
    expect($('[data-testid="hero-total"]')!.textContent).toBe('12 credits');
  });

  it('a queued plan alone adds no line to the box on Home or Plans (the pop-up has it): the body stays where it was', async () => {
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    useBilling.setState({ subscription: null, notifications: [queuedNotice()] as never });
    await render('plans');
    const section = host!.querySelector('section')!;
    expect(section.querySelectorAll('[role="alert"], [role="status"]')).toHaveLength(0);
    expect(section.querySelector('svg.lucide-calendar-clock')).toBeNull();
    expect(section.firstElementChild).toBe($('[data-testid="hero-wide"]'));
    expect($('[data-testid="hero-notices"]')).toBeNull(); // the queued plan adds no notice
    expect(text()).not.toContain('Next: ');
    expect(await dialogText()).toContain('Next: Pro Plus starts');
  });

  it('works in Arabic: the queued plan name is the Arabic one, and the line says it renews', async () => {
    await i18n.changeLanguage('ar');
    setup({ plan: { limit: 5, used: 1, endsInDays: 5 }, balance: 0 });
    useBilling.setState({ subscription: null, notifications: [queuedNotice()] as never });
    await render();
    expect(text()).not.toContain('برو بلس');
    expect(await dialogText()).toContain('برو بلس');
    expect($('[data-testid="hero-detail"]')!.textContent).toContain('تتجدد');
    await i18n.changeLanguage('en');
  });
});

/* ------------------------------ the "Your case balance" pop-up ------------------------------ */

describe('BalanceDetailsDialog (the pop-up behind the big number)', () => {
  const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
  const settle = (ms = 220) => act(async () => new Promise((r) => setTimeout(r, ms)));
  const openDetails = async () => {
    await act(async () => $('[data-testid="balance-details"]')!.click());
    await settle();
  };
  const cards = () => [...document.body.querySelectorAll<HTMLElement>('[data-testid="balance-card"]')];
  const card = (id: string) => cards().find((c) => c.dataset.source === id)!;
  const notices = () => [...document.body.querySelectorAll<HTMLElement>('[data-testid="balance-notice"]')].map((n) => n.dataset.kind);
  const dlgText = () => dialog()?.textContent ?? '';
  /** Starts over with other licence data (the old tree goes first, so nothing re-renders outside act). */
  const fresh = async (o: Opts, variant: 'home' | 'plans' = 'home') => {
    await act(async () => root?.unmount());
    host!.remove();
    setup(o);
    await render(variant);
  };

  it('tapping the number opens "Your case balance" with the big total, uses no network and gives focus back to the number on close', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    useSession.setState({ online: false });
    setup({ plan: { limit: 5, used: 5, endsInDays: 20 }, balance: 6000 });
    await render();
    expect(dialog()).toBeNull();
    const open = $('[data-testid="balance-details"]') as HTMLButtonElement;
    open.focus();
    await openDetails();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Your balance');
    expect(document.body.querySelector('[data-testid="balance-details-total"]')!.textContent).toBe('12 credits');
    expect(dlgText()).toContain('Available now');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    await act(async () => dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(open);
  });

  it('plan used up + credits: the plan card (0 of 5 left, its name, when it ends, an empty bar) then the credits card, which is the one the next case uses', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 20 }, balance: 6000 });
    await render();
    await openDetails();
    expect(cards().map((c) => c.dataset.source)).toEqual(['plan', 'credits']);
    const plan = card('plan');
    expect(plan.textContent).toContain('Plan');
    expect(plan.textContent).toContain('Monthly plan');
    expect(plan.textContent).toContain('0 of 5 left');
    expect(plan.textContent).toContain(`Ends ${shortOn(20)}`);
    const bar = plan.querySelector('[role="progressbar"]')!;
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax'), bar.getAttribute('data-pct')]).toEqual(['0', '5', '0']);
    expect(plan.querySelector('svg')).not.toBeNull();
    const credits = card('credits');
    expect(credits.textContent).toContain('12 credits');
    expect(credits.textContent).toContain('Never expire');
    expect(credits.textContent).toMatch(/5 per credit/);
    expect(credits.querySelector('svg')).not.toBeNull();
    // Only the credits card carries the "next" tag.
    expect(document.body.querySelectorAll('[data-testid="balance-next-tag"]')).toHaveLength(1);
    expect(credits.hasAttribute('data-next')).toBe(true);
    expect(credits.querySelector('[data-testid="balance-next-tag"]')!.textContent).toBe('Your next export uses this');
    expect(plan.hasAttribute('data-next')).toBe(false);
    expect(document.body.querySelector('[data-testid="balance-order"]')!.textContent).toBe('Credits are used in this order: plan first, then your wallet.');
    expect(notices()).toEqual([]);
  });

  it('the highlighted card is always the one nextChargeSource names', async () => {
    const fromCharge = (s: string | null) => (s === 'bonus' ? 'pack' : s === 'wallet' ? 'credits' : s);
    const cases: Opts[] = [
      { plan: { limit: 5, used: 1 }, balance: 6000 },
      { plan: { limit: 5, used: 5 }, balance: 6000 },
      { plan: { limit: 5, used: 5, bonus: 3 }, balance: 6000 },
      { plan: { limit: null, used: 9 }, balance: 6000 },
      { trial: { limit: 3, used: 1 }, balance: 6000 },
      { trial: { limit: 3, used: 3 }, balance: 6000 },
      { trial: { limit: 3, used: 3 }, balance: 0 },
    ];
    for (const [i, o] of cases.entries()) {
      if (i === 0) {
        setup(o);
        await render();
      } else await fresh(o);
      await openDetails();
      const expected = fromCharge(nextChargeSource(useSession.getState().licence!, 0, Date.now()).source);
      const marked = cards().filter((c) => c.hasAttribute('data-next')).map((c) => c.dataset.source);
      expect(marked, JSON.stringify(o)).toEqual(expected ? [expected] : []);
      expect(document.body.querySelectorAll('[data-testid="balance-next-tag"]'), JSON.stringify(o)).toHaveLength(expected ? 1 : 0);
      await act(async () => dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
      await settle();
    }
  }, 30_000);

  it('free trial dentist: "1 of 3 left" with a third-full bar, then credits', async () => {
    setup({ trial: { limit: 3, used: 2 }, balance: 6000 });
    await render();
    await openDetails();
    expect(cards().map((c) => c.dataset.source)).toEqual(['trial', 'credits']);
    const trial = card('trial');
    expect(trial.textContent).toContain('Free trial credits');
    expect(trial.textContent).toContain('1 of 3 left');
    expect(trial.querySelector('[role="progressbar"]')!.getAttribute('data-pct')).toBe('33');
    expect(trial.hasAttribute('data-next')).toBe(true);
    expect(document.body.querySelector('[data-testid="balance-order"]')!.textContent).toBe('Credits are used in this order: free credits first, then your wallet.');
  });

  it('extra cases (a pack) show between the plan and the credits, only while there are some', async () => {
    setup({ plan: { limit: 5, used: 5, bonus: 3, endsInDays: 20 }, balance: 6000 });
    await render();
    await openDetails();
    expect(cards().map((c) => c.dataset.source)).toEqual(['plan', 'pack', 'credits']);
    expect(card('pack').textContent).toContain('3 extra credits left');
    expect(card('pack').hasAttribute('data-next')).toBe(true);
    expect(document.body.querySelector('[data-testid="balance-details-total"]')!.textContent).toBe('15 credits');
    expect(document.body.querySelector('[data-testid="balance-order"]')!.textContent).toBe('Credits are used in this order: plan first, then extra credits, then your wallet.');
    await act(async () => dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    await settle();
    await fresh({ plan: { limit: 5, used: 1 }, balance: 6000 });
    await openDetails();
    expect(cards().map((c) => c.dataset.source)).toEqual(['plan', 'credits']);
  });

  it('a yearly pool reads "N of 180 left" and "until <date>"', async () => {
    setup({ plan: { limit: 180, used: 100, year: true, name: 'Yearly plan', endsInDays: 200 }, balance: 0 });
    await render();
    await openDetails();
    const plan = card('plan');
    expect(plan.textContent).toContain('Yearly plan');
    expect(plan.textContent).toContain('80 of 180 left');
    expect(plan.textContent).toContain(`For the whole year, until ${shortOn(200)}`);
    const bar = plan.querySelector('[role="progressbar"]')!;
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax'), bar.getAttribute('data-pct')]).toEqual(['80', '180', '44']);
  });

  it('an unlimited plan says so, has no bar and no Recharge button, but keeps See plans', async () => {
    setup({ plan: { limit: null, used: 30, endsInDays: 20 }, balance: 0 });
    await render();
    expect($('[data-testid="balance-add"]')).toBeNull();
    await openDetails();
    expect(document.body.querySelector('[data-testid="balance-details-total"]')!.textContent).toBe('Unlimited');
    const plan = card('plan');
    expect(plan.textContent).toContain('Unlimited credits');
    expect(plan.querySelector('[role="progressbar"]')).toBeNull();
    expect(plan.hasAttribute('data-next')).toBe(true);
    expect(document.body.querySelector('[data-testid="balance-details-add"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="balance-see-plans"]')).not.toBeNull();
  });

  it('nothing covers the next case: an amber "No cases left" total, the note, no "next" tag', async () => {
    setup({ plan: { limit: 5, used: 5, endsInDays: 20 }, balance: 0 });
    await render();
    await openDetails();
    const total = document.body.querySelector<HTMLElement>('[data-testid="balance-details-total"]')!;
    expect(total.textContent).toBe('No credits left');
    expect(total.className).toContain('bg-reward');
    expect(notices()).toEqual(['nothingNext']);
    expect(dlgText()).toContain('Nothing covers your next export');
    expect(document.body.querySelectorAll('[data-testid="balance-next-tag"]')).toHaveLength(0);
    expect(cards().map((c) => c.textContent)).toEqual([expect.stringContaining('0 of 5 left'), expect.stringContaining('0 credits')]);
    expect(document.body.querySelector('[data-testid="balance-details-add"]')).not.toBeNull();
  });

  it('a queued renewal ("Pro Plus starts …", the plan says Renews) and a negative credit balance are noted', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    const sub = {
      current: { planCode: 'pro', planName: { en: 'Pro', ar: 'برو' }, billing: 'monthly', endsAt: new Date(Date.now() + 20 * DAY).toISOString() },
      usage: { monthlyLimit: 5, usedThisPeriod: 5, periodEnd: new Date(Date.now() + 20 * DAY).toISOString(), bonusRemaining: 0 },
      trial: { limit: 3, used: 3 },
      scheduled: [{ planName: { en: 'Pro Plus', ar: 'برو بلس' }, startsAt: new Date(Date.now() + 30 * DAY).toISOString() }],
    } as unknown as SubscriptionResponse;
    const wallet = { balance: -300, negative: true, pricePerCase: 500, casesLeft: 0, giftsEarned: 0, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: null, currency: 'EGP', ledger: [] } as WalletResponse;
    useBilling.setState({ subscription: sub, wallet });
    await render('plans');
    await openDetails();
    expect(notices()).toEqual(['nothingNext', 'nextPlan', 'negative']);
    expect(dlgText()).toContain('Next: Pro Plus starts');
    expect(dlgText()).toContain('Your credits are below zero');
    expect(document.body.querySelector('[data-kind="negative"]')!.getAttribute('role')).toBe('alert');
    expect(card('plan').textContent).toContain('Pro'); // the name from the server's answer
    expect(card('plan').textContent).toContain('Renews ');
    expect(card('credits').textContent).toContain('0 credits');
  });

  it('"Recharge" closes the pop-up and then opens the Recharge chooser', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    await openDetails();
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="balance-details-add"]')!.click());
    await settle();
    expect(useAddCases.getState().open).toBe(true);
    expect(useAddCases.getState().goToPlans).toBeNull();
    expect(dialog()).toBeNull();
    expect(where).toBe('/');
  });

  it('"Recharge" on the Plans page hands the page\'s own scroll to the chooser; "See plans" there closes and scrolls', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    const scroll = vi.fn();
    await render('plans', { onSeePlans: scroll });
    await openDetails();
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="balance-details-add"]')!.click());
    await settle();
    expect(useAddCases.getState().goToPlans).toBe(scroll);
    useAddCases.getState().hide();
    await openDetails();
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="balance-see-plans"]')!.click());
    await settle();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(where).toBe('/');
    expect(dialog()).toBeNull();
  });

  it('"See plans" on Home goes to the Plans page', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    await openDetails();
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="balance-see-plans"]')!.click());
    await settle();
    expect(where).toBe('/subscription');
    expect(dialog()).toBeNull();
  });

  it('without a licence card there is no number to open: no button', async () => {
    useSession.setState({ licence: null, online: true });
    await render();
    expect($('[data-testid="balance-details"]')).toBeNull();
    expect(dialog()).toBeNull();
  });

  it('works in Arabic: Arabic title, name, order line, plural forms and the same highlight', async () => {
    await i18n.changeLanguage('ar');
    setup({ plan: { limit: 5, used: 5, bonus: 1, endsInDays: 20 }, balance: 6000 });
    await render();
    const open = $('[data-testid="balance-details"]')!;
    expect(open.getAttribute('aria-label')).toBe(`الرصيد: ${i18n.t('hero.balance.cases', { count: 13 })}. عرض التفاصيل`);
    await openDetails();
    expect(dialog()!.querySelector('h2')!.textContent).toBe('رصيدك');
    expect(cards().map((c) => c.dataset.source)).toEqual(['plan', 'pack', 'credits']);
    expect(card('pack').textContent).toContain('رصيد إضافي واحد متبق');
    expect(card('plan').textContent).toContain('0 من 5 متبق');
    expect(card('credits').textContent).toContain(i18n.t('wallet.credits', { count: 12 }));
    expect(card('pack').querySelector('[data-testid="balance-next-tag"]')!.textContent).toBe('تصديرك القادم يخصم من هنا');
    expect(document.body.querySelector('[data-testid="balance-order"]')!.textContent).toBe('يستخدم الرصيد بهذا الترتيب: الباقة أولا، ثم الرصيد الإضافي، ثم المحفظة.');
    expect(document.body.querySelector('[data-testid="balance-details-add"]')!.textContent).toBe('اشحن الرصيد');
    expect(document.body.querySelector('[data-testid="balance-see-plans"]')!.textContent).toBe('عرض الباقات');
    await i18n.changeLanguage('en');
  });

  it('on a phone the pop-up is a bottom sheet like the other dialogs, and the number button keeps its 44px touch area', async () => {
    mockPhone(true);
    try {
      setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
      await render();
      expect($('[data-testid="balance-details"]')!.className).toContain('after:-inset-y-[9px]'); // 44px touch area
      await openDetails();
      for (const c of ['inset-x-0', 'bottom-0', 'rounded-t-2xl']) expect(dialog()!.className, c).toContain(c);
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });
});

/* ------------------------------ Recharge (was "Add cases"): bolt, gold frame and glow when low ------------------------------ */

const indexCss = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
/** Glowing = the Recharge halo, or the invite chip's own halo (the `calm` form has none). */
const glowing = (el: Element | null) => !!el && (el.className.includes('recharge-glow') || (el.className.includes('invite-chip') && !el.className.includes('invite-chip-calm')));
const bolt = (el: Element) => el.querySelector('svg.lucide-zap');

describe('Recharge: the wording, the gold bolt and the low-balance frame (phone)', () => {
  beforeEach(() => mockPhone(true));
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('normal: "Recharge" with a gold bolt, the outline style exactly as before (white ring), no gold frame, no glow; the invite chip keeps its own glow', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const add = $('[data-testid="balance-add"]')!;
    expect(add.textContent).toBe('Recharge');
    expect(add.hasAttribute('data-low')).toBe(false);
    for (const c of ['bg-transparent', 'text-white', 'ring-[1.5px]', 'ring-inset', 'ring-white/75', 'rounded-xl', 'min-h-[46px]']) expect(add.className, c).toContain(c);
    for (const c of ['recharge-glow', 'ring-reward', 'bg-white/[0.14]']) expect(add.className, c).not.toContain(c);
    const icon = bolt(add)!;
    expect(icon).not.toBeNull();
    expect(icon.getAttribute('class')).toContain('text-reward');
    expect(icon.getAttribute('class')).toContain('max-[359px]:hidden');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(add.querySelector('svg.lucide-plus')).toBeNull();
    expect(glowing(add)).toBe(false);
    expect(glowing($('[data-invite-chip]'))).toBe(true);
  });

  it('low: the same button gets the gold frame (1.5px, 85%), a light fill (14%) and the glow; the invite chip keeps its gold but stops glowing (only one glowing button)', async () => {
    setup({ plan: { limit: 5, used: 4 } }, {});
    await render();
    const add = $('[data-testid="balance-add"]')!;
    expect(add.textContent).toBe('Recharge');
    expect(add.getAttribute('data-low')).toBe('');
    for (const c of ['recharge-glow', 'ring-[1.5px]', 'ring-inset', 'ring-reward/85', 'bg-white/[0.14]', 'text-white', 'rounded-xl']) expect(add.className, c).toContain(c);
    for (const c of ['ring-white/75', 'bg-transparent']) expect(add.className, c).not.toContain(c);
    expect(bolt(add)!.getAttribute('class')).toContain('text-reward');
    const chip = $('[data-invite-chip]')!;
    expect(chip.className).toContain('bg-grad-reward'); // still gold
    expect(chip.className).toContain('invite-chip-calm');
    expect([add, chip].filter(glowing)).toEqual([add]);
  });

  it('no cases left: "None left" in the half-width cell (warning icon and gold chip kept); the full sentence stays for screen readers, the live region and the notice', async () => {
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    const total = $('[data-testid="hero-total"]')!;
    expect(total.textContent).toBe('None left');
    expect(total.querySelector('svg.lucide-triangle-alert')).not.toBeNull();
    expect(total.className).toContain('bg-reward');
    expect(total.className).toContain('text-on-reward');
    const open = $('[data-testid="balance-details"]')!;
    expect(open.getAttribute('aria-label')).toBe('Balance: No credits left. Show details');
    expect(open.getAttribute('aria-describedby')).toBe(`${$('[data-testid="hero-detail"]')!.id} ${$('[data-testid="hero-next-uses"]')!.id}`);
    expect($('[data-testid="hero-detail"]')!.textContent).toContain('Plan 0 of 5');
    expect($('[data-testid="hero-next-uses"]')!.textContent).toBe('Nothing covers your next export.');
    expect($('[data-testid="hero-total-live"]')!.textContent).toBe('No credits left');
    // Out of cases is low: Recharge glows, the invite chip is calm.
    expect($('[data-testid="balance-add"]')!.className).toContain('recharge-glow');
    expect($('[data-invite-chip]')!.className).toContain('invite-chip-calm');
  });

  it('the notice button says Recharge with the gold bolt and opens the chooser', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0 });
    await render();
    const notice = $('[data-testid="notice-add"]')!;
    expect(notice.textContent).toBe('Recharge');
    expect(bolt(notice)!.getAttribute('class')).toContain('text-reward');
    await act(async () => notice.click());
    expect(useAddCases.getState().open).toBe(true);
  });

  it('Arabic: the wallet\'s own word for recharging with the bolt, the short empty wording, and the full Arabic sentence kept for the button\'s name', async () => {
    await i18n.changeLanguage('ar');
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    const add = $('[data-testid="balance-add"]')!;
    expect(add.textContent).toBe('اشحن الرصيد');
    expect(bolt(add)).not.toBeNull();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('لا شيء متبق');
    expect($('[data-testid="balance-details"]')!.getAttribute('aria-label')).toContain('لا رصيد متبق');
    expect($('[data-testid="hero-total-live"]')!.textContent).toBe('لا رصيد متبق');
    expect($('[data-testid="notice-add"]')!.textContent).toBe('اشحن الرصيد');
    await i18n.changeLanguage('en');
  });
});

describe('Recharge: the wording, the gold bolt and the low-balance frame (tablet and desktop)', () => {
  it('normal: the outline button (no longer white-filled) with the gold bolt, no gold frame, no glow; the side-by-side Invite has no glow class', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    const add = $('[data-testid="balance-add"]')!;
    expect(add.textContent).toBe('Recharge');
    expect(add.getAttribute('data-style')).toBe('outline');
    expect(add.hasAttribute('data-low')).toBe(false);
    for (const c of ['bg-transparent', 'text-white', 'ring-[1.5px]', 'ring-white/75', 'rounded-xl', 'min-h-11', 'w-full']) expect(add.className, c).toContain(c);
    for (const c of ['recharge-glow', 'ring-reward', 'bg-white/[0.14]', 'text-rail']) expect(add.className, c).not.toContain(c);
    expect(add.className).not.toMatch(/(^|\s)bg-white(\s|$)/);
    expect(bolt(add)!.getAttribute('class')).toContain('text-reward');
    expect(add.querySelector('svg.lucide-plus')).toBeNull();
    expect(glowing(add)).toBe(false);
    expect(glowing($('[data-testid="balance-invite"]'))).toBe(false);
  });

  it('low: gold frame + light fill + glow on Recharge; Invite stays above it in gold but does not glow, so exactly one button glows', async () => {
    setup({ plan: { limit: 5, used: 4 } }, {});
    await render();
    const add = $('[data-testid="balance-add"]')!;
    const invite = $('[data-testid="balance-invite"]')!;
    expect(add.getAttribute('data-low')).toBe('');
    for (const c of ['recharge-glow', 'ring-[1.5px]', 'ring-inset', 'ring-reward/85', 'bg-white/[0.14]', 'text-white']) expect(add.className, c).toContain(c);
    for (const c of ['ring-white/75', 'bg-transparent']) expect(add.className, c).not.toContain(c);
    expect(bolt(add)!.getAttribute('class')).toContain('text-reward');
    expect(invite.className).toContain('bg-grad-reward');
    expect(invite.className).toContain('invite-chip-calm');
    expect(invite.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...host!.querySelectorAll('button')].filter(glowing)).toEqual([add]);
  });

  it('low with invites off: Recharge alone, glowing, full width', async () => {
    useReferral.setState({ data: { ...READY, enabled: false } });
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    const add = $('[data-testid="balance-add"]')!;
    expect(add.className).toContain('recharge-glow');
    expect(add.className).toContain('w-full');
    expect([...host!.querySelectorAll('button')].filter(glowing)).toEqual([add]);
  });

  it('Arabic: the bolt and the Arabic word; the wide column keeps the full "no cases left" sentence', async () => {
    await i18n.changeLanguage('ar');
    setup({ plan: { limit: 5, used: 5 } });
    await render();
    expect($('[data-testid="balance-add"]')!.textContent).toBe('اشحن الرصيد');
    expect(bolt($('[data-testid="balance-add"]')!)).not.toBeNull();
    expect($('[data-testid="hero-total"]')!.textContent).toBe('لا رصيد متبق');
    await i18n.changeLanguage('en');
  });
});

describe('Recharge: reduced motion (index.css)', () => {
  it('the glow is a halo that breathes a few times; with Motion Off it is static (no animation, fixed opacity), gentle motion breathes it 1.6 times slower', () => {
    expect(indexCss).toMatch(/\.recharge-glow::before\s*\{[^}]*animation:\s*invite-halo calc\(2\.4s \* var\(--mk, 1\)\) ease-in-out 4;/);
    expect(indexCss).toMatch(/html\[data-motion='off'\] \.recharge-glow::before\s*\{\s*animation:\s*none;\s*opacity:\s*0\.7;\s*\}/);
  });

  it('the calm invite chip has no halo and no sheen, but is not hidden', () => {
    expect(indexCss).toMatch(/\.invite-chip-calm::before,\s*\.invite-chip-calm:hover::before\s*\{\s*animation:\s*none;\s*box-shadow:\s*none;\s*\}/);
    expect(indexCss).toMatch(/\.invite-chip-calm \.invite-chip-shine\s*\{\s*display:\s*none;\s*\}/);
  });

  it('the glow colour is the reward token (--reward-glow follows --reward)', () => {
    expect(indexCss).toMatch(/\.recharge-glow::before\s*\{[^}]*box-shadow:\s*0 0 14px 1px var\(--reward-glow\)/);
  });
});

describe('CasesHero: anonymous counts (the feature name only)', () => {
  const counted = (feature: string) => track.mock.calls.filter((a) => (a as unknown[])[0] === feature).length;
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('recharge_tap: the wide Recharge button counts once per tap, and so does the "nothing next" notice', async () => {
    setup({ plan: { limit: 5, used: 5 }, balance: 0 });
    await render();
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(counted('recharge_tap')).toBe(1);
    await act(async () => $('[data-testid="notice-add"]')!.click());
    expect(counted('recharge_tap')).toBe(2);
    expect(track.mock.calls.every((a) => (a as unknown[]).length === 1)).toBe(true); // no specialty, nothing else
  });

  it('recharge_tap: the phone Recharge button counts too; drawing the box counts nothing', async () => {
    mockPhone(true);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000 });
    await render();
    expect(counted('recharge_tap')).toBe(0);
    await act(async () => $('[data-testid="balance-add"]')!.click());
    expect(counted('recharge_tap')).toBe(1);
  });

  it('rewards_open: tapping the phone accordion open counts; closing it does not; reopening counts again', async () => {
    mockPhone(true);
    await kvSet(REWARDS_OPEN_KEY, false);
    setup({ plan: { limit: 5, used: 5 }, balance: 6000, level: SILVER });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(counted('rewards_open')).toBe(0);
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(counted('rewards_open')).toBe(1);
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(counted('rewards_open')).toBe(1);
    await act(async () => $('[data-testid="rewards-toggle"]')!.click());
    expect(counted('rewards_open')).toBe(2);
  });

  it('rewards_open: "See all" medals counts; rewards_gifts_open: the gifts line counts', async () => {
    setup({ plan: { limit: 5, used: 1 }, level: { ...SILVER, cases: 26, id: 'silver' } });
    const wallet = { balance: 6000, negative: false, pricePerCase: 500, casesLeft: 12, giftsEarned: 4, enabled: true, minTopup: 5000, topupAmounts: [], tiers: [], level: SILVER, currency: 'EGP', ledger: [] } as WalletResponse;
    useBilling.setState({ wallet });
    await render();
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(counted('rewards_open') + counted('rewards_gifts_open')).toBe(0);
    await act(async () => $('[data-testid="medals-see-all"]')!.click());
    expect(counted('rewards_open')).toBe(1);
    expect(counted('rewards_gifts_open')).toBe(0);
    await act(async () => $('[data-testid="gifts-earned"]')!.click());
    expect(counted('rewards_gifts_open')).toBe(1);
  });
});

