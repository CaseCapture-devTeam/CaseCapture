import { create } from 'zustand';

/** The "Choose a treatment" pop-up of the problems that are not tied to a tooth: which problems (their row ids) it is open for, or none. */
export const useOtherAsk = create<{ ids: string[] | null; open: (ids: readonly string[]) => void; close: () => void }>((set) => ({
  ids: null,
  open: (ids) => set({ ids: ids.length ? [...ids] : null }),
  close: () => set({ ids: null }),
}));
