import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { setCurrentPath, takeRememberedPlace } from './appUpdate';

/** How long to keep trying to put the scroll back while the page is still filling with content after the reload. */
const SCROLL_TRY_MS = 3000;

let remembered: { place: ReturnType<typeof takeRememberedPlace> } | undefined;

/** Tests only: forget the place that was read at start. */
export function resetRememberedForTests() {
  remembered = undefined;
}

/**
 * Mounted once at the app root (it draws nothing). Two jobs of the silent update:
 *  - tells the updater which page the dentist is on (Home and the list of cases are natural pauses for the switch);
 *  - after a reload for an update, puts the dentist back where they were: the same page and the same scroll position (written by rememberPlace
 *    just before the reload). The content fills in a moment after the reload, so the scroll is tried until the page is tall enough.
 */
export function ResumeAfterUpdate() {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    // Read once for the whole page life (a development double-run of this effect must not lose it).
    const place = (remembered ??= { place: takeRememberedPlace() }).place;
    if (!place) return;
    if (place.path !== window.location.pathname + window.location.search + window.location.hash) navigate(place.path, { replace: true });
    if (place.y <= 0) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const root = document.scrollingElement ?? document.documentElement;
      if (root.scrollHeight - window.innerHeight >= place.y || Date.now() - started > SCROLL_TRY_MS) {
        window.scrollTo(0, place.y);
        clearInterval(timer);
      }
    }, 100);
    return () => clearInterval(timer);
    // Once, at the start: the remembered place is used up by the first read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setCurrentPath(pathname);
    return () => setCurrentPath(null);
  }, [pathname]);

  return null;
}
