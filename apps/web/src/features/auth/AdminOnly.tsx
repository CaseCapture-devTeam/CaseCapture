import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { isStaff } from '@casecapture/shared';
import { useSession } from './session';

/** Staff-only screens (the Owner Console). The server checks the role on every call too; this just keeps everyone else out of the page. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const role = useSession((s) => s.user?.role);
  return role && isStaff(role) ? <>{children}</> : <Navigate to="/" replace />;
}
