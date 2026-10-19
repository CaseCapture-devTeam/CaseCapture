import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { closeUserDb, db, kvSet, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { glanceKey, readGlance, writeGlance } from '@/storage/glance';
import { Dashboard } from './Dashboard';

/** Home never shows the "first case" card or an empty page to a dentist who has cases, while its first read of the cases is still going. */
const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const DB = 'casecapture_dashboard-glance';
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
  await openUserDb('dashboard-glance');
  await db.cases.clear();
  await kvSet('sample.card.dismissed', true);
  localStorage.removeItem(glanceKey(DB));
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  localStorage.removeItem(glanceKey(DB));
  useReferral.getState().reset();
});

const pause = (ms: number) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Dashboard /></MemoryRouter>));
}
/** Holds the page's first read (it counts the photos after reading the cases) until `release()`. */
function slowRead() {
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  const real = db.photos.count.bind(db.photos);
  vi.spyOn(db.photos, 'count').mockImplementation((async () => {
    await gate;
    return real();
  }) as never);
  return release;
}

describe('Home while the first read of the cases is still going', () => {
  it('shows the last known cases with a loading line (not the first-case card), then the real page', async () => {
    const mine = { ...blankCase(getSpecialty('endo')), id: 'real-1', updatedAt: 500 };
    mine.patient = { ...mine.patient, name: 'Sara Real' };
    await db.cases.add(mine);
    writeGlance(DB, [{ id: 'real-1', name: 'Sara Real', specialty: 'endo', status: 'draft', updatedAt: 500 }]);
    const release = slowRead();
    await mount();
    await pause(100);

    expect(host!.querySelector('[data-recent-last-known]')).toBeTruthy();
    expect(host!.querySelector('[data-loading-cases]')).toBeTruthy();
    expect([...host!.querySelectorAll('[data-glance-case]')].map((a) => a.getAttribute('href'))).toEqual(['/cases/real-1']);
    expect(host!.textContent).not.toContain(i18n.t('dashboard.emptyTitle'));

    await act(async () => release());
    await pause(200);
    expect(host!.querySelector('[data-recent-last-known]')).toBeNull();
    expect(host!.querySelector('[data-glance-case]')).toBeNull();
    expect(host!.textContent).toContain('Sara Real');
    expect(readGlance(DB).map((c) => c.id)).toEqual(['real-1']);
  });

  it('with no last known list it shows the quiet block, still not the first-case card', async () => {
    const release = slowRead();
    await mount();
    await pause(100);
    expect(host!.querySelector('[data-recent-last-known]')).toBeNull();
    expect(host!.textContent).not.toContain(i18n.t('dashboard.emptyTitle'));
    await act(async () => release());
  });
});
