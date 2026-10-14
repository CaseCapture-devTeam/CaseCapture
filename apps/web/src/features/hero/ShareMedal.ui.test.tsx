import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, rewardWeek, type LicenceClaims, type LicenceRewards, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useBilling } from '@/features/billing/store';
import { billingApi } from '@/features/billing/api';
import { useReferral } from '@/features/referral/store';
import { useNewCase } from '@/features/cases/newCase';
import { useSettings } from '@/app/stores';
import * as celebrateModule from '@/features/engagement/celebrate';
import { CasesHero } from './CasesHero';
import { GIFTS_SEEN_KEY, MEDAL_SEEN_KEY } from './useRewards';
import { LEVEL_SEEN_KEY } from './LevelUpMoment';
import { SHARE_MEDAL_SEEN_KEY } from './ShareMedal';
import { useGiftSignals, type GiftAck } from './rewardSignals';
import { chooseMotion } from '@/features/motion/testkit';

/**
 * The sharer medal on the Home rewards card: the row (nobody yet, a few, the edge of each tier), the sheet, "Share a case", and the one-time medal moment
 * (once per tier per account, never over another dialog, wide and phone, English and Arabic).
 */
const DAY = 24 * 60 * 60 * 1000;
const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

const rewardsOf = (joined: number | null): LicenceRewards => ({
  week: rewardWeek(Date.now()),
  giftsEarned: 0,
  recent: [],
  weekly: { cases: 0, rewarded: false },
  streak: { weeks: 0, lastWeek: null, lastGiftWeek: null },
  ...(joined === null ? {} : { shares: { joined } }),
});

function setup(joined: number | null, engagement: Partial<typeof DEFAULT_ENGAGEMENT_SETTINGS> = {}) {
  const now = Date.now();
  const claims: LicenceClaims = {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'pro', name: 'Monthly plan', billing: 'monthly' },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: 15, usedThisPeriod: 1, periodStart: now - 10 * DAY, periodEnd: now + 20 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    subscriptionEnd: now + 20 * DAY,
    countRule: 'export',
    wallet: { balance: 0, pricePerCase: 500, enabled: true },
    rewards: rewardsOf(joined),
    offlineUntil: now + DAY,
    serverTime: now,
    iat: 0,
    exp: 0,
  };
  useSession.setState({ licence: claims, online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, ...engagement } } as never });
}

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{`${loc.pathname}${loc.search}`}</p>;
}

async function render(variant: 'home' | 'plans' = 'home') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <CasesHero variant={variant} />
        <Where />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}

const $ = (sel: string) => host!.querySelector<HTMLElement>(sel);
const text = (sel: string) => $(sel)?.textContent ?? null;
const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const settle = (ms = 80) => act(async () => new Promise((r) => setTimeout(r, ms)));
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const where = () => text('[data-testid="where"]');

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
let celebrate: MockInstance<typeof celebrateModule.celebrate>;
let gifts: MockInstance<typeof billingApi.gifts>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `share-medal-${++n}`;
  await openUserDb(userId);
  sessionStorage.clear();
  mockMedia({});
  celebrate = vi.spyOn(celebrateModule, 'celebrate').mockResolvedValue(true);
  gifts = vi.spyOn(billingApi, 'gifts').mockResolvedValue({ gifts: [] });
  useNewCase.setState({ show: vi.fn() });
  useSettings.setState({ doctor: '' });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
  useBilling.setState({ subscription: null, wallet: null, plans: null, notifications: [], subState: { status: 'idle', error: null } });
  useGiftSignals.setState({ signals: [] });
  useSession.setState({ licence: null, online: true });
  await kvSet(GIFTS_SEEN_KEY, { ids: [], at: Date.now() - 24 * 3600_000 } satisfies GiftAck);
  await kvSet(MEDAL_SEEN_KEY, 1000);
  await kvSet(LEVEL_SEEN_KEY, 'bronze');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  celebrate.mockRestore();
  gifts.mockRestore();
  useReferral.getState().reset();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the sharer row on the rewards card', () => {
  it('nobody has joined yet: an inviting line and a "Share a case" button, not a dead number', async () => {
    setup(0);
    await render();
    expect(text('[data-testid="share-title"]')).toBe('Share a case, bring a colleague');
    expect(text('[data-testid="share-sub"]')).toBe('Your first colleague earns you the Bronze sharer medal.');
    expect($('[data-testid="share-medal"]')).toBeNull();
    const action = $('[data-testid="share-row-action"]')!;
    expect(action.textContent).toBe('Share a case');
    await click(action);
    expect(where()).toBe('/cases?hint=share'); // the case library, with its hint
  });

  it('three joined: the count, the Bronze sharer medal and "2 more to Silver sharer"', async () => {
    setup(3);
    await render();
    expect(text('[data-testid="share-title"]')).toBe('3 colleagues joined from your shares');
    expect(text('[data-testid="share-medal"]')).toBe('Bronze sharer');
    expect(text('[data-testid="share-next"]')).toBe('2 more to Silver sharer');
    expect($('[data-testid="share-row-action"]')).toBeNull();
    expect($('[data-testid="share-row"]')!.getAttribute('data-tier')).toBe('bronze');
  });

  it('says one colleague in the singular, and takes each tier exactly at its edge', async () => {
    const cases: [number, string, string][] = [
      [1, 'Bronze sharer', '4 more to Silver sharer'],
      [4, 'Bronze sharer', '1 more to Silver sharer'],
      [5, 'Silver sharer', '10 more to Gold sharer'],
      [14, 'Silver sharer', '1 more to Gold sharer'],
      [15, 'Gold sharer', '25 more to Platinum sharer'],
      [39, 'Gold sharer', '1 more to Platinum sharer'],
      [40, 'Platinum sharer', 'The top medal. Thank you!'],
    ];
    for (const [joined, medal, next] of cases) {
      setup(joined);
      await render();
      expect(text('[data-testid="share-medal"]'), String(joined)).toBe(medal);
      expect(text('[data-testid="share-next"]'), String(joined)).toBe(next);
      await act(async () => root?.unmount());
      host!.remove();
    }
    setup(1);
    await render();
    expect(text('[data-testid="share-title"]')).toBe('1 colleague joined from your shares');
  });

  it('shows no row on an older licence card without the number, or with celebrations off', async () => {
    setup(null);
    await render();
    expect($('[data-testid="share-row"]')).toBeNull();
    await act(async () => root?.unmount());
    host!.remove();
    setup(3, { celebrations: false });
    await render();
    expect($('[data-testid="share-row"]')).toBeNull();
  });

  it('opens a sheet with the count, the four tiers (the reached ones filled), what counts, and "Share a case"', async () => {
    setup(5);
    await render();
    await click($('[data-testid="share-row-open"]'));
    const sheet = dialog()!;
    expect(sheet.querySelector('[data-testid="share-sheet-count"]')!.textContent).toContain('5 colleagues joined from your shares');
    expect(sheet.textContent).toContain('Counts a dentist who signed up from a link you shared.');
    expect(sheet.textContent).toContain('You see how many joined, never who.');
    const tiers = [...sheet.querySelectorAll('li[data-tier]')];
    expect(tiers.map((li) => [li.getAttribute('data-tier'), li.hasAttribute('data-reached')])).toEqual([['bronze', true], ['silver', true], ['gold', false], ['platinum', false]]);
    expect(tiers[2]!.textContent).toContain('15 colleagues');
    expect(tiers[2]!.textContent).toContain('10 more');
    await click(sheet.querySelector('[data-testid="share-sheet-action"]'));
    expect(where()).toBe('/cases?hint=share');
    await settle(400);
    expect(dialog()).toBeNull();
  });

  it('is in Arabic, right to left, with the Arabic medal names', async () => {
    await i18n.changeLanguage('ar');
    setup(3);
    await render();
    expect(text('[data-testid="share-title"]')).toBe('انضم 3 زملاء من مشاركاتك');
    expect(text('[data-testid="share-medal"]')).toBe('مشارك برونزي');
    expect(text('[data-testid="share-next"]')).toBe('باقٍ 2 للوصول إلى مشارك فضي');
    await act(async () => root?.unmount());
    host!.remove();
    setup(0);
    await render();
    expect(text('[data-testid="share-title"]')).toBe('شارك حالة وادعُ زميلًا');
    expect($('[data-testid="share-row-action"]')!.textContent).toBe('شارك حالة');
    // nothing in the row is a gift: no free cases, no code
    expect($('[data-testid="share-row"]')!.textContent).not.toMatch(/مجان|free/i);
  });
});

describe('the medal moment', () => {
  it('shows once when a higher tier is reached, in the look of the level-up panel, and "Got it" keeps it away for good', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 0);
    setup(1);
    await render();
    const moment = $('[data-testid="share-medal-moment"]')!;
    expect(moment).not.toBeNull();
    expect(moment.className).toContain('bg-grad-reward');
    expect(text('[data-testid="share-medal-title"]')).toBe('You earned the Bronze sharer medal');
    expect(text('[data-testid="share-medal-count"]')).toBe('1 colleague joined from your shares');
    expect(moment.querySelector('.share-medal-glint.cue-gentle')).not.toBeNull(); // the small cue keeps moving gently under "less motion"
    expect(celebrate).not.toHaveBeenCalled(); // no confetti
    await click($('[data-testid="share-medal-got-it"]'));
    await settle();
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
    expect(await kvGet(SHARE_MEDAL_SEEN_KEY, null)).toBe(1);
    // a reload, a second visit: still nothing
    await act(async () => root?.unmount());
    host!.remove();
    await render();
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
  });

  it('comes again for the NEXT tier only, and a count that grows inside a tier is not a moment', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 1);
    setup(3);
    await render();
    expect($('[data-testid="share-medal-moment"]')).toBeNull(); // 3 is still Bronze, already shown
    await act(async () => root?.unmount());
    host!.remove();
    setup(5);
    await render();
    expect(text('[data-testid="share-medal-title"]')).toBe('You earned the Silver sharer medal');
  });

  it('a first look only notes where the dentist stands (no moment for what was already there)', async () => {
    setup(6);
    await render();
    await settle();
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
    expect(await kvGet(SHARE_MEDAL_SEEN_KEY, null)).toBe(2);
  });

  it('follows the account: a tier the account already saw on another device (the synced memory) is not shown again here', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 2); // what the sync put in from the account
    setup(5);
    await render();
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
  });

  it('"Share again" closes the moment and leads to the case library', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 0);
    setup(1);
    await render();
    await click($('[data-testid="share-medal-again"]'));
    await settle();
    expect(where()).toBe('/cases?hint=share');
    expect(await kvGet(SHARE_MEDAL_SEEN_KEY, null)).toBe(1);
  });

  it('waits while another dialog is open, and appears once the screen is calm', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 1);
    setup(5);
    // another dialog owns the screen
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    document.body.appendChild(other);
    await render();
    await settle(150);
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
    expect(await kvGet(SHARE_MEDAL_SEEN_KEY, null)).toBe(1); // not used up while waiting
    other.remove();
    await act(async () => new Promise((r) => setTimeout(r, 1200)));
    expect($('[data-testid="share-medal-moment"]')).not.toBeNull();
  });

  it('is seen on a phone even while the rewards card is folded, and in Arabic', async () => {
    mockMedia({ phone: true });
    await i18n.changeLanguage('ar');
    localStorage.setItem('hero.rewardsOpen', '0');
    await kvSet(SHARE_MEDAL_SEEN_KEY, 0);
    setup(1);
    await render();
    expect(text('[data-testid="share-medal-title"]')).toBe('حصلت على وسام مشارك برونزي');
    expect($('[data-testid="share-medal-got-it"]')!.textContent).toBe('تم');
  });

  it('is for Home only: the plans page shows the row but never the moment', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 0);
    setup(1);
    await render('plans');
    expect($('[data-testid="share-row"]')).not.toBeNull();
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
  });

  it('is not shown with celebrations off', async () => {
    await kvSet(SHARE_MEDAL_SEEN_KEY, 0);
    setup(1, { celebrations: false });
    await render();
    expect($('[data-testid="share-medal-moment"]')).toBeNull();
  });
});
