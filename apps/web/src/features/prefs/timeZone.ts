import { authedCall } from '@/features/auth/api';
import { userTimeZone } from '@/lib/dates';
import { kvGet, kvSet } from '@/storage/db';

/**
 * Tells our server which time zone this dentist lives in ("Africa/Cairo", "Asia/Riyadh" …), so the dates the SERVER writes (e-mails, notices, the weekly summary)
 * name the same day the phone shows. Only a place name travels, only when it changed since the last time it was told, and a failure is simply tried again next
 * time. It never throws and never blocks anything.
 */
export const TIME_ZONE_SENT_KEY = 'timeZoneSent';

interface Sent {
  userId: string;
  timeZone: string;
}

let running: { userId: string; cleanup: () => void } | null = null;
let inFlight = false;

/** Send the zone if it is not the one the server already has for this account. Resolves when done; never rejects. */
export async function reportTimeZone(userId: string, zone: string = userTimeZone()): Promise<boolean> {
  if (inFlight) return false;
  inFlight = true;
  try {
    const sent = await kvGet<Sent | null>(TIME_ZONE_SENT_KEY, null).catch(() => null);
    if (sent && sent.userId === userId && sent.timeZone === zone) return false;
    await authedCall<unknown>('PUT', '/me/time-zone', { timeZone: zone });
    await kvSet(TIME_ZONE_SENT_KEY, { userId, timeZone: zone } satisfies Sent).catch(() => undefined);
    return true;
  } catch {
    return false;
  } finally {
    inFlight = false;
  }
}

/** Start for the signed-in dentist: tell the zone now and again whenever the app comes back to the front (a dentist who travels changes it). */
export function startTimeZoneReport(userId: string): void {
  stopTimeZoneReport();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void reportTimeZone(userId);
  };
  document.addEventListener('visibilitychange', onVisible);
  running = { userId, cleanup: () => document.removeEventListener('visibilitychange', onVisible) };
  void reportTimeZone(userId);
}

export function stopTimeZoneReport(): void {
  running?.cleanup();
  running = null;
}
