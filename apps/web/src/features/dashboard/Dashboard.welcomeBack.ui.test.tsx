import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { blankCase } from '@/features/cases/repo';
import { DEFAULT_SETTINGS, getSpecialty, useSettings } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb, kvSet } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useReferral } from '@/features/referral/store';
import { usePulse } from '@/features/pulse/store';
import { usePrefsSettled } from '@/features/prefs/sync';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus } from '@/features/drive/store';
import { OFFER_KEY, type OfferState } from '@/features/drive/offer';
import { Dashboard } from './Dashboard';
import { resetWelcomeBackForTests } from './useWelcomeBack';

const REFERRAL: ReferralDto = { enabled: false, code: null, link: null, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const connect = vi.fn(async (..._a: unknown[]) => undefined);
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
interface Setup {
  casesElsewhere?: number | null;
  usesDrive?: boolean;
  available?: boolean;
  status?: DriveStatus;
  online?: boolean;
  drive?: Partial<DriveState>;
}
function setup(o: Setup = {}) {
  useSession.setState({
    status: 'signedIn',
    online: o.online ?? true,
    licence: licence(o.available ?? true),
    user: { id: 'u1', driveConnectedAt: o.usesDrive ? '2026-10-01T10:00:00.000Z' : null, driveAccountHint: o.usesDrive ? 'cases@example.com' : null } as never,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { checklist: false, monthlySummary: false, levels: { enabled: false, tiers: [] }, celebrations: false, referrals: { enabled: false } } } as never });
  useSettings.setState({ ...DEFAULT_SETTINGS, doctor: 'Ahmed Hassan', onboarded: true });
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: o.casesElsewhere === undefined ? 0 : o.casesElsewhere });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: o.status ?? 'disconnected', connect: connect as never, ...o.drive });
}

async function render(wait = 250) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, wait)));
}
const text = () => host!.textContent ?? '';
const plain = (s: string) => s.replace(/[⁦-⁩]/g, '');
const firstCase = () => text().includes('Your first case is two minutes away');
const card = (state: string) => host!.querySelector(`[data-welcome-back="${state}"]`);
const skeleton = () => host!.querySelector('[data-welcome-back-skeleton]');
const placeholders = () => host!.querySelectorAll('[data-case-skeleton]').length;
const protect = () => host!.querySelector('[data-protect-card]');
const realCards = () => host!.querySelectorAll('[data-bringing-grid] article').length;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `dash-welcome-${++n}`;
  await openUserDb(userId);
  await kvSet('sample.card.dismissed', true); // these tests are about the first-case card: the sample card has its own tests (Dashboard.sample.ui.test.tsx)
  useReferral.setState({ load: vi.fn(async () => undefined), data: REFERRAL, state: 'ready' });
  connect.mockClear();
  resetWelcomeBackForTests();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
  useDrive.setState({ ...DRIVE_IDLE });
  usePulse.setState({ casesElsewhere: null });
  closeUserDb();
  await deleteUserDb(userId);
});

const addCases = async (count: number) => {
  for (let i = 0; i < count; i++) await db.cases.put(blankCase(getSpecialty('endo')));
};

describe('Home on an empty device: no flash of "Your first case is two minutes away" for an existing dentist', () => {
  it('a quiet pick-up of one newer case on a device that already has cases does not raise the card', async () => {
    await addCases(4);
    setup({ usesDrive: true, casesElsewhere: 5, status: 'restoring', drive: { restore: { done: 0, total: 1 } } });
    await render();
    expect(host!.querySelector('[data-welcome-back]')).toBeNull();
    expect(text()).toContain('Quick start');
  });

  it('shows a quiet skeleton, not the first-case card, while the server has not yet said how many cases are elsewhere', async () => {
    setup({ casesElsewhere: null });
    await render();
    expect(skeleton()).not.toBeNull();
    expect(firstCase()).toBe(false);
    expect(host!.querySelector('[data-welcome-back]')).toBeNull();
    // Then the answer arrives: cases elsewhere, so the card, never the first-case card.
    await act(async () => usePulse.setState({ casesElsewhere: 9 }));
    expect(skeleton()).toBeNull();
    expect(card('elsewhere')).not.toBeNull();
    expect(firstCase()).toBe(false);
  });

  it('a truly new dentist (the server counted nothing) still sees the first-case card exactly as before', async () => {
    setup({ casesElsewhere: 0 });
    await render();
    expect(firstCase()).toBe(true);
    expect(skeleton()).toBeNull();
    expect(host!.querySelector('[data-welcome-back]')).toBeNull();
    expect(host!.querySelector('a[href="/how-it-works"]')).not.toBeNull();
  });

  it('if the server never answers, the first-case card comes after about 3 seconds; offline it comes at once', async () => {
    setup({ casesElsewhere: null });
    await render(100);
    expect(skeleton()).not.toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 3100)));
    expect(skeleton()).toBeNull();
    expect(firstCase()).toBe(true);

    await act(async () => root!.unmount());
    host!.remove();
    setup({ casesElsewhere: null, online: false });
    await render();
    expect(skeleton()).toBeNull();
    expect(firstCase()).toBe(true);
  });

  it('a dentist who has cases on this device sees the normal Home, with no welcome-back card', async () => {
    await addCases(2);
    setup({ casesElsewhere: 40, usesDrive: true });
    await render();
    expect(host!.querySelector('[data-welcome-back]')).toBeNull();
    expect(skeleton()).toBeNull();
    expect(firstCase()).toBe(false);
    expect(text()).toContain('Quick start');
  });
});

describe('Home: the welcome-back card', () => {
  it('connect: an account that uses Google Drive, on a device that is not connected, is told where its cases are (no pop-up, no first-case card)', async () => {
    setup({ usesDrive: true, casesElsewhere: 14 });
    await render();
    expect(card('connect')).not.toBeNull();
    expect(host!.querySelector('h2')!.textContent).toBe('Welcome back, Dr. Ahmed');
    expect(plain(text())).toContain('Your 14 cases are safe in your Google Drive (cases@example.com).');
    expect(firstCase()).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => (host!.querySelector('[data-welcome-back-connect]') as HTMLButtonElement).click());
    expect(connect).toHaveBeenCalledWith(undefined, { intent: 'mirror' });
  });

  it('connect also works offline and before the count has arrived (the stored user already says the account uses Drive)', async () => {
    setup({ usesDrive: true, casesElsewhere: null, online: false });
    await render();
    expect(card('connect')).not.toBeNull();
    expect(plain(text())).toContain('Your cases are safe in your Google Drive (cases@example.com).');
  });

  it('"Not now" leaves one quiet line and, below it, the ordinary first-case card so the dentist can start working', async () => {
    setup({ usesDrive: true, casesElsewhere: 14 });
    await render();
    await act(async () => (host!.querySelector('[data-welcome-back-not-now]') as HTMLButtonElement).click());
    await act(async () => new Promise((r) => setTimeout(r, 150)));
    expect(card('connect')).toBeNull();
    expect(host!.querySelector('[data-welcome-back-quiet]')!.textContent).toBe('Your cases are in your Google Drive · Connect');
    expect(firstCase()).toBe(true);
    const rec = (await db.kv.get(OFFER_KEY))!.value as OfferState;
    expect(rec.dismissals).toBe(1);
  });

  it('elsewhere: cases on another device and no Google Drive on the account: the card explains where they are', async () => {
    setup({ usesDrive: false, casesElsewhere: 6 });
    await render();
    expect(card('elsewhere')).not.toBeNull();
    expect(host!.querySelector('h2')!.textContent).toBe('Your 6 cases are on your other device');
    expect(firstCase()).toBe(false);
    expect(host!.querySelector('a[href="/settings/data"]')).not.toBeNull();
  });

  it('in Arabic it renders the card too', async () => {
    await i18n.changeLanguage('ar');
    setup({ usesDrive: true, casesElsewhere: 14 });
    await render();
    expect(card('connect')).not.toBeNull();
    expect(host!.textContent).toContain('حالاتك الـ 14 محفوظة بأمان في جوجل درايف');
  });
});

describe('Home while the cases are being brought in', () => {
  it('shows the progress card with grey cards for what is still to come, after the real ones, and the grey ones shrink as cases arrive', async () => {
    // The restore starts on an empty device; the first cases land while the card is up.
    setup({ usesDrive: true, casesElsewhere: 40, status: 'restoring', drive: { restore: { done: 0, total: 40 } } });
    await render();
    expect(card('bringing')).not.toBeNull();
    expect(placeholders()).toBe(8);
    await addCases(2);
    await act(async () => useDrive.setState({ restore: { done: 2, total: 40 } }));
    await act(async () => new Promise((r) => setTimeout(r, 450))); // (Home reads the cases again a moment after a change: lib/liveQuery)
    expect(card('bringing')).not.toBeNull();
    expect(host!.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('2');
    expect(realCards()).toBe(2);
    expect(placeholders()).toBe(8);
    // Real cards come first in the grid, the placeholders after them.
    const grid = host!.querySelector('[data-bringing-grid]')!;
    const kids = [...grid.children];
    expect(kids.slice(0, 2).every((k) => k.tagName === 'ARTICLE')).toBe(true);
    expect(kids.slice(2).every((k) => k.hasAttribute('data-case-skeleton'))).toBe(true);

    await addCases(1);
    await act(async () => useDrive.setState({ restore: { done: 37, total: 40 } }));
    await act(async () => new Promise((r) => setTimeout(r, 450)));
    expect(realCards()).toBe(3);
    expect(placeholders()).toBe(3);
    expect(firstCase()).toBe(false);
  });

  it('before the total is known: an indeterminate bar and a few grey cards, even with the first-case card nowhere', async () => {
    setup({ usesDrive: true, casesElsewhere: 12, status: 'disconnected', drive: { restoreWanted: true } });
    await render();
    expect(card('bringing')).not.toBeNull();
    expect(host!.querySelector('[role="progressbar"]')!.hasAttribute('aria-valuenow')).toBe(false);
    expect(placeholders()).toBe(4);
    expect(firstCase()).toBe(false);
  });

  it('when the restore ends the card and the grey cards leave and the normal Home is back', async () => {
    setup({ usesDrive: true, casesElsewhere: 3, status: 'restoring', drive: { restore: { done: 0, total: 3 } } });
    await render();
    expect(card('bringing')).not.toBeNull();
    await addCases(3);
    await act(async () => useDrive.setState({ restore: { done: 2, total: 3 } }));
    await act(async () => new Promise((r) => setTimeout(r, 150)));
    expect(card('bringing')).not.toBeNull();
    await act(async () => useDrive.setState({ status: 'idle', restore: null }));
    expect(card('bringing')).toBeNull();
    expect(placeholders()).toBe(0);
    expect(text()).toContain('Quick start');
  });
});

describe('Home: never the "Protect your cases" card together with the welcome-back card', () => {
  it('with cases and a Drive account that is not connected, only the Protect card shows (no welcome-back card)', async () => {
    await addCases(3);
    setup({ usesDrive: true, casesElsewhere: 3 });
    await render();
    expect(protect()).not.toBeNull();
    expect(host!.querySelector('[data-welcome-back]')).toBeNull();
  });

  it('while the welcome-back card is up (cases coming in), the Protect card stays away', async () => {
    await addCases(3);
    setup({ usesDrive: true, casesElsewhere: 3, status: 'disconnected', drive: { restoreWanted: true } });
    await render();
    expect(card('bringing')).not.toBeNull();
    expect(protect()).toBeNull();
  });
});
