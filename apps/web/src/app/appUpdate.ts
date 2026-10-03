import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';

/**
 * "A new version is ready" for the installed app (a PWA keeps a saved copy of itself, so after each deploy the old copy keeps
 * showing until it is told to swap). The new copy downloads quietly; this store only remembers that it is waiting. The page is
 * NEVER reloaded by itself — the dentist taps Refresh (see UpdateBanner), so nothing they are typing is ever lost.
 */
interface AppUpdateState {
  /** A newer version has downloaded and is waiting to be switched on. */
  ready: boolean;
  /** The dentist closed the message; it comes back only when a later check reports a new version again. */
  dismissed: boolean;
  dismiss: () => void;
}

export const useAppUpdate = create<AppUpdateState>((set) => ({
  ready: false,
  dismissed: false,
  dismiss: () => set({ dismissed: true }),
}));

/** Something reported a waiting version: show the message (again, if it had been closed). */
function markReady() {
  useAppUpdate.setState({ ready: true, dismissed: false });
}

/** Never ask the server more often than this, however often the dentist switches back to the app. */
export const CHECK_THROTTLE_MS = 5 * 60 * 1000;
/** While the app stays open, ask this often. */
export const CHECK_EVERY_MS = 30 * 60 * 1000;

let activateNew: ((reloadPage?: boolean) => Promise<void>) | null = null;

/** Switch on the waiting version and reload onto it (the Refresh button). */
export function refreshApp(): void {
  void activateNew?.(true);
}

let stopCurrent: (() => void) | null = null;

/**
 * Registers the app's saved copy and keeps looking for a newer one: on start, when the app comes back to the front (tab shown,
 * window focused, network back), at most once per 5 minutes, and every 30 minutes while it stays open.
 * Does nothing where there are no service workers (tests, plain dev). Returns a function that stops it all.
 */
export function startAppUpdate(): () => void {
  if (stopCurrent) return stopCurrent;
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined;

  let registration: ServiceWorkerRegistration | undefined;
  let lastCheck = 0;

  const check = async () => {
    if (!registration) return;
    if (navigator.onLine === false) return;
    const now = Date.now();
    if (now - lastCheck < CHECK_THROTTLE_MS) return;
    lastCheck = now;
    try {
      await registration.update();
      // A version that was found earlier and is still waiting counts again (so a closed message returns).
      if (registration.waiting) markReady();
    } catch {
      /* offline or the server is busy: the next check tries again */
    }
  };

  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  const onFocus = () => void check();
  const onOnline = () => void check();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);

  try {
    activateNew = registerSW({
      immediate: true,
      onNeedRefresh: markReady,
      onRegisteredSW(_url, reg) {
        registration = reg;
        void check();
      },
    });
  } catch {
    /* registering failed: the app simply keeps working as it is */
  }

  const stop = () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('online', onOnline);
    window.clearInterval(timer);
    activateNew = null;
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
