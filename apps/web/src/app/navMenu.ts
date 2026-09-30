import { create } from 'zustand';

/** The expanded navigation menu (a drawer on phones, an overlay panel on tablets and inside a case). Any screen can open it. */
export const useNavMenu = create<{ open: boolean; show: () => void; hide: () => void; set: (open: boolean) => void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
  set: (open) => set({ open }),
}));
