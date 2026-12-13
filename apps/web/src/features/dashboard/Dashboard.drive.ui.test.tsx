import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { blankCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useReferral } from '@/features/referral/store';
import { DRIVE_IDLE, useDrive, type DriveStatus } from '@/features/drive/store';
import { KV } from '@/features/drive/bookkeeping';
import { OFFER_KEY, type OfferState } from '@/features/drive/offer';
import { Dashboard } from './Dashboard';

const REFERRAL: ReferralDto = { enabled: false, code: null, link: null, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;
const connect = vi.fn(async () => undefined);
let userId: string;
let n = 0;

const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
function setup(over: { available?: boolean; status?: DriveStatus } = {}) {
  const available = over.available ?? true;
  useSession.setState({ licence: licence(available), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { checklist: true, monthlySummary: false, levels: { enabled: false, tiers: [] }, celebrations: false, referrals: { enabled: false } } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: over.status ?? 'disconnected', connect });
}

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  for (let i = 0; i < 40 && !(host.textContent ?? '').includes('Getting started') && !host.querySelector('[data-protect-card]') && i < 12; i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
  await act(async () => new Promise((r) => setTimeout(r, 100)));
}
const protect = () => host!.querySelector('[data-protect-card]');
const stepTexts = () => [...host!.querySelectorAll('ol li button')].map((b) => b.textContent ?? '');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `dash-drive-${++n}`;
  await openUserDb(userId);
  useReferral.setState({ load: vi.fn(async () => undefined), data: REFERRAL, state: 'ready' });
  connect.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
  useDrive.setState({ ...DRIVE_IDLE });
  closeUserDb();
  await deleteUserDb(userId);
});

const oneCase = () => db.cases.put(blankCase(getSpecialty('endo')));
const threeCases = async () => {
  for (let i = 0; i < 3; i++) await oneCase();
};
const offerRecord = async () => (await db.kv.get(OFFER_KEY))?.value as OfferState | undefined;

describe('Home: "Protect your cases"', () => {
  it('shows after the third case when Drive is available and not connected, and Connect starts the connection', async () => {
    await threeCases();
    setup();
    await render();
    expect(protect()).not.toBeNull();
    expect(protect()!.textContent).toContain('Protect your cases');
    const connectBtn = [...protect()!.querySelectorAll('button')].find((b) => b.textContent === 'Connect Google Drive')!;
    await act(async () => connectBtn.click());
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('is not shown with no cases, nor with only one or two (nothing worth protecting yet)', async () => {
    setup();
    await render();
    expect(protect()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    await oneCase();
    await oneCase();
    await render();
    expect(protect()).toBeNull();
  });

  it('shows for one case when it has been exported', async () => {
    await db.cases.put({ ...blankCase(getSpecialty('endo')), exportedAt: Date.now() });
    setup();
    await render();
    expect(protect()).not.toBeNull();
  });

  it('is not shown when Drive is connected, unavailable (plan or switch), or in another state', async () => {
    await threeCases();
    for (const over of [{ status: 'idle' as const }, { available: false }, { status: 'error_auth' as const }]) {
      setup(over);
      await render();
      expect(protect(), JSON.stringify(over)).toBeNull();
      await act(async () => root!.unmount());
      host!.remove();
    }
  });

  it('hiding it remembers the time on this device and keeps it away for 14 days', async () => {
    await threeCases();
    setup();
    await render();
    await act(async () => (protect()!.querySelector('button[aria-label="Hide for now"]') as HTMLButtonElement).click());
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(protect()).toBeNull();
    expect((await offerRecord())!.dismissals).toBe(1);
    expect((await offerRecord())!.lastDismissedAt).toBeGreaterThan(0);

    // A new visit: still hidden.
    await act(async () => root!.unmount());
    host!.remove();
    await render();
    expect(protect()).toBeNull();

    // 15 days later: back.
    await act(async () => root!.unmount());
    host!.remove();
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 1, lastDismissedAt: Date.now() - 15 * 86_400_000, welcomeAt: null, mirrorAt: null } satisfies OfferState });
    await render();
    expect(protect()).not.toBeNull();
  });

  it('stops for good after the third "Hide for now"', async () => {
    await threeCases();
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 3, lastDismissedAt: Date.now() - 100 * 86_400_000, welcomeAt: null, mirrorAt: null } satisfies OfferState });
    setup();
    await render();
    expect(protect()).toBeNull();
  });

  it('a card hidden before the new rules existed still counts (the old 14-day note)', async () => {
    await threeCases();
    await db.kv.put({ key: KV.protectDismissedAt, value: Date.now() - 2 * 86_400_000 });
    setup();
    await render();
    expect(protect()).toBeNull();
  });
});

describe('Home: the Getting-started checklist and Drive', () => {
  it('has a "Back up to Google Drive" step when Drive is available', async () => {
    await oneCase();
    setup();
    await render();
    expect(host!.textContent).toContain('0 of 5 done');
    expect(stepTexts().some((t) => t.includes('Back up to Google Drive'))).toBe(true);
  });

  it('shows it ticked once connected, and has only the four steps when Drive is not available', async () => {
    await oneCase();
    setup({ status: 'idle' });
    await render();
    expect(host!.textContent).toContain('1 of 5 done');
    await act(async () => root!.unmount());
    host!.remove();

    setup({ available: false });
    await render();
    expect(host!.textContent).toContain('0 of 4 done');
    expect(stepTexts().some((t) => t.includes('Google Drive'))).toBe(false);
    expect(protect()).toBeNull();
  });
});
