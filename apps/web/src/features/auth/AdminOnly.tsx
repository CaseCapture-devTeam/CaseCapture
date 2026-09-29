import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useSession } from './session';

/** Owner-only screens. The server checks the role on every call too; this just keeps everyone else out of the page. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const role = useSession((s) => s.user?.role);
  return role === 'admin' ? <>{children}</> : <Navigate to="/" replace />;
}
