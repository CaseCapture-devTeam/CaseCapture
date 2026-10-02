import { useEffect, useRef } from 'react';
import { useSession } from '@/features/auth/session';
import { inviteVisible } from './logic';
import { useReferral } from './store';

/**
 * The invite data for a chip (or a page that decides whether to make room for one). Every mounted user shares one copy in
 * the `useReferral` store: the first one to mount starts the single request (`load()` ignores a second call while one is
 * running), the answer is kept for the session, and `refresh` fetches fresh numbers (called when the dialog opens).
 * `visible` is true only when the data is loaded and the owner has invites switched on for this dentist, so a chip renders
 * nothing while loading, when it failed, or when invites are off.
 */
export function useInviteData() {
  const data = useReferral((s) => s.data);
  const state = useReferral((s) => s.state);
  const load = useReferral((s) => s.load);
  const online = useSession((s) => s.online);

  useEffect(() => {
    if (state === 'idle') void load();
  }, [state, load]);
  // Back online after a failed first load: try again once (only on the change from offline to online).
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current && (state === 'offline' || state === 'error')) void load();
    wasOnline.current = online;
  }, [online, state, load]);

  return { data, state, refresh: load, visible: state === 'ready' && inviteVisible(data) };
}
