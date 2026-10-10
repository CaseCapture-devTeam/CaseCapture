import { PULSE_IDLE_AFTER_MS, PULSE_IDLE_MS, pulseIntervalMs, type PulseResponse } from '@casecapture/shared';
import { noteServerBuild } from '@/app/appUpdate';
import { useAppConfig } from '@/features/appconfig/store';
import { isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { onPulseDrive } from '@/features/drive/beat';
import { pullLibraryNow } from '@/features/library/sync';
import { pullNow as pullPrefsNow } from '@/features/prefs/sync';
import { onTeamPulse } from '@/features/team/lifecycle';
import { applySupportSummary } from '@/features/support/store';
import { pulseApi } from './api';
import { resetPulse, usePulse } from './store';

/**
 * The pulse: while the app is open AND visible it asks the server "did anything change?" every ~20 seconds (the owner sets the pace in the
 * console), so a change made on one device shows on the others within about that long, with no reload. The answer is a handful of fingerprints;
 * only the part whose fingerprint moved is refreshed (preferences and library, profile and licence, the notification bell).
 *
 * Quiet by design: nothing while the tab is hidden or the device offline; after 10 minutes without a touch, key or scroll only every 2 minutes
 * until the dentist is back; never two asks within 5 seconds and never two at once; a "too many requests" or a network failure doubles the wait
 * (up to 2 minutes) and the next good answer returns to the normal pace; a 401 stops it (the session layer signs the dentist out).
 */

/** Never two asks closer than this, whatever the triggers (tab shown + focus + back online arrive together). */
export const PULSE_MIN_GAP_MS = 5_000;
/** The longest wait after failures. */
export const PULSE_BACKOFF_MAX_MS = 120_000;

/** What counts as the dentist being there. `scroll` does not bubble, so it is listened for in the capture phase. */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;

let stopCurrent: (() => void) | null = null;

const now = () => Date.now();
const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

const quiet = (what: string, run: () => unknown) => {
  try {
    void Promise.resolve(run()).catch((e: unknown) => console.warn(`Pulse: could not refresh ${what}`, e instanceof Error ? e.message : e));
  } catch (e) {
    console.warn(`Pulse: could not refresh ${what}`, e instanceof Error ? e.message : e);
  }
};

/**
 * Start for the signed-in dentist (called with the other per-account engines, stopped with them). The first answer of a session only stores the
 * values (start-up already loaded everything); later answers refresh what changed. Returns the stop function.
 */
export function startPulse(userId: string): () => void {
  stopPulse();

  let stopped = false;
  /** A 401: stop for good (the session layer handles sign-out; starting again is a new sign-in). */
  let halted = false;
  let inflight = false;
  let lastStart = Number.NEGATIVE_INFINITY;
  let lastActivity = now();
  /** The current wait after failures (0 = none). */
  let failWait = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let prev: PulseResponse | null = null;

  const normalMs = () => pulseIntervalMs(useAppConfig.getState().config?.pulseEveryMs);
  const isIdle = () => now() - lastActivity >= PULSE_IDLE_AFTER_MS;
  const baseMs = () => (isIdle() ? Math.max(PULSE_IDLE_MS, normalMs()) : normalMs());
  const delayMs = () => (failWait > 0 ? Math.max(baseMs(), failWait) : baseMs());
  const canRun = () => !stopped && !halted && isVisible() && isOnline();

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = (ms: number = delayMs()) => {
    clear();
    if (stopped || halted || !isVisible()) return;
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, Math.max(0, ms));
  };

  /** Look at what the answer says changed, against the answer before. */
  const handle = (p: PulseResponse) => {
    noteServerBuild(p.build);
    // The closed chat's unread count, on/off switch and WhatsApp number come with every answer (not only when something changed).
    applySupportSummary(userId, p.support);
    usePulse.setState({ last: p, casesElsewhere: p.casesElsewhere, at: now() });
    const before = prev;
    prev = p;
    // The beat from the dentist's other device ("my Drive changed"): the first answer of a session only records it, later a new time asks for a quiet look.
    quiet('the Drive beat', () => onPulseDrive(p.drive, !before));
    if (!before) return;
    if (before.prefs !== p.prefs) {
      // Preferences, the clinic logo or the library file changed on another device (or this one: a harmless extra look, never a loop).
      quiet('the preferences', pullPrefsNow);
      quiet('the library', pullLibraryNow);
    }
    // Once, even if both moved.
    if (before.profile !== p.profile || before.licence !== p.licence) quiet('the account', () => useSession.getState().refresh());
    if (before.bell !== p.bell) quiet('the notifications', () => useBilling.getState().loadNotifications());
    // A shared team case changed (a colleague wrote, the lead published, somebody joined or left): open screens reload and the lead's engine takes a pass.
    if (before.team !== p.team) quiet('the shared cases', onTeamPulse);
  };

  async function run(): Promise<void> {
    clear();
    if (!canRun() || inflight) return;
    const wait = lastStart + PULSE_MIN_GAP_MS - now();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    inflight = true;
    lastStart = now();
    try {
      const answer = await pulseApi.get();
      if (stopped) return;
      failWait = 0;
      handle(answer);
    } catch (e) {
      if (stopped) return;
      if (isApiError(e) && e.status === 401) {
        halted = true;
        return;
      }
      // Too many requests (429), no internet, a server that is asleep, an answer that does not look right: wait twice as long, up to 2 minutes.
      failWait = Math.min(PULSE_BACKOFF_MAX_MS, (failWait || baseMs()) * 2);
    } finally {
      inflight = false;
      if (!stopped && !halted) schedule();
    }
  }

  /** Ask now (a trigger such as the tab coming back); the 5-second gap and the one-at-a-time rule still apply. */
  const ask = () => {
    if (!canRun() || inflight) return;
    void run();
  };

  const onVisibility = () => {
    if (isVisible()) ask();
    else clear();
  };
  const onBack = () => ask();
  const onOnline = () => {
    failWait = 0;
    ask();
  };
  const onActivity = () => {
    const t = now();
    const wasIdle = t - lastActivity >= PULSE_IDLE_AFTER_MS;
    lastActivity = t;
    if (!wasIdle || !canRun()) return;
    // Back after a long quiet: one look at once if the last was longer ago than the normal pace, else at the normal pace from that last look.
    if (t - lastStart > normalMs()) ask();
    else if (!inflight) schedule(lastStart + normalMs() - t);
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onBack);
  window.addEventListener('pageshow', onBack);
  window.addEventListener('online', onOnline);
  for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { capture: true, passive: true });

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clear();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onBack);
    window.removeEventListener('pageshow', onBack);
    window.removeEventListener('online', onOnline);
    for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity, { capture: true });
    resetPulse();
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;

  ask();
  return stop;
}

/** Stop the pulse (sign-out, account switch). Safe to call when it is not running. */
export function stopPulse(): void {
  stopCurrent?.();
}
