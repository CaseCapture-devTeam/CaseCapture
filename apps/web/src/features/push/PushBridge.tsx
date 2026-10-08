import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { pushPayloadSchema } from '@casecapture/shared';
import { useBilling } from '@/features/billing/store';
import { onTeamPulse } from '@/features/team/lifecycle';
import { usePush } from './store';

/** An address inside the app: one slash, never a second one (that would be another site). */
export const isAppPath = (u: unknown): u is string => typeof u === 'string' && u.startsWith('/') && !u.startsWith('//');

/**
 * What the service worker (public/push-sw.js) tells an open window. Anything that does not look right is ignored.
 *  - `cc-push`            : a team notice just arrived while the app is open: the bell and the open team screens refresh at once (no waiting for the next look).
 *  - `cc-push-click`      : the dentist tapped a notification and this window was brought to the front: go to that place with the app's own router.
 *  - `cc-push-changed`    : the browser replaced this phone's subscription: register the new one.
 */
export function handlePushMessage(data: unknown, navigate: (to: string) => void): void {
  if (!data || typeof data !== 'object') return;
  const msg = data as { type?: unknown; payload?: unknown; url?: unknown };
  if (msg.type === 'cc-push') {
    if (!pushPayloadSchema.safeParse(msg.payload).success) return;
    void useBilling.getState().loadNotifications().catch(() => undefined);
    // The same door the pulse uses when "a shared case changed": open screens reload and the lead's engine takes a pass.
    onTeamPulse();
  } else if (msg.type === 'cc-push-click') {
    if (isAppPath(msg.url)) navigate(msg.url);
  } else if (msg.type === 'cc-push-changed') {
    void usePush.getState().sync();
  }
}

/** Mounted once inside the signed-in app (it needs the router): listens for the service worker's messages. Draws nothing. */
export function PushBridge() {
  const navigate = useNavigate();
  useEffect(() => {
    const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
    if (!sw?.addEventListener) return;
    const on = (e: MessageEvent) => handlePushMessage(e.data, (to) => void navigate(to));
    sw.addEventListener('message', on);
    return () => sw.removeEventListener('message', on);
  }, [navigate]);
  return null;
}
