import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { closeUserDb, db, kvSet, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { getSpecialty, useSettings } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useNewCase } from '@/features/cases/newCase';
import { blankCase } from '@/features/cases/repo';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { dayKey } from '@/features/hero/smartLine';
import { useSession } from '@/features/auth/session';
import { FULL_VIEWBOX } from '@/ui/brandPaths';
import { useReferral } from '@/features/referral/store';
import { Dashboard } from './Dashboard';

// The smart line is hidden in the app (`SHOW_SMART_LINE`, off at the owner's request). The tests below that cover how the Home page feeds it
// (the page's own cases) switch it on for themselves through this flag; everything else sees the real, hidden state.
const smartSwitch = vi.hoisted(() => ({ on: false }));
vi.mock('@/features/hero/smartLine', async (importActual) => {
  const actual = await importActual<typeof import('@/features/hero/smartLine')>();
  return {
    ...actual,
    get SHOW_SMART_LINE() {
      return smartSwitch.on;
    },
  };
});

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const DAY = 24 * 60 * 60 * 1000;
const showNew = vi.fn();
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  // The account's preferences have arrived and the server counted no cases anywhere else: a dentist who really is new.
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  useSession.setState({ online: true });
  await openUserDb('dashboard-test');
  await kvSet('sample.card.dismissed', true); // these tests are about the first-case card: the sample card has its own tests (Dashboard.sample.ui.test.tsx)
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = null;
  host = null;
  useReferral.getState().reset();
});

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  // Let the (empty) local database answer, so the zero-cases state is on screen.
  for (let i = 0; i < 40 && !(host.textContent ?? '').includes(i18n.t('dashboard.emptyTitle')); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}

describe('Dashboard', () => {
  it('has one welcoming hero: the greeting (the only h1), New case and the Invite button (in the balance card) together, and the invite is a button, not a card', async () => {
    // The Invite button is part of the balance card, which needs the licence (the plan).
    useSession.setState({ licence: licence(), online: true });
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
    await render();
    // From 768px up the invite is the Invite button of the balance card (the chip is the phone's).
    const chips = host!.querySelectorAll<HTMLButtonElement>('[data-testid="balance-invite"]');
    expect(chips).toHaveLength(1);
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
    const chip = chips[0]!;
    expect(chip.textContent).toContain('Invite');
    expect(chip.textContent).toContain('+2 free');
    expect(host!.querySelector('[aria-labelledby="invite-title"]')).toBeNull();
    expect(host!.querySelector('input[readonly]')).toBeNull();

    // The greeting is the page's one h1, and the hero section (named by it) holds the logo, the New case button and the chip.
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    const heading = host!.querySelector('h1')!;
    const hero = heading.closest('section')!;
    expect(hero.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(hero.contains(chip)).toBe(true);
    const logo = hero.querySelector('svg[aria-label="CaseCapture"]');
    expect(logo).not.toBeNull();
    expect(logo!.getAttribute('viewBox')).toBe(FULL_VIEWBOX); // the full logo (icon + wordmark), not the mark
    const newCase = [...hero.querySelectorAll('button')].find((b) => /new case/i.test(b.textContent ?? ''));
    expect(newCase).toBeDefined();
    // The slogan is a quiet line under the box, not a second heading, and the old chips are gone from Home.
    expect(hero.nextElementSibling!.textContent).toContain(i18n.t('dashboard.subtitle'));
    expect(host!.querySelector('a[href="/subscription"]')).toBeNull();

    // The empty state and the privacy line are still on the page, and New case stays obvious with zero cases (hero + empty state).
    const text = host!.textContent ?? '';
    expect(text).toContain(i18n.t('dashboard.emptyTitle'));
    expect(text).toContain(i18n.t('dashboard.privacy'));
    expect([...host!.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? '')).length).toBeGreaterThanOrEqual(1);
  });

  it('with zero cases the empty state has a "See how it works" link to the story, next to "Start a new case"', async () => {
    await render();
    const link = host!.querySelector<HTMLAnchorElement>('a[href="/how-it-works"]')!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('See how it works');
    expect(link.parentElement!.textContent).toContain(i18n.t('dashboard.newCase'));
    await i18n.changeLanguage('ar');
    expect(i18n.t('dashboard.seeHow')).toBe('شاهد كيف يعمل');
  });

  it('the Invite button opens the invite pop-up with the link and the buttons', async () => {
    // The Invite button is part of the balance card, which needs the licence (the plan).
    useSession.setState({ licence: licence(), online: true });
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
    await render();
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-testid="balance-invite"]')!.click());
    const dlg = document.querySelector('[role="dialog"]')!;
    expect(dlg.querySelector('h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    expect((dlg.querySelector('input[readonly]') as HTMLInputElement).value).toMatch(/\/register\?ref=ACDEF34$/);
    expect(dlg.textContent).toContain('Copy');
    expect(dlg.textContent).toContain('WhatsApp');
  });

  it('on a phone the hero has its own New case button (second row, with the invite chip beside it) next to the bottom bar\'s; the empty state keeps its own "Start a new case"; from 768px up the hero button is in the top row', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
    try {
      await render();
      const hero = host!.querySelector('h1')!.closest('section')!;
      const heroNew = [...hero.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? ''));
      expect(heroNew).toHaveLength(1);
      const chip = hero.querySelector('[data-invite-chip]')!;
      expect(chip.parentElement).toBe(heroNew[0]!.parentElement);
      const empty = [...host!.querySelectorAll('button')].filter((b) => b.textContent === i18n.t('dashboard.newCase'));
      expect(empty).toHaveLength(1);
      expect(hero.contains(empty[0]!)).toBe(false);
      // The invite chip is in the hero, in its smallest wording on the narrowest phones.
      expect(chip.textContent).toBe('Invite +2');
      // The phone box shows the full logo too (its first row).
      expect(hero.querySelector('svg[aria-label="CaseCapture"]')!.getAttribute('viewBox')).toBe(FULL_VIEWBOX);
      expect(hero.querySelector('[data-testid="hero-logo"]')!.getAttribute('aria-hidden')).toBe('true');
      window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
      act(() => root?.unmount());
      host!.remove();
      await render();
      const wide = host!.querySelector('h1')!.closest('section')!;
      expect([...wide.querySelectorAll('button')].filter((b) => /new case/i.test(b.textContent ?? ''))).toHaveLength(1);
      expect(wide.querySelector('[data-testid="hero-actions"]')).toBeNull();
    } finally {
      window.matchMedia = real;
    }
  });

  it('shows nothing extra when the owner switched invites off', async () => {
    useReferral.setState({ data: { ...READY, enabled: false, code: null, link: null } });
    await render();
    expect(host!.querySelector('[data-invite-chip]')).toBeNull();
  });
});

/* ------------------------------ box v3: the name, the status cluster, the smart line ------------------------------ */

const licence = () =>
  ({
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'pro', name: 'Monthly plan', billing: 'monthly' },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: 5, usedThisPeriod: 1, periodStart: Date.now() - 10 * DAY, periodEnd: Date.now() + 20 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    subscriptionEnd: Date.now() + 20 * DAY,
    countRule: 'export',
    wallet: { balance: 1000, pricePerCase: 500, enabled: true },
    offlineUntil: Date.now() + DAY,
    serverTime: Date.now(),
    iat: 0,
    exp: 0,
  }) as unknown as LicenceClaims;
const mockPhone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && /max-width/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
};
const line = () => host!.querySelector<HTMLElement>('[data-testid="smart-line"]');
async function renderWithLicence(cases: Promise<unknown> | null = null) {
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
  if (cases) await cases;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  for (let i = 0; i < 40 && !line(); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}
const addCase = (over: Partial<CaseRecord> = {}) => db.cases.put({ ...blankCase(getSpecialty('endo')), ...over } as CaseRecord);

describe('Dashboard, box v3', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    smartSwitch.on = true;
    useSettings.setState({ doctor: 'Yousef Samy' });
    useNewCase.setState({ show: showNew });
    showNew.mockClear();
  });
  afterEach(async () => {
    smartSwitch.on = false;
    window.matchMedia = realMatchMedia;
    useSession.setState({ licence: null });
    useSettings.setState({ doctor: '' });
    await db.cases.clear();
    await db.kv.clear();
    sessionStorage.removeItem('diagnoseProto');
    useInviteDialog.getState().set(false);
  });

  it('the new look has no Continue line: the only case is the first Recent card', async () => {
    sessionStorage.setItem('diagnoseProto', 'b');
    await addCase({ patient: { ...blankCase(getSpecialty('endo')).patient, name: 'Solo Case' } });
    await renderWithLicence();
    expect(host!.querySelector('[data-continue-slim]')).toBeNull();
    const recent = host!.querySelector('[data-recent]')!;
    expect(recent.querySelectorAll('article')).toHaveLength(1);
    expect(recent.querySelector('article')!.textContent).toContain('Solo Case');
  });

  it('an old case the app saved by itself (patient page, link, preview) stays below the case the dentist really edited last', async () => {
    sessionStorage.setItem('diagnoseProto', 'b');
    const day = 24 * 3600_000;
    const now = Date.now();
    const patient = blankCase(getSpecialty('endo')).patient;
    // Edited by the dentist an hour ago.
    await addCase({ id: 'recent-edit', patient: { ...patient, name: 'Edited Today' }, createdAt: now - 2 * day, updatedAt: now - 3600_000 });
    // Last edited 90 days ago; the app refreshed its patient page a minute ago (updatedAt moved, the last real edit did not).
    await addCase({ id: 'old-auto', patient: { ...patient, name: 'Old Case' }, createdAt: now - 120 * day, updatedAt: now - 60_000, editedAt: now - 90 * day, autoAt: now - 60_000 });
    await renderWithLicence();
    const names = [...host!.querySelectorAll('[data-recent] article')].map((a) => a.textContent ?? '');
    expect(names).toHaveLength(2);
    expect(names[0]).toContain('Edited Today');
    expect(names[1]).toContain('Old Case');
  });

  it('the page\'s one h1 is the greeting with the dentist\'s name; the box is named by it', async () => {
    await renderWithLicence();
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    const heading = host!.querySelector('h1')!;
    expect(heading.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Yousef Samy$/);
    expect(heading.closest('section')!.getAttribute('aria-labelledby')).toBe(heading.id);
    // On a wide screen the sync icon and the bell live in the rail, not in the box.
    expect(host!.querySelector('[data-testid="phone-status"]')).toBeNull();
  });

  it('on a phone: the name is the h1 (with the greeting for screen readers), and the sync icon and the bell are at the end of the box\'s first row', async () => {
    mockPhone(true);
    await renderWithLicence();
    const hero = host!.querySelector('h1')!.closest('section')!;
    expect(host!.querySelectorAll('h1')).toHaveLength(1);
    const heading = hero.querySelector('h1')!;
    expect(heading.textContent).toMatch(/^Good (morning|afternoon|evening), Dr\. Yousef Samy$/);
    expect(heading.className).not.toContain('truncate');
    const cluster = host!.querySelectorAll('[data-testid="phone-status"]');
    expect(cluster).toHaveLength(1);
    expect(hero.contains(cluster[0]!)).toBe(true);
    expect(cluster[0]!.querySelectorAll('button')).toHaveLength(2);
    // The invite chip is the small one, the page has no second heading for the box.
    expect(hero.querySelector('[data-invite-chip]')!.textContent).toBe('Invite +2');
  });

  it('a first visit with no case on this device: the smart line says the first case takes two minutes, and Start opens New case', async () => {
    await renderWithLicence();
    expect(line()!.dataset.smart).toBe('first-case');
    expect(line()!.textContent).toBe('Your first case takes two minutes.Start');
    await act(async () => line()!.querySelector<HTMLButtonElement>('[data-testid="smart-action"]')!.click());
    expect(showNew).toHaveBeenCalledTimes(1);
  });

  it('with an unfinished case the line offers to continue it (the same case the "continue" card shows), by name, on this device only', async () => {
    const c = { ...blankCase(getSpecialty('endo')), id: 'case-xyz', updatedAt: Date.now() };
    c.patient = { ...c.patient, name: 'Moaz Abd El Fattah' };
    await addCase(c);
    await renderWithLicence();
    expect(line()!.dataset.smart).toBe('continue');
    expect(line()!.querySelector('[data-patient-field]')!.textContent).toBe('Moaz Abd El Fattah');
    // The Dashboard's own continue card shows the same case.
    expect(host!.querySelector('a[href="/cases/case-xyz"]')).not.toBeNull();
  });

  it('when the newest case is already exported there is nothing to continue (the card still shows it, the line does not)', async () => {
    await kvSet('hero.inviteNudge', dayKey(Date.now() - 2 * DAY)); // keep the invite quiet so the next rule shows
    await addCase({ id: 'old', updatedAt: Date.now() - 5000 });
    await addCase({ id: 'done', updatedAt: Date.now(), exportedAt: Date.now() });
    await renderWithLicence();
    expect(line()!.dataset.smart).not.toBe('continue');
    expect(line()!.dataset.smart).not.toBe('first-case');
  });

  it('the line waits for the case list instead of flashing "first case" for a dentist who has cases', async () => {
    await addCase({ id: 'a' });
    useSession.setState({ licence: licence(), online: true });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
    // Whatever is on screen at any moment, it is never the "no case yet" sentence.
    for (let i = 0; i < 10; i++) {
      expect(host!.textContent).not.toContain('Your first case takes two minutes');
      await act(async () => new Promise((r) => setTimeout(r, 20)));
    }
  });

  it('after a story update, a quiet "See what’s new" chip sits under the box (below the slogan) for a dentist with cases who is past the first run, and goes once tapped', async () => {
    const wasLoaded = useSettings.getState().loaded;
    const wasOnboarded = useSettings.getState().onboarded;
    useSettings.setState({ loaded: true, onboarded: true });
    try {
      await addCase({ id: 'one', exportedAt: Date.now() });
      await renderWithLicence();
      for (let i = 0; i < 40 && !host!.querySelector('[data-testid="whats-new"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
      const chip = host!.querySelector<HTMLElement>('[data-testid="whats-new"]')!;
      expect(chip).not.toBeNull();
      const hero = host!.querySelector('h1')!.closest('section')!;
      // The slogan stays the line right under the box; the chip comes after it.
      expect(hero.nextElementSibling!.textContent).toContain(i18n.t('dashboard.subtitle'));
      expect(hero.nextElementSibling!.nextElementSibling).toBe(chip);
      // The first button plays the new scenes; the small close button (the second) dismisses it.
      expect(chip.querySelectorAll('button')[0]!.textContent).toBe(i18n.t('howItWorks.whatsNew'));
      await act(async () => chip.querySelectorAll<HTMLButtonElement>('button')[1]!.click());
      expect(host!.querySelector('[data-testid="whats-new"]')).toBeNull();
    } finally {
      useSettings.setState({ loaded: wasLoaded, onboarded: wasOnboarded });
    }
  });

  it('the chip is not on the empty first-run Home (no case), whatever the settings say', async () => {
    const wasOnboarded = useSettings.getState().onboarded;
    useSettings.setState({ loaded: true, onboarded: true });
    try {
      await renderWithLicence();
      await act(async () => new Promise((r) => setTimeout(r, 300)));
      expect(host!.querySelector('[data-testid="whats-new"]')).toBeNull();
    } finally {
      useSettings.setState({ onboarded: wasOnboarded });
    }
  });

  it('the smart line\'s Invite button opens the very same pop-up as the chip: one dialog', async () => {
    await addCase({ id: 'done', exportedAt: Date.now() });
    await renderWithLicence();
    expect(line()!.dataset.smart).toBe('invite');
    await act(async () => line()!.querySelector<HTMLButtonElement>('[data-testid="smart-action"]')!.click());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    expect(host!.querySelectorAll('[data-testid="balance-invite"]')).toHaveLength(1);
  });
});
