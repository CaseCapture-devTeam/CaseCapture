import { create } from 'zustand';

/** Which edge of the screen the menu slides in from: the side of the control that opened it. */
export type MenuSide = 'start' | 'end';

/** The expanded navigation menu (a drawer on phones, an overlay panel on tablets and inside a case). Any screen can open it. */
export const useNavMenu = create<{
  open: boolean;
  side: MenuSide;
  /** Open the menu from the given edge (the start side unless told otherwise). */
  show: (side?: MenuSide) => void;
  hide: () => void;
  set: (open: boolean) => void;
}>((set) => ({
  open: false,
  side: 'start',
  show: (side) => set({ open: true, side: side === 'end' ? 'end' : 'start' }),
  hide: () => set({ open: false }),
  set: (open) => set({ open }),
}));
