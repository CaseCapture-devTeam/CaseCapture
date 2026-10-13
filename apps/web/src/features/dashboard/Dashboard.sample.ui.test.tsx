import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { blankCase } from '@/features/cases/repo';
import { DEFAULT_SETTINGS, getSpecialty, useSettings } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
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
const sampleCard = () => host!.querySelector('[data-testid="sample-card"]');
const sampleCases = async () => (await db.cases.toArray()).filter((c) => c.sample);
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
  userId = `dash-sample-${++n}`;
  await openUserDb(userId);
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

const addCases = async (count: number, over: Record<string, unknown> = {}) => {
  for (let i = 0; i < count; i++) await db.cases.put({ ...blankCase(getSpecialty('endo')), ...over });
};
const SAMPLE = { v: 1 as const, at: 1_700_000_000_000, story: 'endo' };

describe('Home: the sample case card', () => {
  it('a signed-in dentist with no case sees the card in place of the first-case card, with the before and after and both buttons', async () => {
    setup();
    await render();
    const card = sampleCard();
    expect(card).not.toBeNull();
    expect(firstCase()).toBe(false);
    const t = plain(text());
    expect(t).toContain('See a finished case in 2 minutes');
    expect(t).toContain('Open the sample case');
    expect(t).toContain('Start my own case');
    expect(t).toContain('Before');
    expect(t).toContain('After');
    // no profile specialty: a picker of the specialties that have a sample, one chosen already
    const radios = [...card!.querySelectorAll('[role="radio"]')];
    expect(radios.length).toBe(15);
    expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    // every target is at least 44 px high on a touch screen: they carry the classes that say so
    for (const b of card!.querySelectorAll('button')) expect(b.className, b.textContent ?? 'icon').toMatch(/min-h-11|pointer-coarse:h-11|pointer-coarse:size-11|h-12/);
  });

  it('a profile specialty means no picker: the card is that specialty’s sample', async () => {
    setup();
    useSession.setState({ user: { id: 'u1', mainSpecialty: 'endo', driveConnectedAt: null, driveAccountHint: null } as never });
    await render();
    expect(sampleCard()).not.toBeNull();
    expect(sampleCard()!.querySelectorAll('[role="radio"]')).toHaveLength(0);
  });

  it('is in Arabic too, and reads right to left (logical sides only)', async () => {
    await i18n.changeLanguage('ar');
    setup();
    await render();
    expect(text()).toContain('شاهد حالة مكتملة في دقيقتين');
    expect(sampleCard()!.innerHTML).not.toMatch(/(ml|mr|pl|pr|left|right)-/);
  });

  it('the welcome-back card wins: cases are coming in or live elsewhere, so no sample card', async () => {
    setup({ casesElsewhere: 9 });
    await render();
    expect(sampleCard()).toBeNull();
    expect(card('elsewhere')).not.toBeNull();
  });

  it('waits behind the quiet skeleton while Home cannot tell', async () => {
    setup({ casesElsewhere: null });
    await render();
    expect(skeleton()).not.toBeNull();
    expect(sampleCard()).toBeNull();
  });

  it('closing it is for good (remembered on the account), and the first-case card takes its place', async () => {
    setup();
    await render();
    const close = [...sampleCard()!.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Hide this card')!;
    await act(async () => close.click());
    await act(async () => new Promise((r) => setTimeout(r, 150)));
    expect(sampleCard()).toBeNull();
    expect(firstCase()).toBe(true);
    expect((await db.kv.get('sample.card.dismissed'))?.value).toBe(true);
  });

  it('a dentist with a case of their own never sees it, and the memory is written so it does not return if that case is deleted', async () => {
    await addCases(1);
    setup();
    await render(400);
    expect(sampleCard()).toBeNull();
    expect((await db.kv.get('sample.card.dismissed'))?.value).toBe(true);
    await db.cases.clear();
    await act(async () => new Promise((r) => setTimeout(r, 200)));
    expect(sampleCard()).toBeNull();
  });

  it('the sample is nobody’s work: with only a sample on the device Home still offers the card, and counts and lists nothing', async () => {
    await addCases(1, { sample: SAMPLE });
    setup();
    await render(400);
    expect(sampleCard()).not.toBeNull();
    expect(text()).not.toContain('Quick start');
    expect((await sampleCases()).length).toBe(1);
    expect((await db.kv.get('sample.card.dismissed'))?.value).toBeUndefined();
  });

  it('with real cases plus the sample, the sample is not in Recent, not the case to continue, and not in the numbers', async () => {
    await addCases(1, { sample: SAMPLE, patient: { name: 'Sample Patient', age: '', dob: '', gender: '', cc: '', fileNo: '' }, updatedAt: Date.now() + 10_000 });
    await addCases(2, { patient: { name: 'Real Patient', age: '', dob: '', gender: '', cc: '', fileNo: '' } });
    setup();
    await render(400);
    expect(text()).not.toContain('Sample Patient');
    expect(text()).toContain('Real Patient');
    const stat = [...host!.querySelectorAll('.tnum')].map((e) => e.textContent);
    expect(stat[0]).toBe('2');
  });
});
