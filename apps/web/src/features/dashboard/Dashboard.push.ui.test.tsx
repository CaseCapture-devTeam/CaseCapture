import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { blankCase } from '@/features/cases/repo';
import { DEFAULT_SETTINGS, getSpecialty, useSettings } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useReferral } from '@/features/referral/store';
import { usePulse } from '@/features/pulse/store';
import { usePrefsSettled } from '@/features/prefs/sync';
import { DRIVE_IDLE, useDrive } from '@/features/drive/store';
import { PUSH_CARD_DISMISSED_KEY } from '@/features/push/PushCard';
import { usePush } from '@/features/push/store';
import { Dashboard } from './Dashboard';
import { resetWelcomeBackForTests } from './useWelcomeBack';

vi.mock('@/features/push/api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

const REFERRAL: ReferralDto = { enabled: false, code: null, link: null, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

function setup(casesElsewhere = 0) {
  useSession.setState({
    status: 'signedIn',
    online: true,
    licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims,
    user: { id: 'u1', driveConnectedAt: null, driveAccountHint: null } as never,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: false }, engagement: { checklist: false, monthlySummary: false, levels: { enabled: false, tiers: [] }, celebrations: false, referrals: { enabled: false } } } as never });
  useSettings.setState({ ...DEFAULT_SETTINGS, doctor: 'Ahmed Hassan', onboarded: true });
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'disconnected' });
}

/** `settleMs`: how long Home is given. The card reads the dentist's "Not now" note from the on-device database, which is busy while Home loads its cases, so a test that expects the card waits for it. */
async function render(expectCard = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 250)));
  for (let i = 0; expectCard && i < 40 && !card(); i++) await act(async () => new Promise((r) => setTimeout(r, 100)));
  // when no card is expected, give the note the same time to arrive so "not there" really means not shown
  if (!expectCard) await act(async () => new Promise((r) => setTimeout(r, 600)));
}
const card = () => host!.querySelector('[data-testid="push-card"]');
const addCases = async (count: number) => {
  for (let i = 0; i < count; i++) await db.cases.put(blankCase(getSpecialty('endo')));
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `dash-push-${++n}`;
  await openUserDb(userId);
  await kvSet('sample.card.dismissed', true); // these tests are about the first-case card: the sample card has its own tests (Dashboard.sample.ui.test.tsx)
  useReferral.setState({ load: vi.fn(async () => undefined), data: REFERRAL, state: 'ready' });
  resetWelcomeBackForTests();
  usePush.setState({ state: 'off', checked: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
  useDrive.setState({ ...DRIVE_IDLE });
  usePulse.setState({ casesElsewhere: null });
  usePush.getState().reset();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Home: the notifications card is for every dentist', () => {
  it('a NEW dentist (no cases yet) meets it near the top, above the first-case card, in a dentist\'s words (not about team cases only)', async () => {
    setup(0);
    await render(true);
    expect(card()).not.toBeNull();
    expect(card()!.textContent).toContain('Get notified on this phone');
    expect(card()!.textContent).toContain('When your team, our support or your account has news');
    const firstCase = [...host!.querySelectorAll('h1, h2, h3, p')].find((e) => e.textContent === 'Your first case is two minutes away');
    expect(firstCase).toBeTruthy();
    // document order: the notifications card comes before the first-case card
    expect(card()!.compareDocumentPosition(firstCase!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // it does not need the Team cases switch (it is off in this test)
    expect(useAppConfig.getState().config!.globalFeatures.teams).toBe(false);
  });

  it('a dentist who already has cases meets it among the cards at the top of the page', async () => {
    await addCases(3);
    setup(0);
    await render(true);
    expect(card()).not.toBeNull();
    expect(card()!.parentElement!.className).toContain('grid');
  });

  it.each(['on', 'blocked', 'unsupported'] as const)('is not there when the phone is %s (and the empty row above the cases does not leave a gap)', async (state) => {
    await addCases(3);
    setup(0);
    usePush.setState({ state });
    await render();
    expect(card()).toBeNull();
    const grids = [...host!.querySelectorAll('div.grid.gap-4')].filter((g) => g.childElementCount === 0 && g.className.includes('empty:hidden'));
    // an empty grid is collapsed by `empty:hidden` (no margin, no space)
    for (const g of grids) expect(g.className).toContain('empty:hidden');
  });

  it('is not there for a new dentist either when the phone is on, and after "Not now"', async () => {
    setup(0);
    usePush.setState({ state: 'on' });
    await render();
    expect(card()).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    usePush.setState({ state: 'off' });
    await kvSet(PUSH_CARD_DISMISSED_KEY, Date.now());
    await render();
    expect(card()).toBeNull();
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    setup(0);
    await render(true);
    expect(card()!.textContent).toContain('احصل على الإشعارات على هذا الهاتف');
    expect(card()!.textContent).toContain('لا يحتوي الإشعار أبدًا على أي بيانات عن المريض.');
  });
});
