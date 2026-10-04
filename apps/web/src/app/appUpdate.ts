import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';
import { useDrive } from '@/features/drive/store';

/**
 * "A new version is ready" for the installed app (a PWA keeps a saved copy of itself, so after each deploy the old copy keeps
 * showing until it is told to swap). The new copy downloads quietly; this store only remembers that it is waiting. The page is
 * NEVER reloaded by itself — the dentist taps Refresh (see UpdateBanner), so nothing they are typing is ever lost.
 * The one exception is the Home page, where nothing can be lost: there, once it is safe (no dialog or menu open, nothing being
 * typed, app in front, online, no backup running), the new version is taken by itself after a one-second notice — see "Automatic
 * update on Home" below. Phones and tablets cannot do a hard refresh, so without this they kept showing an old version.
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
  /** The app is about to take the new version by itself (Home only): the banner shows "Updating to the latest version…". */
  autoUpdating: boolean;
  /** Why the last Refresh could not finish: no internet, or something unexpected. Cleared by the next try. */
  problem: 'offline' | 'failed' | null;
  dismiss: () => void;
}

export const useAppUpdate = create<AppUpdateState>((set) => ({
  ready: false,
  dismissed: false,
  applying: false,
  autoUpdating: false,
  problem: null,
  dismiss: () => set({ dismissed: true }),
}));

/** Something reported a newer version: show the message (again, if it had been closed). */
function markReady() {
  useAppUpdate.setState({ ready: true, dismissed: false });
}

/** Never ask the server more often than this, however often the dentist switches back to the app. */
export const CHECK_THROTTLE_MS = 5 * 60 * 1000;
/** Arriving on Home asks again (so a phone that was left open finds the new version sooner), but never more often than this. */
export const HOME_CHECK_THROTTLE_MS = 60 * 1000;
/** While the app stays open, ask this often. */
export const CHECK_EVERY_MS = 30 * 60 * 1000;
/** After the "switch on" message, how long to wait for the browser to hand the page to the new version before reloading anyway. */
export const SWITCH_TIMEOUT_MS = 4000;
/** How long a version that is still downloading may take before Refresh gives up and says so. */
export const DOWNLOAD_TIMEOUT_MS = 30 * 1000;

/** The short "Updating to the latest version…" notice stays this long before the page reloads, so the reload is no surprise. */
export const AUTO_NOTICE_MS = 1000;
/** While a new version waits on Home but it is not safe yet, look again this often. */
export const AUTO_RECHECK_MS = 2000;
/** The page never reloads by itself more than once per this long (a guard against a reload loop). */
export const AUTO_RELOAD_GAP_MS = 60 * 1000;
/** sessionStorage key: when the last automatic reload happened, and whether we are still waiting to see that it worked. */
export const AUTO_RELOAD_KEY = 'cc.autoUpdate';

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

// ---------------------------------------------------------------------------------------------------------------------------
// Automatic update on Home
// ---------------------------------------------------------------------------------------------------------------------------
// Only on the Home page (path "/"), and only when it is safe. Everywhere else — Cases, Settings, the case editor, public pages —
// the banner with the Refresh button stays the only way.

/** The updater has been started (nothing automatic happens before that, e.g. in tests or where there are no service workers). */
let running = false;
/** The dentist is on the Home page right now (set by the banner from the route). */
let onHome = false;
/** An automatic update was already tried for the waiting version (cleared when nothing is waiting any more). */
let autoAttempted = false;
/** A previous automatic reload did not end the waiting: no more automatic reloads on this page, the banner stays. */
let autoBlocked = false;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let recheckTimer: ReturnType<typeof setInterval> | null = null;
let checkNow: ((minGapMs: number) => void) | null = null;
let stopWatching: (() => void) | null = null;

interface AutoRecord {
  at: number;
  /** The reload was made, and we have not yet seen the new version take over. */
  pending: boolean;
}

function readAutoRecord(): AutoRecord | null {
  try {
    const raw = window.sessionStorage.getItem(AUTO_RELOAD_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<AutoRecord>;
    return typeof v.at === 'number' ? { at: v.at, pending: v.pending === true } : null;
  } catch {
    return null;
  }
}

function writeAutoRecord(rec: AutoRecord) {
  try {
    window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify(rec));
  } catch {
    /* private mode or storage blocked: the in-memory guards still hold for this page */
  }
}

/**
 * Is it fine to reload right now? No dialog / popover / menu open, nothing typed in the field being used, the app in front,
 * online, and no Google Drive backup or restore running. (Home has none of these normally; this is the safety net.)
 */
export function isSafeToAutoUpdate(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  if (navigator.onLine === false) return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')) return false;
  const a = document.activeElement as HTMLElement | null;
  if (a && a !== document.body) {
    if (a instanceof HTMLTextAreaElement) {
      if (a.value !== '') return false;
    } else if (a instanceof HTMLInputElement) {
      const typed = !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(a.type);
      if (typed && a.value !== '') return false;
    } else if (a.isContentEditable && (a.textContent ?? '') !== '') {
      return false;
    }
  }
  const drive = useDrive.getState().status;
  if (drive === 'backing_up' || drive === 'restoring') return false;
  return true;
}

function clearAutoTimers() {
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  if (recheckTimer) clearInterval(recheckTimer);
  recheckTimer = null;
}

/** Is an automatic update still something we want to do on this page (Home, a version waiting, nothing tried yet)? */
function autoWanted(): boolean {
  if (!running || !onHome || autoAttempted || autoBlocked) return false;
  const s = useAppUpdate.getState();
  return s.ready && !s.applying;
}

/** Has it been long enough since the last automatic reload (this tab session) to do another? */
function reloadGapOpen(): boolean {
  const last = readAutoRecord();
  return !last || Date.now() - last.at >= AUTO_RELOAD_GAP_MS;
}

/** The notice has been shown for a second: make sure it is still fine, then switch the new version on (same path as Refresh). */
function fireAuto() {
  noticeTimer = null;
  if (!autoWanted() || !reloadGapOpen() || !isSafeToAutoUpdate()) {
    // Something came up (dialog opened, left Home…): cancel quietly; the re-check picks it up again when it is safe.
    useAppUpdate.setState({ autoUpdating: false });
    evaluateAuto();
    return;
  }
  autoAttempted = true;
  writeAutoRecord({ at: Date.now(), pending: true });
  void refreshApp().then(() => {
    // Could not switch (offline, failed download…): the normal banner shows the reason, and nothing else is tried by itself.
    if (useAppUpdate.getState().problem) useAppUpdate.setState({ autoUpdating: false });
  });
}

/** Decides whether to start the automatic update now, wait for a safe moment, or do nothing. Cheap; call it on any change. */
function evaluateAuto() {
  if (!autoWanted()) {
    // Left Home (or nothing waiting): stop a notice that has not turned into a reload yet, and stop the re-checks.
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    const s = useAppUpdate.getState();
    if (s.autoUpdating && !s.applying) useAppUpdate.setState({ autoUpdating: false });
    if (recheckTimer) {
      clearInterval(recheckTimer);
      recheckTimer = null;
    }
    return;
  }
  if (noticeTimer) return; // the notice is already counting down
  // Waiting for a safe moment: a light timer re-checks (a dialog closing, a field emptied…).
  if (!recheckTimer) recheckTimer = setInterval(evaluateAuto, AUTO_RECHECK_MS);
  // A reload by itself was made less than a minute ago: the banner is the only way until the minute is over.
  if (!reloadGapOpen() || !isSafeToAutoUpdate()) return;
  // The timer is set first: the state change below calls evaluateAuto again, which must see the countdown running.
  noticeTimer = setTimeout(fireAuto, AUTO_NOTICE_MS);
  useAppUpdate.setState({ autoUpdating: true });
}

/**
 * The Home page appeared (true) or was left (false). Arriving on Home also asks the server for a new version (at most once a
 * minute) and takes a waiting one by itself when it is safe. Called by the banner from the route; inert until the updater started.
 */
export function setHomeActive(active: boolean) {
  if (onHome === active) return;
  onHome = active;
  if (active) checkNow?.(HOME_CHECK_THROTTLE_MS);
  evaluateAuto();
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
 * window focused, network back, or restored from the phone's page cache), at most once per 5 minutes; when the dentist arrives on
 * Home, at most once per minute; and every 30 minutes while it stays open.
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

  const check = async (minGapMs: number = CHECK_THROTTLE_MS) => {
    if (!registration) return;
    if (navigator.onLine === false) return;
    const now = Date.now();
    if (now - lastCheck < minGapMs) return;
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
    evaluateAuto();
  };
  // An installed app resumed from the phone's page cache fires pageshow (persisted) and sometimes no visibilitychange at all.
  const onPageShow = (e: Event) => {
    if ((e as PageTransitionEvent).persisted) void check();
    evaluateAuto();
  };
  const onFocus = () => void check();
  const onOnline = () => {
    void check();
    evaluateAuto();
  };
  const onUpdateFound = () => registration && watchInstalling(registration);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  container.addEventListener?.('controllerchange', onControllerChange);
  const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);

  // Automatic update on Home: look again whenever something that decides it changes (a version became ready, Drive went idle).
  running = true;
  autoAttempted = false;
  autoBlocked = false;
  checkNow = (gap) => void check(gap);
  const unsubUpdate = useAppUpdate.subscribe((s, prev) => {
    if (prev.ready && !s.ready) autoAttempted = false;
    evaluateAuto();
  });
  const unsubDrive = useDrive.subscribe((s, prev) => {
    if (s.status !== prev.status) evaluateAuto();
  });
  stopWatching = () => {
    unsubUpdate();
    unsubDrive();
  };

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
        // After an automatic reload: if the page that came back is already on the new version nothing is waiting any more (all
        // good); if a version is STILL waiting right after the load, the reload did not work — never reload by itself again.
        const last = readAutoRecord();
        if (last?.pending) {
          if (useAppUpdate.getState().ready) autoBlocked = true;
          else writeAutoRecord({ at: last.at, pending: false });
        }
        void check();
        evaluateAuto();
      },
    } as Parameters<typeof registerSW>[0]);
  } catch {
    /* registering failed: the app simply keeps working as it is */
  }

  const stop = () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('pageshow', onPageShow);
    container.removeEventListener?.('controllerchange', onControllerChange);
    registration?.removeEventListener?.('updatefound', onUpdateFound);
    window.clearInterval(timer);
    clearAutoTimers();
    stopWatching?.();
    stopWatching = null;
    checkNow = null;
    running = false;
    onHome = false;
    autoAttempted = false;
    autoBlocked = false;
    useAppUpdate.setState({ autoUpdating: false });
    registration = undefined;
    bootWorker = null;
    applyRun = null;
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
