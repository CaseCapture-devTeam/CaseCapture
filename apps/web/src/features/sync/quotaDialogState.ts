import { create } from 'zustand';

/** Why the "out of cases" dialog is showing (null = closed). Mounted once in the app root, opened from anywhere. */
export type BlockReason = 'trial_exhausted' | 'limit_reached';
export const useQuotaDialog = create<{ reason: BlockReason | null; show: (r: BlockReason) => void; hide: () => void }>((set) => ({
  reason: null,
  show: (reason) => set({ reason }),
  hide: () => set({ reason: null }),
}));
