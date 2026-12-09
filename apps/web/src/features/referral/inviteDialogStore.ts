import { create } from 'zustand';
import { trackFeature } from '@/features/sync/caseEvents';
import { useReferral } from './store';

/**
 * Whether the "Invite a colleague" pop-up is open. It lives here (not in the chip) so that every entry point opens the SAME pop-up:
 * the chip, the Invite button of the Home box, the smart line's Invite button and the invite offers after an export, on a level-up
 * and when the cases run out. The pop-up itself is drawn by an `InviteDialogHost` (see there).
 */
export const useInviteDialog = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));

/** Open the pop-up and fetch fresh numbers (invited, joined, rewards this month). */
export function openInviteDialog(): void {
  useInviteDialog.getState().set(true);
  void trackFeature('invite_open'); // anonymous: only that the pop-up was opened
  void useReferral.getState().load();
}

/**
 * The mounted pop-up hosts, in the order they appeared. Several parts of one page can offer an invite (the chip, the box's button, a
 * line under the export), and each carries a host so the pop-up is never missing; only the FIRST one draws it, so it is never doubled.
 */
export const useInviteHosts = create<{ ids: string[] }>(() => ({ ids: [] }));

/** Register a host; the returned function removes it. The pop-up closes when the last host goes (leaving the page, invites switched off). */
export function registerInviteHost(id: string): () => void {
  useInviteHosts.setState((s) => ({ ids: [...s.ids, id] }));
  return () => {
    const ids = useInviteHosts.getState().ids.filter((x) => x !== id);
    useInviteHosts.setState({ ids });
    if (ids.length === 0) useInviteDialog.getState().set(false);
  };
}
