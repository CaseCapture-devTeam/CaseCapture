import { useBilling } from '@/features/billing/store';
import { useSession } from '@/features/auth/session';
import { pullLibraryNow } from '@/features/library/sync';
import { pullNow as pullPrefsNow } from '@/features/prefs/sync';
import { onTeamPulse } from '@/features/team/lifecycle';

/**
 * What a moved part of the account refreshes. ONE place for it: the pulse calls it when a fingerprint moved, the live line (features/live) calls it when the
 * server says a part changed. The parts that live in the pulse's own answer (`build`, `support`, `casesElsewhere`) and the Drive beat (which compares a time) are
 * not here: the pulse applies those itself.
 */
export type RefreshablePart = 'prefs' | 'profile' | 'licence' | 'bell' | 'team';

export const REFRESHABLE_PARTS: readonly string[] = ['prefs', 'profile', 'licence', 'bell', 'team'];
export const isRefreshablePart = (part: string): part is RefreshablePart => REFRESHABLE_PARTS.includes(part);

const quiet = async (what: string, run: () => unknown): Promise<void> => {
  try {
    await Promise.resolve(run());
  } catch (e) {
    console.warn(`Pulse: could not refresh ${what}`, e instanceof Error ? e.message : e);
  }
};

/** Refresh one moved part. Never throws; resolves when the refresh ended. */
export async function refreshPart(part: RefreshablePart): Promise<void> {
  switch (part) {
    case 'prefs':
      // Preferences, the clinic logo or the library file changed on another device (or this one: a harmless extra look, never a loop).
      await Promise.all([quiet('the preferences', pullPrefsNow), quiet('the library', pullLibraryNow)]);
      return;
    case 'profile':
    case 'licence':
      await quiet('the account', () => useSession.getState().refresh());
      return;
    case 'bell':
      await quiet('the notifications', () => useBilling.getState().loadNotifications());
      return;
    case 'team':
      // A shared team case changed (a colleague wrote, the lead published, somebody joined or left): open screens reload and the lead's engine takes a pass.
      await quiet('the shared cases', onTeamPulse);
      return;
  }
}
