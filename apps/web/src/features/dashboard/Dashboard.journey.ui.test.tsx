import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { cycleMark } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { Dashboard } from './Dashboard';

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  useSession.setState({ online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
  // (The last known list of an earlier test must not stand in for the real card these tests wait for.)
  localStorage.clear();
  await openUserDb('dashboard-journey-test');
  await db.cases.clear();
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
  useAppConfig.setState({ config: null });
});

const ortho = getSpecialty('ortho');
async function addCase(over: Partial<CaseRecord> = {}) {
  const c = blankCase(ortho);
  c.id = 'case-j';
  c.patient = { ...c.patient, name: 'Mona Adel' };
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }] };
  await db.cases.put(Object.assign(c, over));
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
  for (let i = 0; i < 40 && !host.querySelector('a[href="/cases/case-j"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
}
const nextLine = () => host!.querySelector('[data-journey-next]');

describe('Home: the "continue" card and the journey', () => {
  it('says what the next step is', async () => {
    await addCase({ journey: cycleMark(undefined, 'p:0', 'Extractions', 1) });
    await render();
    expect(nextLine()!.textContent).toBe('Next: Bond upper');
  });

  it('an older case with no journey at all still shows its first planned step', async () => {
    await addCase();
    await render();
    expect(nextLine()!.textContent).toBe('Next: Extractions');
  });

  it('shows no line when the case has no steps yet', async () => {
    await addCase({ steps: {} });
    await render();
    expect(host!.querySelector('a[href="/cases/case-j"]')).not.toBeNull();
    expect(nextLine()).toBeNull();
  });

  it('shows no line when every step is done', async () => {
    let j = cycleMark(undefined, 'p:0', 'Extractions', 1);
    j = cycleMark(cycleMark(j, 'p:0', 'Bond upper', 1), 'p:1', 'Space closure', 1);
    await addCase({ journey: j });
    await render();
    expect(nextLine()).toBeNull();
  });

  it('shows no line when the owner switched the journey off', async () => {
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, journey: false }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
    await addCase();
    await render();
    expect(nextLine()).toBeNull();
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await addCase();
    await render();
    expect(nextLine()!.textContent).toBe('التالي: Extractions');
  });
});
