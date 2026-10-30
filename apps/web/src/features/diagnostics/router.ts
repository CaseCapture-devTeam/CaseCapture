import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { recordEvent } from './session';
import { routePattern } from '@/features/issues/scrub';

let lastPathname = '';

function recordRouteChange(pathname: string) {
  if (pathname === lastPathname) return;
  lastPathname = pathname;
  recordEvent({ name: 'route.enter', status: 'start', screen: routePattern(pathname) });
}

/** Records route changes as journey events. Mount once, inside the router. */
export function RouteTracker() {
  const location = useLocation();
  useEffect(() => {
    recordRouteChange(location.pathname);
  }, [location.pathname]);
  return null;
}
