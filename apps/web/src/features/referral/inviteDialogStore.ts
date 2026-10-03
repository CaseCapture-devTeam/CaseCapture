import { create } from 'zustand';
import { useReferral } from './store';

/**
 * Whether the "Invite a colleague" pop-up is open. It lives here (not in the chip) so that every entry point opens the SAME pop-up:
 * the chip, and the Invite button of the Home box's smart line. The pop-up itself is drawn by the page's `InviteChip`.
 */
export const useInviteDialog = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));

/** Open the pop-up and fetch fresh numbers (invited, joined, rewards this month). */
export function openInviteDialog(): void {
  useInviteDialog.getState().set(true);
  void useReferral.getState().load();
}
