import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { autoShowDecision } from './logic';

/** The story opened by itself once in this visit (a page load). Stops "Back" from bouncing the dentist into it again. */
let shownThisVisit = false;
/** For tests only. */
export function resetAutoShowForTests() {
  shownThisVisit = false;
}

/** Remember (in this dentist's own settings) that they have seen the story: it was finished, skipped, or they already work with cases. */
export function markStorySeen() {
  if (useSession.getState().status !== 'signedIn') return;
  const s = useSettings.getState();
  if (s.loaded && !s.onboarded) s.patch({ onboarded: true });
}

/**
 * Home calls this with the number of cases on the device (null while still loading). A new dentist with no cases is taken to the
 * story once; a dentist who already has cases never is (and we note that they are past it). "Back" from the story returns to Home
 * without opening it again.
 */
export function useFirstRunStory(caseCount: number | null) {
  const nav = useNavigate();
  const loaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  useEffect(() => {
    const what = autoShowDecision({ settingsLoaded: loaded, onboarded, caseCount, alreadyShownThisVisit: shownThisVisit });
    if (what === 'markSeen') markStorySeen();
    else if (what === 'show') {
      shownThisVisit = true;
      nav('/how-it-works', { replace: true, state: { welcome: true } });
    }
  }, [loaded, onboarded, caseCount, nav]);
}
