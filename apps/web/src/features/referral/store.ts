import { create } from 'zustand';
import type { ReferralDto } from '@casecapture/shared';
import { authedCall, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';

/** The dentist's invite data (code, reward sizes, counters), shared by every invite chip (Home, Cases, Plans) and the pop-up they open. */

export type ReferralState = 'idle' | 'loading' | 'ready' | 'error' | 'offline';

interface ReferralStore {
  data: ReferralDto | null;
  state: ReferralState;
  load: () => Promise<void>;
  reset: () => void;
}

export const referralApi = {
  get: () => authedCall<ReferralDto>('GET', '/referral'),
};

export const useReferral = create<ReferralStore>((set, get) => ({
  data: null,
  state: 'idle',
  async load() {
    if (get().state === 'loading') return;
    if (!useSession.getState().online) {
      set((s) => ({ state: s.data ? 'ready' : 'offline' }));
      return;
    }
    set((s) => ({ state: s.data ? s.state : 'loading' }));
    try {
      set({ data: await referralApi.get(), state: 'ready' });
    } catch (e) {
      set((s) => ({ state: s.data ? 'ready' : isApiError(e) && e.code === 'offline' ? 'offline' : 'error' }));
    }
  },
  reset: () => set({ data: null, state: 'idle' }),
}));
