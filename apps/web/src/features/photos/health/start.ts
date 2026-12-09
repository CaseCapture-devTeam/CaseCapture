import { startRepair, stopRepair } from './repair';
import { resetPhotoHealth, usePhotoHealth } from './store';

/**
 * When to look at the pictures. A check is cheap (a few one-byte reads), so it runs: shortly after the app starts (when idle), when the
 * app comes back to the front (at most once a minute), every 5 minutes while it is in front, and at once when a patient picture fails
 * to load on screen. While the device is stuck it looks again every 30 seconds and every time the app comes back to the front, so the
 * banner goes away by itself the moment the pictures can be read. Nothing here may throw into a screen.
 */

/** The first check, after the app has had a moment to draw itself. */
export const FIRST_CHECK_MS = 3000;
export const VISIBLE_GAP_MS = 60 * 1000;
export const CHECK_EVERY_MS = 5 * 60 * 1000;
export const STUCK_EVERY_MS = 30 * 1000;
/** A picture that fails to load asks for a check after this short pause (a whole grid fails at once: one check, not many). */
export const IMAGE_ERROR_DEBOUNCE_MS = 500;
/** Checks caused by pictures failing are spaced at least this far apart (a screen full of broken pictures must not run a check every second). */
export const IMAGE_ERROR_GAP_MS = 10 * 1000;

/** A patient picture on screen: an <img> (or an SVG <image>) carrying the marker that also keeps it out of support screenshots. */
const PATIENT_IMAGE = 'img[data-patient-photo], image[data-patient-photo]';

let stopCurrent: (() => void) | null = null;

const check = (reason: string) => {
  void usePhotoHealth.getState().check(reason).catch(() => undefined);
};

/** Runs `fn` when the browser is idle (or soon after, where there is no idle callback). */
function whenIdle(fn: () => void): void {
  const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === 'function') ric(fn, { timeout: 5000 });
  else fn();
}

/**
 * `opts.after`: the first check also waits for this (the app's calm start: the first Drive pass goes first, see app/calmStart.ts). Every other trigger is unchanged.
 */
export function startPhotoHealth(opts: { after?: Promise<void> } = {}): void {
  if (stopCurrent || typeof window === 'undefined' || typeof document === 'undefined') return;
  let live = true;
  startRepair();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let lastVisibleCheck = Date.now();
  let lastTimedCheck = Date.now();
  let lastErrorCheck = Number.NEGATIVE_INFINITY;
  let errorTimer: ReturnType<typeof setTimeout> | null = null;

  const first = setTimeout(() => {
    void (opts.after ?? Promise.resolve()).then(() => {
      if (live) whenIdle(() => check('start'));
    });
  }, FIRST_CHECK_MS);
  timers.add(first);

  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (usePhotoHealth.getState().state === 'stuck' || now - lastVisibleCheck >= VISIBLE_GAP_MS) {
      lastVisibleCheck = now;
      check('visible');
    }
  };
  document.addEventListener('visibilitychange', onVisible);

  const tick = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (usePhotoHealth.getState().state === 'stuck') {
      lastTimedCheck = now;
      check('stuck');
    } else if (now - lastTimedCheck >= CHECK_EVERY_MS) {
      lastTimedCheck = now;
      check('timer');
    }
  }, STUCK_EVERY_MS);

  // Image errors do not bubble, but they can be caught in the capture phase on the document: one listener for every picture on screen.
  const onImageError = (e: Event) => {
    const el = e.target;
    if (!(el instanceof Element) || !el.matches(PATIENT_IMAGE)) return;
    if (errorTimer) return;
    const wait = Math.max(IMAGE_ERROR_DEBOUNCE_MS, IMAGE_ERROR_GAP_MS - (Date.now() - lastErrorCheck));
    errorTimer = setTimeout(() => {
      errorTimer = null;
      lastErrorCheck = Date.now();
      check('image-error');
    }, wait);
  };
  document.addEventListener('error', onImageError, true);

  stopCurrent = () => {
    live = false;
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('error', onImageError, true);
    clearInterval(tick);
    for (const t of timers) clearTimeout(t);
    if (errorTimer) clearTimeout(errorTimer);
    stopRepair();
    resetPhotoHealth();
    stopCurrent = null;
  };
}

export function stopPhotoHealth(): void {
  stopCurrent?.();
}
