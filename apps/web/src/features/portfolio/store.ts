import { useEffect } from 'react';
import { create } from 'zustand';
import type { PortfolioMineResponse } from '@casecapture/shared';
import { kvGet, kvSet } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { getMine } from './api';

/**
 * What this dentist's portfolio looks like right now, as the server last said it: how far they are towards the unlock, and the page with its cases. Kept in the
 * device's own database too, so the screens can show the last known state offline (reading works, changes need the internet).
 */

export const PORTFOLIO_CACHE_KEY = 'portfolio.mine';
/** How long a read stays fresh before a screen that mounts asks again. */
const FRESH_MS = 60_000;

interface State {
  userId: string | null;
  mine: PortfolioMineResponse | null;
  /** True while the first answer (cache or server) has not come. */
  loading: boolean;
  /** The last read failed: the cached copy (if any) is on screen. */
  offline: boolean;
  at: number;
  set(mine: PortfolioMineResponse): void;
  refresh(force?: boolean): Promise<void>;
}

const userNow = (): string | null => useSession.getState().user?.id ?? null;

export const usePortfolio = create<State>((set, get) => ({
  userId: null,
  mine: null,
  loading: true,
  offline: false,
  at: 0,
  set(mine) {
    const userId = userNow();
    set({ mine, userId, loading: false, offline: false, at: Date.now() });
    void kvSet(PORTFOLIO_CACHE_KEY, mine).catch(() => undefined);
  },
  async refresh(force = false) {
    const userId = userNow();
    if (!userId) return;
    const s = get();
    if (s.userId !== userId) set({ userId, mine: null, loading: true, offline: false, at: 0 });
    else if (!force && get().mine && Date.now() - s.at < FRESH_MS) return;
    if (!get().mine) {
      const cached = await kvGet<PortfolioMineResponse | null>(PORTFOLIO_CACHE_KEY, null).catch(() => null);
      if (cached && userNow() === userId && !get().mine) set({ mine: cached });
    }
    try {
      const mine = await getMine();
      if (userNow() !== userId) return;
      get().set(mine);
    } catch {
      if (userNow() === userId) set({ loading: false, offline: true });
    }
  },
}));

/** Reads the portfolio state, asking the server once when a screen mounts (and again after a minute). */
export function usePortfolioStatus(): State {
  const state = usePortfolio();
  const userId = useSession((s) => s.user?.id ?? null);
  useEffect(() => {
    if (userId) void usePortfolio.getState().refresh();
  }, [userId]);
  return state;
}
