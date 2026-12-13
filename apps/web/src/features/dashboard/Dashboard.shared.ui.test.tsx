import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_GLOBAL_FEATURES, type ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, openUserDb, kvSet } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import type { SharedCaseSummary } from '@/features/team/store';
import SharedWithMe from '@/features/team/SharedWithMe';
import { plugSampleStore, resetTeamTest, setTeams, wrapStore } from '@/features/team/testKit';
import { setTeamStore } from '@/features/team/useTeam';
import { Dashboard } from './Dashboard';

/** Home's "Recent" grid: the dentist's own cases and the cases colleagues shared with them, in one list. */

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const NOW = Date.now();
const MIN = 60_000;
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  await openUserDb('dashboard-shared-test');
  await kvSet('sample.card.dismissed', true); // these tests are about the first-case card: the sample card has its own tests (Dashboard.sample.ui.test.tsx)
  await db.cases.clear();
  useSession.setState({ online: true });
  useReferral.setState({ load: vi.fn(async () => undefined), data: READY, state: 'ready' });
  setTeams(true);
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
});
afterEach(async () => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useReferral.getState().reset();
  resetTeamTest();
  useAppConfig.setState({ config: null });
  useSession.setState({ licence: null });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

const own = (id: string, name: string, minutesAgo: number): CaseRecord => ({ ...blankCase(getSpecialty('ortho')), id, patient: { ...blankCase(getSpecialty('ortho')).patient, name }, updatedAt: NOW - minutesAgo * MIN });
const sharedCase = (id: string, title: string, minutesAgo: number | null, over: Partial<SharedCaseSummary> = {}): SharedCaseSummary => ({
  id,
  title,
  titleAr: `حالة ${id}`,
  sample: false,
  lead: { userId: 'lead-1', name: 'Dr. Lead' },
  specialtyId: 'endo',
  role: 'contributor',
  stepsDone: 2,
  stepsTotal: 5,
  commentCount: 0,
  openProposals: 0,
  lastActivity: minutesAgo === null ? null : NOW - minutesAgo * MIN,
  locked: false,
  endsAt: null,
  unread: 0,
  ...over,
});

/** The sample team store, but with these shared cases (and a spy on how often the list was asked for). */
function plugList(list: SharedCaseSummary[] | (() => Promise<SharedCaseSummary[]>)) {
  const listShared = vi.fn(async () => (typeof list === 'function' ? list() : list));
  setTeamStore(wrapStore(plugSampleStore().store, { listShared }));
  return listShared;
}

async function render(ui = <Dashboard />, path = '/') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>));
  // Let the device database and the shared list answer.
  for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 40)));
}
const grid = () => host!.querySelector('[data-recent]');
/** Every card of the Recent grid, in the order they sit on the page: [kind, id/name]. */
const cards = () => [...grid()!.querySelectorAll<HTMLElement>('article')].map((a) => (a.hasAttribute('data-shared-case') ? `shared:${a.getAttribute('data-shared-case')}` : `own:${a.querySelector('h3')!.textContent}`));
const chipOf = (id: string) => host!.querySelector(`[data-shared-case="${id}"] [data-shared-with-you]`);

describe('Home: cases shared with the dentist', () => {
  it('shows own and shared cases in one grid, the most recent activity first, and the chip only on the shared ones', async () => {
    await db.cases.bulkPut([own('o1', 'Mona Adel', 30), own('o2', 'Omar Said', 600)]);
    plugList([sharedCase('s1', 'Root canal 36', 5), sharedCase('s2', 'Gum graft', 120)]);
    await render();
    expect(cards()).toEqual(['shared:s1', 'own:Mona Adel', 'shared:s2', 'own:Omar Said']);
    expect(chipOf('s1')!.textContent).toBe('Shared with you');
    expect(chipOf('s2')!.textContent).toBe('Shared with you');
    expect(grid()!.querySelectorAll('[data-shared-with-you]')).toHaveLength(2);
    // The dentist's own cards keep their actions menu; the shared card is one link, with no menu.
    expect(grid()!.querySelectorAll('article:not([data-shared-case]) button[aria-label="More"]')).toHaveLength(2);
    expect(host!.querySelector('[data-shared-case="s1"] button')).toBeNull();
  });

  it('the shared card is one link to the shared case, with the same look as in "Shared with me" (leader, role, steps)', async () => {
    await db.cases.put(own('o1', 'Mona Adel', 30));
    plugList([sharedCase('s1', 'Root canal 36', 5, { unread: 3 })]);
    await render();
    const card = host!.querySelector('[data-shared-case="s1"]')!;
    expect(card.querySelectorAll('a')).toHaveLength(1);
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/cases/shared/s1');
    expect(card.textContent).toContain('Root canal 36');
    expect(card.textContent).toContain('Led by Dr. Lead');
    expect(card.textContent).toContain('Can edit');
    expect(card.querySelector('[role="progressbar"]')).not.toBeNull();
    // The chip is over the picture's start corner; the "N new" badge is in the text below it, so they never meet.
    const chip = chipOf('s1')!;
    expect(card.querySelector('[data-shared-cover]')!.contains(chip)).toBe(true);
    expect(chip.className).toContain('start-2.5');
    expect(card.textContent).toContain('3 new');
    expect(chip.contains([...card.querySelectorAll('span')].find((s) => s.textContent === '3 new') ?? null)).toBe(false);
    // The chip comes first in the card, so a keyboard moves through the card in the order it reads (the one link is the title).
    expect(card.firstElementChild!.contains(chip)).toBe(true);
    // Not a list item: the grid is a plain grid of cards.
    expect(card.closest('li')).toBeNull();
  });

  it('keeps the limit of 8 cards across both kinds', async () => {
    await db.cases.bulkPut(Array.from({ length: 6 }, (_, i) => own(`o${i}`, `Own ${i}`, 10 + i)));
    plugList(Array.from({ length: 6 }, (_, i) => sharedCase(`s${i}`, `Shared ${i}`, 20 + i * 100)));
    await render();
    expect(cards()).toHaveLength(8);
  });

  it('a case the dentist leads is not shown twice, and a locked case is not shown at all', async () => {
    await db.cases.put(own('o1', 'Mona Adel', 30));
    plugList([sharedCase('led', 'My shared one', 1, { role: 'lead' }), sharedCase('lock', 'Locked one', 2, { locked: true }), sharedCase('s1', 'Root canal 36', 3)]);
    await render();
    expect(cards()).toEqual(['shared:s1', 'own:Mona Adel']);
    expect(host!.querySelector('[data-shared-case="led"]')).toBeNull();
    expect(host!.querySelector('[data-shared-case="lock"]')).toBeNull();
    expect(host!.textContent).not.toContain('Locked on this device');
  });

  it('a shared case with no activity yet goes last', async () => {
    await db.cases.put(own('o1', 'Mona Adel', 5000));
    plugList([sharedCase('s1', 'Quiet one', null)]);
    await render();
    expect(cards()).toEqual(['own:Mona Adel', 'shared:s1']);
  });

  it('a dentist with no cases of their own but shared ones sees them under Recent, and still gets the first-case card', async () => {
    plugList([sharedCase('s1', 'Root canal 36', 5)]);
    await render();
    expect(host!.textContent).toContain(i18n.t('dashboard.emptyTitle'));
    expect(cards()).toEqual(['shared:s1']);
    expect(grid()!.querySelector('h2')!.textContent).toBe('Recent cases');
    expect(chipOf('s1')!.textContent).toBe('Shared with you');
  });

  it('a dentist with nothing at all sees only the first-case card (no Recent)', async () => {
    plugList([]);
    await render();
    expect(host!.textContent).toContain(i18n.t('dashboard.emptyTitle'));
    expect(grid()).toBeNull();
  });

  it('with the team switch off there are no shared cards and the team store is never asked', async () => {
    setTeams(false);
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: false }, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS } } as never });
    await db.cases.put(own('o1', 'Mona Adel', 30));
    const listShared = plugList([sharedCase('s1', 'Root canal 36', 5)]);
    await render();
    expect(cards()).toEqual(['own:Mona Adel']);
    expect(host!.querySelector('[data-shared-case]')).toBeNull();
    expect(listShared).not.toHaveBeenCalled();
  });

  it('while the shared list is loading Home shows the own cases exactly as before, with no spinner; when it arrives the list re-orders', async () => {
    await db.cases.put(own('o1', 'Mona Adel', 30));
    let release!: (l: SharedCaseSummary[]) => void;
    plugList(() => new Promise<SharedCaseSummary[]>((r) => (release = r)));
    await render();
    expect(cards()).toEqual(['own:Mona Adel']);
    expect(host!.querySelector('[role="status"][aria-busy="true"]')).toBeNull();
    await act(async () => release([sharedCase('s1', 'Root canal 36', 5)]));
    expect(cards()).toEqual(['shared:s1', 'own:Mona Adel']);
  });

  it('when the shared list cannot be loaded Home still shows the own cases, with no error and no retry', async () => {
    await db.cases.put(own('o1', 'Mona Adel', 30));
    plugList(() => Promise.reject(new Error('offline')));
    await render();
    expect(cards()).toEqual(['own:Mona Adel']);
    expect(host!.textContent).not.toContain('could not be loaded');
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect([...host!.querySelectorAll('button')].some((b) => /try again/i.test(b.textContent ?? ''))).toBe(false);
  });

  it('reads in Arabic with the Arabic chip and title, and no raw keys', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await db.cases.put(own('o1', 'Mona Adel', 30));
    plugList([sharedCase('s1', 'Root canal 36', 5)]);
    await render();
    expect(chipOf('s1')!.textContent).toBe('مشاركة معك');
    expect(host!.querySelector('[data-shared-case="s1"]')!.textContent).toContain('حالة s1');
    expect(host!.textContent).not.toMatch(/\{\{|team\.|dashboard\./);
    expect(host!.querySelector('[data-shared-case="s1"]')!.outerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });

  it('opening the shared card goes to the shared case', async () => {
    plugList([sharedCase('s1', 'Root canal 36', 5)]);
    await render(
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/cases/shared/:id" element={<div>case page</div>} />
      </Routes>,
    );
    await act(async () => host!.querySelector<HTMLAnchorElement>('[data-shared-case="s1"] a')!.click());
    expect(host!.textContent).toBe('case page');
  });
});

describe('"Shared with me" tab: no chip', () => {
  it('every card there is shared, so none wears the "Shared with you" chip', async () => {
    plugList([sharedCase('s1', 'Root canal 36', 5), sharedCase('s2', 'Gum graft', 50)]);
    await render(<Routes><Route path="/cases/shared" element={<SharedWithMe />} /></Routes>, '/cases/shared');
    expect(host!.querySelectorAll('[data-shared-case]')).toHaveLength(2);
    expect(host!.querySelector('[data-shared-with-you]')).toBeNull();
    expect(host!.textContent).not.toContain('Shared with you');
    expect(host!.querySelector('[data-shared-case="s1"]')!.closest('li')).not.toBeNull();
  });
});
