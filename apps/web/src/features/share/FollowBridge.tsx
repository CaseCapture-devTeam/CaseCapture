import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/features/auth/session';
import { toast } from '@/ui/overlays';
import { FOLLOW_STASH_KEY, clearFollowStash, readFollowStash } from './followStash';

/**
 * Headless: mounted once for the signed-in app. A visitor who tapped "Follow this case" on a shared case page before signing up (or logging in) left the link in the
 * follow stash (./followStash.ts). Once signed in, the follow is made here: the server learns who follows which link (nothing else), the key stays on this device. The
 * heavy part is imported only when there is a stash, so the main bundle carries just this small effect. "Offline" and other trouble keep the stash for the next start; a case that
 * is gone, or one's own, clears it.
 */
export function FollowBridge() {
  const signedIn = useSession((s) => s.status === 'signedIn' && !!s.user);
  const userId = useSession((s) => s.user?.id);
  const { t } = useTranslation();
  const running = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!signedIn) return;
    const run = () => {
      const stash = readFollowStash();
      if (!stash || running.current) return;
      running.current = true;
      void import('./follow')
        .then(async ({ followCase }) => {
          const out = await followCase(stash);
          if (out.kind === 'followed') {
            clearFollowStash();
            toast(tRef.current(out.saved ? 'share.follow.toast' : 'share.follow.saveFailed'), { tone: out.saved ? 'ok' : 'error' });
          } else if (out.reason === 'gone') {
            clearFollowStash();
            toast(tRef.current('share.follow.gone'), { tone: 'error' });
          } else if (out.reason === 'own') {
            clearFollowStash();
          } else if (out.reason === 'followers_full' || out.reason === 'follows_full') {
            clearFollowStash();
            toast(tRef.current(out.reason === 'followers_full' ? 'share.follow.followersFull' : 'share.follow.followsFull'), { tone: 'error' });
          }
          // any other trouble (no connection...): the stash stays for the next start
        })
        .catch(() => undefined)
        .finally(() => {
          running.current = false;
        });
    };
    run();
    const onStorage = (e: StorageEvent) => {
      if (e.key === FOLLOW_STASH_KEY) run();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [signedIn, userId]);

  return null;
}
