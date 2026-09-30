import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { can, firstAllowedPath, useAdmin } from './access';
import { NoAccess } from './ui/States';

/** `/admin` itself: the Overview for anyone who may see it, otherwise the first page their role can open. */
export function AdminHome({ children }: { children: ReactNode }) {
  const permissions = useAdmin((s) => s.me?.permissions);
  if (can(permissions, 'overview.view')) return <>{children}</>;
  const first = firstAllowedPath(permissions);
  return first && first !== '/admin' ? <Navigate to={first} replace /> : <NoAccess />;
}
