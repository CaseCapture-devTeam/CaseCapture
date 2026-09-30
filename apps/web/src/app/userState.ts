import { DEFAULT_SETTINGS, useEditor, useSettings, useSpecialties } from './stores';
import { useLearning } from '@/features/learning/engine';
import { purgeTrash } from '@/features/cases/repo';
import { startSync, stopSync } from '@/features/sync/engine';
import { startBilling, stopBilling } from '@/features/billing/lifecycle';
import { useSession } from '@/features/auth/session';
import { startContentRefresh, stopContentRefresh } from '@/features/content/store';

/**
 * The in-memory stores mirror ONE dentist's on-device database. Call this right after that database is open
 * (sign-in, account switch, app start) to fill them; call `resetUserState` when leaving so the next person
 * never sees the previous person's settings, logo or half-open case.
 */
export function loadUserState() {
  const ignore = (e: unknown) => console.warn('Could not load saved data', e);
  void useSettings.getState().load().catch(ignore);
  void useSpecialties.getState().load().catch(ignore);
  void useLearning.getState().load().catch(ignore);
  void purgeTrash().catch(ignore);
  // Background sync of anonymous usage (one engine per signed-in dentist).
  const userId = useSession.getState().user?.id;
  if (userId) {
    startSync(userId);
    // Plan features: send payment requests saved offline, and fetch approval / rejection notices.
    startBilling(userId);
    // The owner's published content: fetch now, then every 6 hours (a sync also triggers it when a newer version exists).
    startContentRefresh();
  }
}

export function resetUserState() {
  stopSync();
  stopBilling();
  stopContentRefresh();
  useEditor.setState({ c: null, photos: [], loading: false, missing: false, save: 'idle', savedAt: 0, past: [], future: [] });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false });
  useSpecialties.setState({ custom: [] });
  useLearning.setState({ ready: false, items: new Map(), pairs: new Map() });
}
