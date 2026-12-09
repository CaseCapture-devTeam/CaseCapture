import { useEffect, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { isStaff } from '@casecapture/shared';
import { consoleTextLoaded, ensureConsoleText } from '@/i18n';
import { Loading } from '@/ui/Loading';
import { useSession } from './session';

/**
 * Staff-only screens (the Owner Console). The server checks the role on every call too; this just keeps everyone else out of the page. It also brings in the
 * console's words (they are not part of the app's first download, see i18n/consoleText.ts) before anything of the console is drawn.
 */
export function AdminOnly({ children }: { children: ReactNode }) {
  const role = useSession((s) => s.user?.role);
  const staff = !!role && isStaff(role);
  const [ready, setReady] = useState(consoleTextLoaded);
  useEffect(() => {
    if (!staff || ready) return;
    let live = true;
    // a words file that could not be fetched must not lock the owner out: the console then draws and fills in its words the moment they arrive
    void ensureConsoleText().then(
      () => live && setReady(true),
      () => live && setReady(true),
    );
    return () => {
      live = false;
    };
  }, [staff, ready]);
  if (!staff) return <Navigate to="/" replace />;
  return ready ? <>{children}</> : <Loading full />;
}
