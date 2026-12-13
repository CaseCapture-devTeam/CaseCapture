import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Loading } from '@/ui/Loading';
import { useSession } from '@/features/auth/session';

/**
 * Lets a page that lives INSIDE the signed-in app (side menu and all) also be seen without signing in.
 * Signed out and on one of `paths`: show `publicPage` on its own instead of sending the visitor to the login screen.
 * Anything else, or anyone signed in: the normal app (`children`), so the signed-in dentist keeps the same menu and state.
 */
export function PublicWhenSignedOut({ paths, publicPage, children }: { paths: readonly string[]; publicPage: ReactNode; children: ReactNode }) {
  const status = useSession((s) => s.status);
  const { pathname } = useLocation();
  const isPublicPath = paths.includes(pathname.replace(/\/+$/, '') || '/');
  if (!isPublicPath) return <>{children}</>;
  if (status === 'booting') return <Loading full />;
  if (status === 'signedOut') return <>{publicPage}</>;
  return <>{children}</>;
}
