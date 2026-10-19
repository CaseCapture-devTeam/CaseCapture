import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';
import { afterLinkPageShown } from '@/lib/bootLoader';
import { useDrive } from '@/features/drive/store';
import { isBusy } from './busy';
import { reportUpdateFailed } from '@/features/issues/reporting';
import { ownBuildId } from './buildId';
import { useEditor } from './stores';

/**
 * SILENT UPDATES. A PWA keeps a saved copy of itself, so after each deploy the old copy keeps showing until it is told to swap. Here the swap
 * is invisible: the new copy downloads quietly in the background (seconds), and once it is waiting it is switched on at a NATURAL PAUSE only,
 * so the dentist never sees a bar, a countdown or a "please refresh", and never waits:
 *   - the page goes to the background (another tab, the phone's home screen, the screen locks): the update goes in while nobody is looking;
 *   - the app comes back after being away more than 2 minutes: it goes in at once on return, before the dentist has started anything;
 *   - the dentist opens Home or the list of cases (a calm page, nothing to lose);
 *   - after 24 hours of waiting for such a pause: at the first moment when nothing can be lost (and on the next Home visit).
 * Always conditional on `isSafeToAutoUpdate`: never while typing, a finger or button is down, a dialog or menu is open, a case is saving (or failed
 * to save), an export / video / photo import / backup / share upload runs, the Google Drive backup is working, the device is offline, or on a
 * link page (/j/, /s/, /p/, /dr/: an invite key lives only in the address and a reload could lose it). Nothing is lost: the case editor saves
 * itself, and the page, the route and the scroll position are put back after the reload (see rememberPlace / takeRememberedPlace).
 *
 * Why this file does the switching itself instead of using the helper that vite-plugin-pwa hands back: that helper only works when
 * the page was opened under the previous version's service worker and the worker is still "waiting". In every other situation
 * (page opened with a hard reload or for the first time, a version another window already switched on, a failed or offline
 * download) it does nothing at all. Here the switch always ends with a reload onto the newest version, or with a reason why not.
 * `registerType: 'prompt'` stays: the waiting worker gets { type: 'SKIP_WAITING' } only at the moment chosen here.
 */
interface AppUpdateState {
  /** A newer version is waiting (downloaded, not yet switched on), or another window already switched it on and this page is old. */
  ready: boolean;
  /** When (ms since 1970) `ready` turned true; 0 while nothing waits. Decides the 24-hour fallback. */
  readySince: number;
  /** The server says it runs a newer build than this page (see noteServerBuild). */
  behind: boolean;
  /** The newer build the server reported (null when not behind). */
  serverBuild: string | null;
  /** The switch is under way. */
  applying: boolean;
  /** Why the last switch could not finish: no internet, or something unexpected. Cleared by the next try. Only the "getting the latest version" screen shows it. */
  problem: 'offline' | 'failed' | null;
  /** A part of the app that this page asked for was gone from the server (an old page after a deploy): the page is old, whatever the checks say. */
  chunkTrouble: boolean;
}

export const useAppUpdate = create<AppUpdateState>(() => ({
  ready: false,
  readySince: 0,
  behind: false,
  serverBuild: null,
  applying: false,
  problem: null,
  chunkTrouble: false,
}));

/** Something reported a newer version: remember it (and since when). The switch happens at the next natural pause. */
function markReady() {
  if (!useAppUpdate.getState().ready) useAppUpdate.setState({ ready: true, readySince: Date.now() });
}

/** Never ask the server more often than this, however often the dentist switches back to the app or moves between pages. */
export const CHECK_THROTTLE_MS = 30 * 1000;
/** A burst of events (focus + visible + online at once) starts one check, not several, even when the last one failed. */
export const CHECK_GUARD_MS = 5 * 1000;
/** While the app stays open, ask this often. */
export const CHECK_EVERY_MS = 5 * 60 * 1000;
/** When the server says "you are behind", ask at once, but about the same build never more often than this. */
export const BEHIND_CHECK_GAP_MS = 20 * 1000;
/** After the "switch on" message, how long to wait for the browser to hand the page to the new version before reloading anyway. */
export const SWITCH_TIMEOUT_MS = 4000;
/** How long a version that is still downloading may take before the switch gives up and says so. */
export const DOWNLOAD_TIMEOUT_MS = 30 * 1000;

/** Away from the app (page hidden) for longer than this: coming back is a natural pause. */
export const AWAY_PAUSE_MS = 2 * 60 * 1000;
/** After a natural pause begins (Home opened, app resumed), the update may still go in this long if it was not safe the first instant. */
export const PAUSE_WINDOW_MS = 10 * 1000;
/** The server said we are behind but no new version was found yet (the two halves of a deploy go live a minute apart): look again this many times, one gap apart. */
export const BEHIND_RETRIES = 6;
/** A version that waited this long without a natural pause goes in at the first moment when nothing can be lost. */
export const FALLBACK_MS = 24 * 60 * 60 * 1000;
/** Anything typed or pasted this recently means the dentist is in the middle of something: wait. */
export const TYPING_QUIET_MS = 5000;
/** A pointer "down" for longer than this is taken as a missed release (a drag that ended outside the window). */
export const POINTER_STALE_MS = 60 * 1000;
/** While a pause is open but it is not safe yet, look again this often. */
export const AUTO_RECHECK_MS = 1000;
/** The page never reloads by itself more than once per this long (a guard against a reload loop). */
export const AUTO_RELOAD_GAP_MS = 60 * 1000;
/** sessionStorage key: when the last automatic reload happened, and whether we are still waiting to see that it worked. */
export const AUTO_RELOAD_KEY = 'cc.autoUpdate';
/** sessionStorage key: where the dentist was when the page was reloaded for an update (page, scroll). Used once, then removed. */
export const PLACE_KEY = 'cc.updatePlace';
/** A remembered place older than this is ignored (it belongs to some other reload). */
export const PLACE_MAX_AGE_MS = 2 * 60 * 1000;

/** Pages that are never reloaded by an update: a link page keeps its key only in the address (a reload could lose it) and a visitor is not a user. */
const LINK_PAGE = /^\/(?:j|s|p|dr)(?:\/|$)/;
/** Home and the list of cases: where the dentist rests between cases. */
const CALM_PAGE = /^\/(?:cases)?\/?$/;

/** Is this address one of the link pages (/j/, /s/, /p/, /dr/)? */
export const isLinkPage = (pathname: string): boolean => LINK_PAGE.test(pathname);
/** Is this address Home or the list of cases? */
export const isCalmPage = (pathname: string): boolean => CALM_PAGE.test(pathname);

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

/** Re-reads what the browser knows and makes the state match it: `ready` only when a newer version is really waiting. */
function syncFromRegistration(reg: ServiceWorkerRegistration | undefined) {
  if (!reg) return;
  // A worker is only a NEW version when another one is already running: the very first install is "installed" for a moment before it takes over, and is not an update.
  if (reg.waiting && reg.active) {
    markReady();
    return;
  }
  if (stale || useAppUpdate.getState().applying || useAppUpdate.getState().chunkTrouble) return;
  // Nothing is waiting any more (it was replaced, or already applied).
  if (useAppUpdate.getState().ready) useAppUpdate.setState({ ready: false, readySince: 0 });
}

function markStale() {
  stale = true;
  markReady();
}

/** The worker the page is under changed. Ours (the switch) -> reload onto it. Anyone else's -> this page is old: it goes in at the next pause. */
function onControllerChange() {
  if (useAppUpdate.getState().applying) {
    reloadOnce();
    return;
  }
  // The page had no worker at all (first ever install claiming it) -> nothing new.
  if (bootWorker) markStale();
}

function watchInstalling(reg: ServiceWorkerRegistration) {
  const worker = reg.installing;
  if (!worker) return;
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' || worker.state === 'redundant') syncFromRegistration(reg);
    // A page that was not under any worker (opened with a hard reload) never gets a "waiting" version: the new one switches itself
    // on at once but does not take the page over. The page is still the old files, so it needs the reload.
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
  // A failed switch to the new version (not just no internet) is a problem worth telling.
  if (problem === 'failed') reportUpdateFailed({ online: !isOffline(), waiting: useAppUpdate.getState().ready });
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
// Where the dentist was (page + scroll), put back after the reload
// ---------------------------------------------------------------------------------------------------------------------------

interface Place {
  /** pathname + search + hash of the page the dentist was on. */
  path: string;
  /** How far the page was scrolled. */
  y: number;
  at: number;
}

/** Writes down where the dentist is, just before the page reloads for an update. Never throws. */
export function rememberPlace(): void {
  try {
    const place: Place = { path: window.location.pathname + window.location.search + window.location.hash, y: Math.max(0, Math.round(window.scrollY || 0)), at: Date.now() };
    window.sessionStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {
    /* private mode or storage blocked: the page still comes back at the same address, only the scroll is lost */
  }
}

/** The place written before the last update reload (once: it is removed), or null when there is none, it is old, or it is damaged. */
export function takeRememberedPlace(now = Date.now()): { path: string; y: number } | null {
  try {
    const raw = window.sessionStorage.getItem(PLACE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PLACE_KEY);
    const v = JSON.parse(raw) as Partial<Place>;
    if (typeof v.path !== 'string' || !v.path.startsWith('/') || typeof v.at !== 'number' || now - v.at > PLACE_MAX_AGE_MS) return null;
    return { path: v.path, y: typeof v.y === 'number' && v.y > 0 ? v.y : 0 };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Automatic, silent update
// ---------------------------------------------------------------------------------------------------------------------------

/** The updater has been started (nothing automatic happens before that, e.g. in tests or where there are no service workers). */
let running = false;
/** The page the dentist is on (set from the route); null until the app has told us. */
let currentPath: string | null = null;
/** An automatic update was already tried for the waiting version (cleared when nothing is waiting any more, or when the try failed). */
let autoAttempted = false;
/** A previous automatic reload did not end the waiting: no more automatic reloads on this page. */
let autoBlocked = false;
let recheckTimer: ReturnType<typeof setInterval> | null = null;
/** Asks the server for a new version; `force` ignores the throttle and the burst guard (used when the server says we are behind). */
let checkNow: ((minGapMs: number, force?: boolean) => void) | null = null;
let stopWatching: (() => void) | null = null;
/** When something was last typed or pasted anywhere, and since when a pointer is held down (null = not down). */
let lastTypedAt = Number.NEGATIVE_INFINITY;
let pointerDownAt: number | null = null;
/** The last build the server reported that differs from ours, and when we last checked because of it. */
let lastBehindCheck: { id: string; at: number } | null = null;
/** When the page was hidden (null while it is in front). */
let hiddenAt: number | null = null;
/** A natural pause is open until this time (ms): Home was opened, or the app came back after a long time away. */
let pauseUntil = 0;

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
 * Is it fine to reload right now? Not on a link page, no dialog / popover / menu open, nothing typed or pasted in the last 5 seconds and nothing typed
 * in the field being used, no finger or mouse button down (a drag), no long job running (export, video, photo import, reading papers, share upload,
 * backup file), no change to the open case still waiting to be saved (or failed to save), no Google Drive backup or restore running, and online.
 * `allowHidden` is for the moment the page has gone to the background: everything above still holds, only "the app is in front" is not asked.
 */
export function isSafeToAutoUpdate(opts: { allowHidden?: boolean } = {}): boolean {
  if (typeof document === 'undefined') return false;
  if (!opts.allowHidden && document.visibilityState !== 'visible') return false;
  if (navigator.onLine === false) return false;
  if (isLinkPage(window.location.pathname)) return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')) return false;
  const now = Date.now();
  if (now - lastTypedAt < TYPING_QUIET_MS) return false;
  if (pointerDownAt !== null && now - pointerDownAt < POINTER_STALE_MS) return false;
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
  if (isBusy()) return false;
  // The case editor saves a moment after each change (and a failed save is still unsaved work): never reload in that window.
  const editor = useEditor.getState();
  if (editor.c && (editor.save === 'saving' || editor.save === 'error')) return false;
  const drive = useDrive.getState().status;
  if (drive === 'backing_up' || drive === 'restoring') return false;
  return true;
}

function clearAutoTimers() {
  if (recheckTimer) clearInterval(recheckTimer);
  recheckTimer = null;
}

/** Is an automatic update still something we want to do (a version waiting, nothing tried yet, no switch under way)? */
function autoWanted(): boolean {
  if (!running || autoAttempted || autoBlocked) return false;
  const s = useAppUpdate.getState();
  return s.ready && !s.applying;
}

/** Has it been long enough since the last automatic reload (this tab session) to do another? */
function reloadGapOpen(): boolean {
  const last = readAutoRecord();
  return !last || Date.now() - last.at >= AUTO_RELOAD_GAP_MS;
}

/** Has the waiting version waited so long that it no longer needs a natural pause? */
function fallbackDue(): boolean {
  const since = useAppUpdate.getState().readySince;
  return since !== 0 && Date.now() - since >= FALLBACK_MS;
}

/** Is a natural pause open right now? (hidden, or just opened Home / the list, or just came back after a long time away) */
function pauseOpen(): boolean {
  if (document.visibilityState === 'hidden') return true;
  return Date.now() < pauseUntil;
}

/** Switch the waiting version on now (same path as the old Refresh), remembering where the dentist is. */
function fireAuto() {
  autoAttempted = true;
  writeAutoRecord({ at: Date.now(), pending: true });
  rememberPlace();
  void refreshApp().then(() => {
    // Could not switch (offline, failed download…): nothing is shown; a later pause tries again (the one-minute guard still applies).
    if (useAppUpdate.getState().problem) {
      autoAttempted = false;
      evaluateAuto();
    }
  });
}

/**
 * Decides whether to switch the new version on now. Cheap; call it on any change. A switch needs: a version waiting, a natural pause (or the
 * 24-hour fallback), the one-minute guard open and `isSafeToAutoUpdate`. While a pause is open but it is not safe yet, a light timer looks again.
 */
function evaluateAuto() {
  if (!autoWanted()) {
    if (recheckTimer) {
      clearInterval(recheckTimer);
      recheckTimer = null;
    }
    return;
  }
  const hidden = document.visibilityState === 'hidden';
  const open = pauseOpen() || fallbackDue();
  if (!open) {
    if (recheckTimer) {
      clearInterval(recheckTimer);
      recheckTimer = null;
    }
    return;
  }
  if (!recheckTimer) recheckTimer = setInterval(evaluateAuto, AUTO_RECHECK_MS);
  if (!reloadGapOpen() || !isSafeToAutoUpdate({ allowHidden: hidden })) return;
  if (recheckTimer) {
    clearInterval(recheckTimer);
    recheckTimer = null;
  }
  fireAuto();
}

/**
 * The dentist moved to another page (`path` = its address), or the app root went away (null). Every arrival asks the server for a new version (at most
 * once per CHECK_THROTTLE_MS). Arriving at Home or the list of cases is a natural pause; so is any arrival once the 24-hour fallback is due.
 */
export function setCurrentPath(path: string | null) {
  if (currentPath === path) return;
  currentPath = path;
  if (path !== null) {
    checkNow?.(CHECK_THROTTLE_MS);
    if (isCalmPage(path) || fallbackDue()) pauseUntil = Date.now() + PAUSE_WINDOW_MS;
  }
  evaluateAuto();
}

/**
 * The server tells which build it runs now (the account poll and the live line's hello pass it in). A different one means this page is behind:
 * remember it (`behind`) and look for the new version at once, ignoring the throttle, but about the same build at most every 20 seconds.
 * The same build clears it. In development (no build id) and for an empty or 'dev' answer nothing happens.
 */
export function noteServerBuild(id: string | null | undefined): void {
  const own = ownBuildId();
  if (!own) return;
  if (typeof id !== 'string' || id === '' || id === 'dev') return;
  if (id === own) {
    const s = useAppUpdate.getState();
    if (s.behind || s.serverBuild !== null) useAppUpdate.setState({ behind: false, serverBuild: null });
    return;
  }
  const s = useAppUpdate.getState();
  if (!s.behind || s.serverBuild !== id) useAppUpdate.setState({ behind: true, serverBuild: id });
  if (!checkNow) return;
  const now = Date.now();
  if (lastBehindCheck && lastBehindCheck.id === id && now - lastBehindCheck.at < BEHIND_CHECK_GAP_MS) return;
  lastBehindCheck = { id, at: now };
  checkNow(0, true);
}

/**
 * A part of the app that this (old) page asked for is gone from the server (see chunkRecovery.ts): the page is old whatever the checks say.
 * Looks for the new version at once, ignoring the throttle.
 */
export function noteChunkTrouble(): void {
  useAppUpdate.setState({ chunkTrouble: true });
  markReady();
  checkNow?.(0, true);
}

/**
 * Switch the new version on now IF nothing can be lost (the same safety rules as a natural pause, but no pause is needed): used by the
 * "getting the latest version" screen, where the page the dentist asked for could not be loaded. False = not now (look again soon).
 */
export function applyNowIfSafe(): boolean {
  if (useAppUpdate.getState().applying) return true;
  if (!running || !reloadGapOpen() || !isSafeToAutoUpdate()) return false;
  autoAttempted = true;
  writeAutoRecord({ at: Date.now(), pending: true });
  rememberPlace();
  void refreshApp().then(() => {
    if (useAppUpdate.getState().problem) autoAttempted = false;
  });
  return true;
}

/**
 * Switch on the waiting version and reload onto it. Safe to call twice: the second call joins the first. Resolves when the switch has started;
 * the page reload itself ends the page.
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
 * window focused, network back, or restored from the phone's page cache), when the dentist moves to another page, and every
 * 5 minutes while it stays open, never more than once per 30 seconds; and at once when the server says the app is behind
 * (noteServerBuild). A check that failed does not count against that limit (only a short 5-second guard stops a burst).
 * Does nothing where there are no service workers (tests, plain dev). Returns a function that stops it all.
 */
export function startAppUpdate(): () => void {
  if (stopCurrent) return stopCurrent;
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined;

  const container = navigator.serviceWorker;
  /** When the last check that got an answer finished (a failed check does not set it, so it never uses up the throttle). */
  let lastCheck = 0;
  /** When the last check started (only to keep a burst of events from firing several at once). */
  let lastStart = 0;
  /** How many follow-up looks were made for the current "behind" (reset when the version is found or we are no longer behind). */
  let behindRetries = 0;
  let behindTimer: ReturnType<typeof setTimeout> | null = null;
  reloading = false;
  stale = false;
  bootWorker = navigator.serviceWorker.controller ?? null;

  const check = async (minGapMs: number = CHECK_THROTTLE_MS, force = false) => {
    if (!registration) return;
    if (navigator.onLine === false) return;
    const now = Date.now();
    if (!force && (now - lastCheck < minGapMs || now - lastStart < CHECK_GUARD_MS)) return;
    lastStart = now;
    try {
      await registration.update();
      lastCheck = Date.now();
      syncFromRegistration(registration);
      evaluateAuto();
      // Behind, but nothing found yet: the other half of the deploy may still be going live. A few more looks, one gap apart.
      const now2 = useAppUpdate.getState();
      if (!now2.behind || now2.ready) behindRetries = 0;
      else if (behindRetries < BEHIND_RETRIES && !behindTimer) {
        behindRetries++;
        behindTimer = setTimeout(() => {
          behindTimer = null;
          // The follow-up counts as the look for this build, so the poll that reports it again right now does not look a second time.
          const id = useAppUpdate.getState().serverBuild;
          if (id) lastBehindCheck = { id, at: Date.now() };
          void check(0, true);
        }, BEHIND_CHECK_GAP_MS);
      }
    } catch {
      /* offline or the server is busy: the next check tries again */
    }
  };
  /** The app came back to the front: a long time away is a natural pause (the update goes in before anything is started). */
  const comeBack = () => {
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (away > AWAY_PAUSE_MS) pauseUntil = Date.now() + PAUSE_WINDOW_MS;
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      comeBack();
      void check();
    } else if (hiddenAt === null) {
      hiddenAt = Date.now();
    }
    evaluateAuto();
  };
  // An installed app resumed from the phone's page cache fires pageshow (persisted) and sometimes no visibilitychange at all.
  const onPageShow = (e: Event) => {
    if ((e as PageTransitionEvent).persisted) {
      comeBack();
      void check();
    }
    evaluateAuto();
  };
  const onFocus = () => void check();
  const onOnline = () => {
    void check();
    evaluateAuto();
  };
  const onUpdateFound = () => registration && watchInstalling(registration);
  // Typing and held-down pointers decide when it is safe to reload (see isSafeToAutoUpdate). Passive: they never slow the page down.
  const onTyped = () => {
    lastTypedAt = Date.now();
  };
  const onPointerDown = () => {
    pointerDownAt = Date.now();
  };
  const onPointerUp = () => {
    pointerDownAt = null;
  };
  const inputOpts = { passive: true, capture: true } as const;
  document.addEventListener('visibilitychange', onVisible);
  document.addEventListener('keydown', onTyped, inputOpts);
  document.addEventListener('input', onTyped, inputOpts);
  document.addEventListener('pointerdown', onPointerDown, inputOpts);
  document.addEventListener('pointerup', onPointerUp, inputOpts);
  document.addEventListener('pointercancel', onPointerUp, inputOpts);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  container.addEventListener?.('controllerchange', onControllerChange);
  const timer = window.setInterval(() => {
    void check();
    // The 24-hour fallback has no event of its own: this tick is what notices it.
    evaluateAuto();
  }, CHECK_EVERY_MS);

  // Automatic update: look again whenever something that decides it changes (a version became ready, Drive went idle).
  running = true;
  autoAttempted = false;
  autoBlocked = false;
  lastBehindCheck = null;
  lastTypedAt = Number.NEGATIVE_INFINITY;
  pointerDownAt = null;
  hiddenAt = document.visibilityState === 'hidden' ? Date.now() : null;
  pauseUntil = 0;
  checkNow = (gap, force) => void check(gap, force);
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

  // On a link page (a shared case, a patient page, an invitation) the offline worker waits until the page is drawn: its first install downloads the whole app
  // (about 3 MB) and would take the visitor's connection away from the page they came for. Everywhere else it registers at once.
  const register = () => {
    try {
      registerSW({
        immediate: true,
        // Waiting versions are found by sync/check below; the helper's own reload-on-takeover is turned off (it would reload every
        // window at once, losing what is being typed in the others): onControllerChange decides instead.
        onNeedRefresh: () => syncFromRegistration(registration),
        onNeedReload: () => undefined,
        onRegisteredSW(_url: string, reg: ServiceWorkerRegistration | undefined) {
          if (!reg) return;
          registration = reg;
          bootWorker = navigator.serviceWorker.controller ?? reg.active ?? null;
          reg.addEventListener?.('updatefound', onUpdateFound);
          syncFromRegistration(reg);
          // After an automatic reload: if the page that came back is already on the new version nothing is waiting any more (all
          // good); if a version is STILL waiting right after the load, the reload did not work: never reload by itself again.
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
  };
  const cancelRegister = afterLinkPageShown(register);

  const stop = () => {
    cancelRegister();
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('keydown', onTyped, inputOpts);
    document.removeEventListener('input', onTyped, inputOpts);
    document.removeEventListener('pointerdown', onPointerDown, inputOpts);
    document.removeEventListener('pointerup', onPointerUp, inputOpts);
    document.removeEventListener('pointercancel', onPointerUp, inputOpts);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('pageshow', onPageShow);
    container.removeEventListener?.('controllerchange', onControllerChange);
    registration?.removeEventListener?.('updatefound', onUpdateFound);
    window.clearInterval(timer);
    if (behindTimer) clearTimeout(behindTimer);
    clearAutoTimers();
    stopWatching?.();
    stopWatching = null;
    checkNow = null;
    running = false;
    currentPath = null;
    autoAttempted = false;
    autoBlocked = false;
    lastBehindCheck = null;
    lastTypedAt = Number.NEGATIVE_INFINITY;
    pointerDownAt = null;
    hiddenAt = null;
    pauseUntil = 0;
    useAppUpdate.setState({ behind: false, serverBuild: null, chunkTrouble: false });
    registration = undefined;
    bootWorker = null;
    applyRun = null;
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
