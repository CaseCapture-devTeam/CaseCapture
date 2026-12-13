import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/features/auth/session';
import { toast } from '@/ui/overlays';
import { INVITE_STASH_KEY, keyFromHash, readInviteStash } from '../stash';
import { SHARED_ROUTE, sharedCaseRoute } from '../links';

/**
 * Headless: mounted once for the signed-in app. It does two things and renders nothing.
 *  1. An invitation waiting in the stash (written by the teaser page before sign-up or sign-in) is accepted: the key is stored on this device, the stash is
 *     cleared and the dentist lands on the shared case. A failure is a toast; "offline" and "error" keep the stash for the next start.
 *  2. An address `/cases/shared/<id>#k=<key>` (an unlock link) stores the key and takes it out of the address bar.
 * The heavy parts are imported only when there is something to do, so the main bundle carries just this small effect.
 */
export function TeamInviteAccept() {
  const signedIn = useSession((s) => s.status === 'signedIn' && !!s.user);
  const userId = useSession((s) => s.user?.id);
  const nav = useNavigate();
  const loc = useLocation();
  const { t } = useTranslation();
  const accepting = useRef(false);
  // The effects below depend on the person who is signed in, not on these (a new `t` or `nav` must never start another attempt).
  const tRef = useRef(t);
  tRef.current = t;
  const navRef = useRef(nav);
  navRef.current = nav;

  // 1. The invitation from the stash. Tried at sign-in, and again when another tab (the e-mail verification) wrote the stash.
  useEffect(() => {
    if (!signedIn) return;
    const run = () => {
      if (accepting.current || !readInviteStash()) return;
      accepting.current = true;
      void import('./acceptCore')
        .then(async ({ acceptStashedInvite }) => {
          const out = await acceptStashedInvite();
          if (out.kind === 'joined') navRef.current(sharedCaseRoute(out.teamCaseId), { replace: true });
          else if (out.kind === 'failed') toast(tRef.current(`team.accept.${out.why}`), { tone: 'error' });
        })
        .catch(() => toast(tRef.current('team.accept.error'), { tone: 'error' }))
        .finally(() => {
          accepting.current = false;
        });
    };
    run();
    const onStorage = (e: StorageEvent) => {
      if (e.key === INVITE_STASH_KEY) run();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [signedIn, userId]);

  // 2. An unlock link: the key is read from the fragment, stored, and the fragment is removed.
  useEffect(() => {
    if (!signedIn || !loc.pathname.startsWith(`${SHARED_ROUTE}/`) || !keyFromHash(window.location.hash) || !window.location.hash.startsWith('#k=')) return;
    void import('../keys')
      .then(async ({ unlockFromFragment }) => {
        if (await unlockFromFragment()) (await import('../cache')).nudgeTeam();
      })
      .catch(() => toast(tRef.current('team.accept.error'), { tone: 'error' }));
  }, [signedIn, loc.pathname, loc.hash]);

  return null;
}
