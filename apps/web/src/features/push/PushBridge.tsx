import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isPushTeamType, pushPayloadSchema, type PushNoticeType } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { reloadSupport } from '@/features/support/store';
import { onTeamPulse } from '@/features/team/lifecycle';
import { armChime, playChime } from '@/lib/chime';
import { usePush } from './store';
import { refreshAnswers } from '@/features/patientPage/retention/answers';

/** An address inside the app: one slash, never a second one (that would be another site). */
export const isAppPath = (u: unknown): u is string => typeof u === 'string' && u.startsWith('/') && !u.startsWith('//');

/** Never lets a refresh that failed (offline, a server hiccup) turn into an unhandled error: the next pulse catches up. */
const quiet = (work: () => Promise<unknown> | unknown): void => {
  try {
    void Promise.resolve(work()).catch(() => undefined);
  } catch {
    /* the next look at the server catches up */
  }
};

/**
 * What a push should refresh in the open app, per kind of notice. Every notice refreshes the bell (the caller does that); this is the rest:
 *  - team notices                       : open team screens reload and the lead's engine takes a pass (the same door the pulse uses);
 *  - a reply of our support team        : the support chat looks again (its unread count, or the new message when it is open);
 *  - payment approved, level, reward    : nothing more here: the bell's handler brings the licence card and the billing data up to date for these;
 *  - payment rejected, plan ending      : the billing data (requests, subscription) is loaded again;
 *  - a staff role given                 : the session is refreshed so the console door opens.
 */
export function refreshForPush(type: PushNoticeType): void {
  if (isPushTeamType(type)) {
    quiet(onTeamPulse);
    return;
  }
  if (type === 'support_reply') quiet(reloadSupport);
  else if (type === 'payment_rejected' || type === 'subscription_expiring') quiet(() => useBilling.getState().refresh());
  else if (type === 'team_promoted') quiet(() => useSession.getState().refresh());
}

/**
 * What the service worker (public/push-sw.js) tells an open window. Anything that does not look right is ignored.
 *  - `cc-push`            : a notification just arrived while the app is open and in front (the worker showed none): the bell refreshes at once, the screens it
 *                           concerns look again, and a short chime plays unless the dentist turned the sound off in Settings.
 *  - `cc-push-click`      : the dentist tapped a notification and this window was brought to the front: go to that place with the app's own router.
 *  - `cc-push-changed`    : the browser replaced this phone's subscription: register the new one.
 */
export function handlePushMessage(data: unknown, navigate: (to: string) => void): void {
  if (!data || typeof data !== 'object') return;
  const msg = data as { type?: unknown; payload?: unknown; url?: unknown };
  if (msg.type === 'cc-push') {
    const parsed = pushPayloadSchema.safeParse(msg.payload);
    if (!parsed.success) return;
    if (useSettings.getState().notifySound) playChime();
    quiet(() => useBilling.getState().loadNotifications());
    const type = parsed.data.type;
    // A patient answered on their page: the list at the top of Cases looks again (the lead's own devices only open it; the push carries no words about the patient).
    if (type === 'patient_answer' || type === 'patient_call' || type === 'patient_low') quiet(() => refreshAnswers());
    else if (type !== 'patient_news') refreshForPush(type);
  } else if (msg.type === 'cc-push-click') {
    if (isAppPath(msg.url)) navigate(msg.url);
  } else if (msg.type === 'cc-push-changed') {
    void usePush.getState().sync();
  }
}

/** Mounted once inside the signed-in app (it needs the router): listens for the service worker's messages and lets the chime sound after the first tap. Draws nothing. */
export function PushBridge() {
  const navigate = useNavigate();
  useEffect(() => armChime(), []);
  useEffect(() => {
    const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
    if (!sw?.addEventListener) return;
    const on = (e: MessageEvent) => handlePushMessage(e.data, (to) => void navigate(to));
    sw.addEventListener('message', on);
    return () => sw.removeEventListener('message', on);
  }, [navigate]);
  return null;
}
