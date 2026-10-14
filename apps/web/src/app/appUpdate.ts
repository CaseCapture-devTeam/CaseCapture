import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';
import { useDrive } from '@/features/drive/store';
import { isBusy } from './busy';
import { useEditor } from './stores';

/**
 * "A new version is ready" for the installed app (a PWA keeps a saved copy of itself, so after each deploy the old copy keeps
 * showing until it is told to swap). The new copy downloads quietly; this store only remembers that it is waiting. The page is
 * reloaded by itself ONLY when nothing can be lost: no dialog or menu open, nothing typed or pasted in the last few seconds, no
 * finger or mouse button down, no long job running (export, photo import, reading papers, share upload, backup), no case change
 * still waiting to be saved, app in front, online, no Google Drive backup running — see "Automatic update" below. A short notice
 * comes first (one second on Home, three seconds elsewhere), so the reload is never a surprise. Otherwise the dentist taps Refresh
 * (see UpdateBanner), or "Later". Phones and tablets cannot do a hard refresh, so without this they kept showing an old version.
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
  /** The dentist tapped "Later": the message stays hidden until this time (ms since 1970), then comes back by itself. 0 = not hidden. */
  snoozedUntil: number;
  /** The server says it runs a newer build than this page (see noteServerBuild). */
  behind: boolean;
  /** The newer build the server reported (null when not behind). */
  serverBuild: string | null;
  /** The build for which "Later" was already used while behind: a build gets one "Later" only. */
  snoozedBehindFor: string | null;
  /** Refresh was tapped and the switch is under way (the button shows "Updating…"). */
  applying: boolean;
  /** The app is about to take the new version by itself: the banner shows "Updating to the latest version…". */
  autoUpdating: boolean;
  /** Why the last Refresh could not finish: no internet, or something unexpected. Cleared by the next try. */
  problem: 'offline' | 'failed' | null;
  /** "Later": hide the message for SNOOZE_MS. While behind, once per waiting version only (false = refused). */
  snooze: () => boolean;
}

/** Can the dentist still tap "Later"? Not when the server says this page is behind and the one "Later" for that build is used up. */
export function canSnooze(s: Pick<AppUpdateState, 'behind' | 'serverBuild' | 'snoozedBehindFor'>): boolean {
  return !s.behind || s.snoozedBehindFor !== s.serverBuild;
}

let snoozeTimer: ReturnType<typeof setTimeout> | null = null;

export const useAppUpdate = create<AppUpdateState>((set, get) => ({
  ready: false,
  snoozedUntil: 0,
  behind: false,
  serverBuild: null,
  snoozedBehindFor: null,
  applying: false,
  autoUpdating: false,
  problem: null,
  snooze: () => {
    const s = get();
    if (!canSnooze(s)) return false;
    set({ snoozedUntil: Date.now() + SNOOZE_MS, snoozedBehindFor: s.behind ? s.serverBuild : s.snoozedBehindFor });
    // The timer brings the message back; every check and route change below does the same, in case a phone paused the timer.
    if (snoozeTimer) clearTimeout(snoozeTimer);
    snoozeTimer = setTimeout(endSnoozeIfDue, SNOOZE_MS);
    return true;
  },
}));

/** Ends the "Later" when its time is over. Cheap; called by the timer, by every check and by every route change. */
export function endSnoozeIfDue() {
  const until = useAppUpdate.getState().snoozedUntil;
  if (until !== 0 && Date.now() >= until) clearSnooze();
}

function clearSnooze() {
  if (snoozeTimer) clearTimeout(snoozeTimer);
  snoozeTimer = null;
  if (useAppUpdate.getState().snoozedUntil !== 0) useAppUpdate.setState({ snoozedUntil: 0 });
}

/** Something reported a newer version: show the message (unless the dentist's "Later" is still running). */
function markReady() {
  endSnoozeIfDue();
  useAppUpdate.setState({ ready: true });
}

/** Never ask the server more often than this, however often the dentist switches back to the app or moves between pages. */
export const CHECK_THROTTLE_MS = 30 * 1000;
/** A burst of events (focus + visible + online at once) starts one check, not several — even when the last one failed. */
export const CHECK_GUARD_MS = 5 * 1000;
/** While the app stays open, ask this often. */
export const CHECK_EVERY_MS = 5 * 60 * 1000;
/** When the server says "you are behind", ask at once — but about the same build never more often than this. */
export const BEHIND_CHECK_GAP_MS = 20 * 1000;
/** "Later" hides the message this long, then it comes back by itself. */
export const SNOOZE_MS = 10 * 60 * 1000;
/** After the "switch on" message, how long to wait for the browser to hand the page to the new version before reloading anyway. */
export const SWITCH_TIMEOUT_MS = 4000;
/** How long a version that is still downloading may take before Refresh gives up and says so. */
export const DOWNLOAD_TIMEOUT_MS = 30 * 1000;

/** The short "Updating to the latest version…" notice stays this long on Home before the page reloads, so the reload is no surprise. */
export const AUTO_NOTICE_MS = 1000;
/** On any other page the notice stays longer: the dentist may be reading, or about to tap something. */
export const AUTO_NOTICE_ELSEWHERE_MS = 3000;
/** Anything typed or pasted this recently means the dentist is in the middle of something: wait. */
export const TYPING_QUIET_MS = 5000;
/** A pointer "down" for longer than this is taken as a missed release (a drag that ended outside the window). */
export const POINTER_STALE_MS = 60 * 1000;
/** While a new version waits but it is not safe yet, look again this often. */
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
  // Nothing is waiting any more (it was replaced, or already applied): no message, and an old "Later" does not hold back the next one.
  if (useAppUpdate.getState().ready) useAppUpdate.setState({ ready: false });
  clearSnooze();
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
// Automatic update
// ---------------------------------------------------------------------------------------------------------------------------
// On any page, but only when it is safe (see isSafeToAutoUpdate). Home is the calmest page, so it gets the shortest notice.

/** The updater has been started (nothing automatic happens before that, e.g. in tests or where there are no service workers). */
let running = false;
/** The page the dentist is on (set by the banner from the route); null until the banner has told us. */
let currentPath: string | null = null;
/** An automatic update was already tried for the waiting version (cleared when nothing is waiting any more). */
let autoAttempted = false;
/** A previous automatic reload did not end the waiting: no more automatic reloads on this page, the banner stays. */
let autoBlocked = false;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let recheckTimer: ReturnType<typeof setInterval> | null = null;
/** Asks the server for a new version; `force` ignores the throttle and the burst guard (used when the server says we are behind). */
let checkNow: ((minGapMs: number, force?: boolean) => void) | null = null;
let stopWatching: (() => void) | null = null;
/** When something was last typed or pasted anywhere, and since when a pointer is held down (null = not down). */
let lastTypedAt = Number.NEGATIVE_INFINITY;
let pointerDownAt: number | null = null;
/** The last build the server reported that differs from ours, and when we last checked because of it. */
let lastBehindCheck: { id: string; at: number } | null = null;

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
 * Is it fine to reload right now? No dialog / popover / menu open, nothing typed or pasted in the last 5 seconds and nothing typed
 * in the field being used, no finger or mouse button down (a drag), no long job running (export, photo import, reading papers,
 * share upload, backup file), no change to the open case still waiting to be saved, the app in front, online, and no Google Drive
 * backup or restore running.
 */
export function isSafeToAutoUpdate(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  if (navigator.onLine === false) return false;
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
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  if (recheckTimer) clearInterval(recheckTimer);
  recheckTimer = null;
}

/** Is an automatic update still something we want to do (a page known, a version waiting, nothing tried yet, no "Later" running)? */
function autoWanted(): boolean {
  if (!running || currentPath === null || currentPath.startsWith('/j/') || autoAttempted || autoBlocked) return false; // an invitation page is never reloaded behind the visitor's back
  const s = useAppUpdate.getState();
  // "Later" is the dentist's own word: nothing is switched on behind their back until it is over.
  return s.ready && !s.applying && s.snoozedUntil === 0;
}

/** How long the notice stays before the reload: short on Home, longer everywhere else. */
const noticeMs = () => (currentPath === '/' ? AUTO_NOTICE_MS : AUTO_NOTICE_ELSEWHERE_MS);

/** Has it been long enough since the last automatic reload (this tab session) to do another? */
function reloadGapOpen(): boolean {
  const last = readAutoRecord();
  return !last || Date.now() - last.at >= AUTO_RELOAD_GAP_MS;
}

/** The notice has been shown for its time: make sure it is still fine, then switch the new version on (same path as Refresh). */
function fireAuto() {
  noticeTimer = null;
  if (!autoWanted() || !reloadGapOpen() || !isSafeToAutoUpdate()) {
    // Something came up (dialog opened, typing started, left the page…): cancel quietly; the re-check picks it up again when it is safe.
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
    // Nothing waiting (or "Later", or no page known): stop a notice that has not turned into a reload yet, and stop the re-checks.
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
  // Waiting for a safe moment: a light timer re-checks (a dialog closing, a field emptied, typing stopped, a job over…).
  if (!recheckTimer) recheckTimer = setInterval(evaluateAuto, AUTO_RECHECK_MS);
  // A reload by itself was made less than a minute ago: the banner is the only way until the minute is over.
  if (!reloadGapOpen() || !isSafeToAutoUpdate()) return;
  // The timer is set first: the state change below calls evaluateAuto again, which must see the countdown running.
  noticeTimer = setTimeout(fireAuto, noticeMs());
  useAppUpdate.setState({ autoUpdating: true });
}

/**
 * The dentist moved to another page (`path` = its address), or the banner went away (null). Every arrival asks the server for a new
 * version (at most once per CHECK_THROTTLE_MS), brings back a message whose "Later" is over, and starts the notice again (a page
 * change always gets its own full notice). Called by the banner from the route; inert until the updater started.
 */
export function setCurrentPath(path: string | null) {
  if (currentPath === path) return;
  currentPath = path;
  if (path !== null) {
    checkNow?.(CHECK_THROTTLE_MS);
    endSnoozeIfDue();
  }
  // A notice counted down on the old page must not carry its (possibly shorter) time over to the new one.
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  evaluateAuto();
}

/** The build id of the running app: set at deploy (`VITE_BUILD_ID`); missing or 'dev' while developing. */
function ownBuildId(): string | null {
  const id = import.meta.env.VITE_BUILD_ID as string | undefined;
  return typeof id === 'string' && id !== '' && id !== 'dev' ? id : null;
}

/**
 * The server tells which build it runs now (the account poll passes it in). A different one means this page is behind: remember it
 * (`behind`) and look for the new version at once — ignoring the throttle, but about the same build at most every 20 seconds.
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
 * window focused, network back, or restored from the phone's page cache), when the dentist moves to another page, and every
 * 5 minutes while it stays open — never more than once per 30 seconds; and at once when the server says the app is behind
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
      // A version that was found earlier and is still waiting counts again (so a "Later" that ran out brings the message back).
      endSnoozeIfDue();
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
  const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);

  // Automatic update: look again whenever something that decides it changes (a version became ready, "Later" ended, Drive went idle).
  running = true;
  autoAttempted = false;
  autoBlocked = false;
  lastBehindCheck = null;
  lastTypedAt = Number.NEGATIVE_INFINITY;
  pointerDownAt = null;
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
    clearSnooze();
    useAppUpdate.setState({ autoUpdating: false, behind: false, serverBuild: null, snoozedBehindFor: null });
    registration = undefined;
    bootWorker = null;
    applyRun = null;
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
