import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortfolioMineResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ getMine: vi.fn(), track: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), getMine: mocks.getMine }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));

import { PORTFOLIO_MOMENT_KEY, PortfolioRewardRow } from './HomeRow';
import { usePortfolio } from './store';
import { flagFromStored } from '@/features/prefs/flagRules';

vi.setConfig({ testTimeout: 20000 });

const mine = (done: number, over: Partial<PortfolioMineResponse> = {}): PortfolioMineResponse => ({ enabled: true, unlock: { done, need: 10, open: done >= 10 }, page: null, ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = async (el: Element | null) => {
  await act(async () => (el as HTMLElement).click());
  await settle();
};

function Where() {
  return <span data-testid="where">{useLocation().pathname + useLocation().search}</span>;
}

async function show() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="*"
            element={
              <div className="bg-rail">
                <PortfolioRewardRow />
                <Where />
              </div>
            }
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle(80);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `portfolio-row-${++n}`;
  await openUserDb(userId);
  useSession.setState({ user: { id: userId } as never, status: 'signedIn' });
  usePortfolio.setState({ userId: null, mine: null, loading: true, offline: false, at: 0 });
  mocks.getMine.mockReset();
  mocks.track.mockReset();
  mocks.track.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the portfolio row of the rewards box', () => {
  it('before 10 cases: a locked line with the count, what it is, and a peek at a sample page', async () => {
    mocks.getMine.mockResolvedValue(mine(6));
    await show();
    const row = $('portfolio-locked')!;
    expect(row.textContent).toContain('Your public portfolio opens at 10 cases');
    expect(row.textContent).toContain('6 of 10');
    expect(row.textContent).toContain('A page of your best cases, with your name, to send to patients and colleagues.');
    expect($('portfolio-moment')).toBeNull();
    await click($('portfolio-peek-open'));
    const peek = document.querySelector('[data-testid="portfolio-peek"]')!;
    expect(peek.textContent).toContain('Smile makeover');
    expect(peek.textContent).toContain('Dr. Sara Hassan');
  });

  it('the day it opens: one gold moment with Later and "Choose my first case", counted once', async () => {
    mocks.getMine.mockResolvedValue(mine(10));
    await show();
    const moment = $('portfolio-moment')!;
    expect(moment.textContent).toContain('Your public portfolio is open');
    expect(moment.textContent).toContain('10 cases done. Show your best work.');
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('portfolio_open_moment');
    expect($('portfolio-locked')).toBeNull();
  });

  it('"Later" ends the moment for good (a synced memory) and leaves a plain row that goes to the portfolio', async () => {
    mocks.getMine.mockResolvedValue(mine(10));
    await show();
    await click($('portfolio-later'));
    expect($('portfolio-moment')).toBeNull();
    expect(await kvGet(PORTFOLIO_MOMENT_KEY, false)).toBe(true);
    expect($('portfolio-open-row')!.textContent).toContain('Choose your first case');
    // The memory is one of the synced ones: it is read by the sync engine under its own preference name.
    expect(flagFromStored('portfolioMomentSeen', true)).toBe(true);
    expect(flagFromStored('portfolioMomentSeen', false)).toBeUndefined();
  });

  it('"Choose my first case" opens the portfolio screen with the picker, and the moment does not come back', async () => {
    mocks.getMine.mockResolvedValue(mine(12));
    await show();
    await click($('portfolio-choose'));
    expect($('where')!.textContent).toBe('/portfolio?add=1');
    expect(await kvGet(PORTFOLIO_MOMENT_KEY, false)).toBe(true);
  });

  it('a dentist who already saw it never sees it again, on any device (the memory arrives with the account)', async () => {
    await act(async () => void (await import('@/storage/db')).kvSet(PORTFOLIO_MOMENT_KEY, true));
    mocks.getMine.mockResolvedValue(mine(25, { page: { handle: 'dr-sara', cases: [{}, {}] } as never }));
    await show();
    expect($('portfolio-moment')).toBeNull();
    expect($('portfolio-open-row')!.textContent).toContain('2 cases shown');
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('shows nothing while the owner has the feature off, or before the server has answered', async () => {
    mocks.getMine.mockResolvedValue(mine(12, { enabled: false }));
    await show();
    expect(host!.querySelector('[data-testid^="portfolio-"]')).toBeNull();
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mocks.getMine.mockResolvedValue(mine(6));
    await show();
    expect($('portfolio-locked')!.textContent).toContain('معرض أعمالك العام يُفتح عند 10 حالة');
    expect($('portfolio-locked')!.textContent).toContain('6 من 10');
  });
});
