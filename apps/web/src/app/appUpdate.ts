import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';

/**
 * "A new version is ready" for the installed app (a PWA keeps a saved copy of itself, so after each deploy the old copy keeps
 * showing until it is told to swap). The new copy downloads quietly; this store only remembers that it is waiting. The page is
 * NEVER reloaded by itself — the dentist taps Refresh (see UpdateBanner), so nothing they are typing is ever lost.
 *
 * Why this file does the switching itself instead of using the helper that vite-plugin-pwa hands back: that helper only works when
 * the page was opened under the previous version's service worker and the worker is still "waiting". In every other situation
 * (page opened with a hard reload or for the first time, a version another window already switched on, a failed or offline
 * download) it does nothing at all — the dentist taps Refresh and nothing happens. Here Refresh always ends with a reload onto
 * the newest version, or with a clear message saying why it could not.
 */
interface AppUpdateState {
  /** A newer version is waiting (downloaded, not yet switched on), or another window already switched it on and this page is old. */
  ready: boolean;
  /** The dentist closed the message; it comes back only when a later check reports a new version again. */
  dismissed: boolean;
  /** Refresh was tapped and the switch is under way (the button shows "Updating…"). */
  applying: boolean;
  /** Why the last Refresh could not finish: no internet, or something unexpected. Cleared by the next try. */
  problem: 'offline' | 'failed' | null;
  dismiss: () => void;
}

export const useAppUpdate = create<AppUpdateState>((set) => ({
  ready: false,
  dismissed: false,
  applying: false,
  problem: null,
  dismiss: () => set({ dismissed: true }),
}));

/** Something reported a newer version: show the message (again, if it had been closed). */
function markReady() {
  useAppUpdate.setState({ ready: true, dismissed: false });
}

/** Never ask the server more often than this, however often the dentist switches back to the app. */
export const CHECK_THROTTLE_MS = 5 * 60 * 1000;
/** While the app stays open, ask this often. */
export const CHECK_EVERY_MS = 30 * 60 * 1000;
/** After the "switch on" message, how long to wait for the browser to hand the page to the new version before reloading anyway. */
export const SWITCH_TIMEOUT_MS = 4000;
/** How long a version that is still downloading may take before Refresh gives up and says so. */
export const DOWNLOAD_TIMEOUT_MS = 30 * 1000;

/** Indirection so tests can watch the reload (a real page reload is not available in a test environment). */
export const pageActions = {
  reload: () => window.location.reload(),
};

let registration: ServiceWorkerRegistration | undefined;
/** The version this page was opened under (the worker controlling it, or the active one when the page is not controlled yet). */
let bootWorker: ServiceWorker | null = null;
/** This page's files are older than the version now switched on (another window switched it, or it switched itself on unnoticed). */
let stale = false;
let reloading = false;
let applyRun: Promise<void> | null = null;
let stopCurrent: (() => void) | null = null;

function reloadOnce() {
  if (reloading) return;
  reloading = true;
  pageActions.reload();
}

/** Re-reads what the browser knows and makes the message match it: shown only when a newer version is really waiting. */
function syncFromRegistration(reg: ServiceWorkerRegistration | undefined) {
  if (!reg) return;
  if (reg.waiting) {
    markReady();
    return;
  }
  if (stale || useAppUpdate.getState().applying) return;
  // Nothing is waiting any more (it was replaced, or already applied): no message.
  if (useAppUpdate.getState().ready) useAppUpdate.setState({ ready: false, dismissed: false });
}

function markStale() {
  stale = true;
  markReady();
}

/** The worker the page is under changed. Ours (Refresh) -> reload onto it. Anyone else's -> this page is old: offer the reload. */
function onControllerChange() {
  if (useAppUpdate.getState().applying) {
    reloadOnce();
    return;
  }
  // The page had no worker at all (first ever install claiming it) -> nothing new, nothing to offer.
  if (bootWorker) markStale();
}

function watchInstalling(reg: ServiceWorkerRegistration) {
  const worker = reg.installing;
  if (!worker) return;
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' || worker.state === 'redundant') syncFromRegistration(reg);
    // A page that was not under any worker (opened with a hard reload) never gets a "waiting" version: the new one switches itself
    // on at once but does not take the page over. The page is still the old files, so offer the reload.
    if (worker.state === 'activated' && bootWorker && worker !== bootWorker && navigator.serviceWorker.controller !== worker) markStale();
  });
}

/** Resolves with the worker once it is downloaded and waiting; null if it failed or took too long. */
function waitUntilInstalled(worker: ServiceWorker): Promise<ServiceWorker | null> {
  return new Promise((resolve) => {
    function finish(w: ServiceWorker | null) {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      resolve(w);
    }
    function onState() {
      if (worker.state === 'installed' || worker.state === 'activating' || worker.state === 'activated') finish(worker);
      else if (worker.state === 'redundant') finish(null);
    }
    const timer = setTimeout(() => finish(null), DOWNLOAD_TIMEOUT_MS);
    worker.addEventListener('statechange', onState);
    onState();
  });
}

const isOffline = () => navigator.onLine === false;

function fail(problem: 'offline' | 'failed') {
  useAppUpdate.setState({ applying: false, problem });
}

async function applyUpdate(): Promise<void> {
  useAppUpdate.setState({ applying: true, problem: null });
  try {
    const reg = registration ?? (await navigator.serviceWorker?.getRegistration());
    let next: ServiceWorker | null = reg?.waiting ?? null;

    // Not downloaded yet (or this page is simply old and the version is already on): ask the server now. A version that is
    // already waiting needs no internet, so this step is skipped for it.
    if (!next && reg && !stale) {
      if (isOffline()) return fail('offline');
      try {
        await reg.update();
      } catch {
        return fail(isOffline() ? 'offline' : 'failed');
      }
      next = reg.waiting;
      if (!next && reg.installing) {
        next = await waitUntilInstalled(reg.installing);
        if (!next) return fail(isOffline() ? 'offline' : 'failed');
      }
    }

    if (next && next.state === 'installed') {
      // Tell the waiting version to take over; the browser then fires controllerchange (-> reload). If it never does (a window
      // that is not under any worker), reload anyway after a few seconds: the new version is on and a reload picks it up.
      setTimeout(reloadOnce, SWITCH_TIMEOUT_MS);
      try {
        next.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        reloadOnce();
      }
      return;
    }
    // Nothing left to switch on (already on, or this page is simply the old copy): a reload shows the newest.
    reloadOnce();
  } catch {
    fail('failed');
  }
}

/**
 * Switch on the waiting version and reload onto it (the Refresh button). Safe to call twice (a double tap): the second call joins
 * the first. Resolves when the switch has started; the page reload itself ends the page.
 */
export function refreshApp(): Promise<void> {
  if (!applyRun) {
    applyRun = applyUpdate().finally(() => {
      applyRun = null;
    });
  }
  return applyRun;
}

/**
 * Registers the app's saved copy and keeps looking for a newer one: on start, when the app comes back to the front (tab shown,
 * window focused, network back), at most once per 5 minutes, and every 30 minutes while it stays open.
 * Does nothing where there are no service workers (tests, plain dev). Returns a function that stops it all.
 */
export function startAppUpdate(): () => void {
  if (stopCurrent) return stopCurrent;
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined;

  const container = navigator.serviceWorker;
  let lastCheck = 0;
  reloading = false;
  stale = false;
  bootWorker = navigator.serviceWorker.controller ?? null;

  const check = async () => {
    if (!registration) return;
    if (navigator.onLine === false) return;
    const now = Date.now();
    if (now - lastCheck < CHECK_THROTTLE_MS) return;
    lastCheck = now;
    try {
      await registration.update();
      // A version that was found earlier and is still waiting counts again (so a closed message returns).
      syncFromRegistration(registration);
    } catch {
      /* offline or the server is busy: the next check tries again */
    }
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  const onFocus = () => void check();
  const onOnline = () => void check();
  const onUpdateFound = () => registration && watchInstalling(registration);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  container.addEventListener?.('controllerchange', onControllerChange);
  const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);

  try {
    registerSW({
      immediate: true,
      // Waiting versions are found by sync/check below; the helper's own reload-on-takeover is turned off (it would reload every
      // window at once, losing what is being typed in the others) — onControllerChange decides instead.
      onNeedRefresh: () => syncFromRegistration(registration),
      onNeedReload: () => undefined,
      onRegisteredSW(_url: string, reg: ServiceWorkerRegistration | undefined) {
        if (!reg) return;
        registration = reg;
        bootWorker = navigator.serviceWorker.controller ?? reg.active ?? null;
        reg.addEventListener?.('updatefound', onUpdateFound);
        syncFromRegistration(reg);
        void check();
      },
    } as Parameters<typeof registerSW>[0]);
  } catch {
    /* registering failed: the app simply keeps working as it is */
  }

  const stop = () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('online', onOnline);
    container.removeEventListener?.('controllerchange', onControllerChange);
    registration?.removeEventListener?.('updatefound', onUpdateFound);
    window.clearInterval(timer);
    registration = undefined;
    bootWorker = null;
    applyRun = null;
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
