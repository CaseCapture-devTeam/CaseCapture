import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useGlobalFeatures } from '@/features/appconfig/store';

/**
 * Every signed-in team route sits inside this. While the owner's `teams` switch is off (the default) the route does not exist for anyone:
 * the address goes back to the case list and none of the team code is fetched (the pages are lazy, and this small gate is all that is loaded).
 */
export function TeamRoute({ children }: { children: ReactNode }) {
  const on = useGlobalFeatures().teams;
  return on ? <>{children}</> : <Navigate to="/cases" replace />;
}
