import { useSession } from '@/features/auth/session';
import { clearReceipts } from './receipts';
import { useAnnouncements } from '@/features/announcements/store';
import { useReferral } from '@/features/referral/store';
import { resetBilling, useBilling } from './store';

const RETRY_EVERY_MS = 60_000;

let current: { userId: string; stop: () => void } | null = null;

/**
 * Background work for the plan features while a dentist is signed in:
 *  - send requests that were saved while offline, as soon as the internet is back (and retry every minute);
 *  - ask for notifications at start (an approval may have happened while the app was closed).
 * Safe to call again for the same dentist.
 */
export function startBilling(userId: string): void {
  if (current?.userId === userId) return;
  stopBilling();

  const online = () => navigator.onLine !== false && useSession.getState().online;
  const tick = () => {
    if (online()) void useBilling.getState().flushPending();
  };
  const onOnline = () => {
    tick();
    if (online()) void useBilling.getState().loadNotifications();
  };
  window.addEventListener('online', onOnline);
  const unsub = useSession.subscribe((s, prev) => {
    if (s.online && !prev.online) onOnline();
  });
  const timer = window.setInterval(tick, RETRY_EVERY_MS);

  current = {
    userId,
    stop() {
      window.removeEventListener('online', onOnline);
      unsub();
      window.clearInterval(timer);
    },
  };

  void useBilling.getState().loadPending().then(() => {
    tick();
    if (online()) void useBilling.getState().loadNotifications();
  });
}

export function stopBilling(): void {
  current?.stop();
  current = null;
  clearReceipts();
  resetBilling();
  useReferral.getState().reset();
  // The owner's messages belong to the dentist who was signed in; the next one loads their own saved copy.
  useAnnouncements.getState().reset();
}
