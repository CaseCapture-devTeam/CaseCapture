import { create } from 'zustand';
import { registerSW } from 'virtual:pwa-register';
import { afterLinkPageShown, isUpdateScreenShowing, showUpdateLater, showUpdateScreen } from '@/lib/bootLoader';
import { useDrive } from '@/features/drive/store';
import { reportUpdateFailed, reportUpdateRecovered } from '@/features/issues/reporting';
import { recordEvent } from '@/features/diagnostics/buffer';
import { traceOp } from '@/features/diagnostics/criticalOps';
import { runBeforeUpdate } from './beforeUpdate';
import { busyReasons, isBusy } from './busy';
import { ownBuildId } from './buildId';
import { clearInterruptedJobs, noteInterruptedJobs } from './interruptedJobs';
import { fetchLiveBuild } from './liveBuild';
import { dropOfflineCopy } from './offlineCopy';
import { useEditor } from './stores';

/**
 * INSTANT UPDATES. A PWA keeps a saved copy of itself, so after each deploy the old copy keeps showing until it is told to swap. The owner's rule: no calm
 * moment is waited for, the newest version is on the screen as early as it can be:
 *   - WHEN THE APP OPENS, before anything is drawn (app/openUpdate.ts, called from main.tsx): the page asks `/version.json` which build is live (1.5 s at most).
 *     A different build than the one running: the full-screen "Updating to the latest version…" shows, the new version is switched on and the page reloads
 *     onto it. Offline, slow or no answer: the saved version simply opens, as it always did;
 *   - WHILE THE APP IS OPEN, the moment a newer build is published: the live line / the pulse announce it (noteServerBuild), `/version.json` confirms it
 *     (the two halves of a deploy go live a minute apart), a worker that finished downloading is noticed, and a check every 2 minutes and whenever the app
 *     comes back to the front is the safety net. Then `forceUpdate`: everything that is only in memory is put away (beforeUpdate.ts), the full-screen
 *     "Updating…" shows and the page reloads onto the new version at once, even in the middle of work. A long job that this cuts off (a video, an export) is written
 *     down (interruptedJobs.ts) so that the page that comes back can say so;
 *   - LINK PAGES (/j/, /s/, /p/, /e/, /dr/) are never reloaded: their key lives only in the address, and a visitor is not a user. A newer version waits there and
 *     is applied the next time the app is opened.
 * Nothing is lost: the case editor saves itself (and is saved once more just before the switch), and the page, the route and the scroll position are put back
 * after the reload (rememberPlace / takeRememberedPlace).
 *
 * IT MUST REALLY ARRIVE (the fix of 2026-10-20, see docs/update-fix-2026-10-20.md). The ring used to come and the OLD app came back: the reload happened while the
 * old offline worker was still in charge, it answered with its old saved copy, and the tab then gave up on that build for good. Now:
 *   - the offline worker answers the app's page and its fixed-name files from the NETWORK first (public/shell-sw.js), so a reload while online shows what the
 *     server has, whichever worker is in charge;
 *   - the switch waits until the new worker has really taken over (or 15 s on a slow phone) before reloading; when the browser finds no new worker although
 *     a newer build is live, the old offline copy is dropped and the page loads straight from the network (the HARD RECOVERY, what Ctrl+Shift+R does);
 *   - the page that comes back CHECKS itself (verifyAfterUpdate, before anything is drawn): it notes on this device (localStorage, so it survives the
 *     reload and a closed app) which build it was going to and which build it came from. Still the old build -> the hard recovery, once per target build.
 *     Still old after that (no internet, the server not fully live yet) -> "Could not update now, will try again" and a later try, at most every 30 s and
 *     slower each time (30 s, 1, 2, 4, 8, 10 minutes), when the app opens, comes back to the front, the network returns or the server announces the build;
 *   - the "Updating…" ring stays on through the reload until the checked new build runs (index.html shows it again on the page that comes back).
 *
 * Why this file does the switching itself instead of using the helper that vite-plugin-pwa hands back: that helper only works when
 * the page was opened under the previous version's service worker and the worker is still "waiting". In every other situation
 * (page opened with a hard reload or for the first time, a version another window already switched on, a failed or offline
 * download) it does nothing at all. Here the switch always ends with a reload onto the newest version, or with a reason why not.
 * `registerType: 'prompt'` stays: the waiting worker gets { type: 'SKIP_WAITING' } only at the moment chosen here.
 */
interface AppUpdateState {
  /** A newer version is known: waiting (downloaded, not yet switched on), another window already switched it on and this page is old, the server runs another build, or a part of the app is gone. */
  ready: boolean;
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
  behind: false,
  serverBuild: null,
  applying: false,
  problem: null,
  chunkTrouble: false,
}));

/** Something reported a newer version: remember it. */
function markReady() {
  if (!useAppUpdate.getState().ready) useAppUpdate.setState({ ready: true });
}

/** Never ask the server more often than this, however often the dentist switches back to the app or moves between pages. */
export const CHECK_THROTTLE_MS = 30 * 1000;
/** A burst of events (focus + visible + online at once) starts one check, not several, even when the last one failed. */
export const CHECK_GUARD_MS = 5 * 1000;
/** While the app stays open and in front, ask this often (the live line is the fast way; this is the safety net). */
export const CHECK_EVERY_MS = 2 * 60 * 1000;
/** When the server says "you are behind", ask at once, but about the same build never more often than this. */
export const BEHIND_CHECK_GAP_MS = 20 * 1000;
/** After the "switch on" message, how long to wait for the browser to hand the page to the new version before reloading anyway (a slow phone needs seconds to start the new worker). */
export const SWITCH_TIMEOUT_MS = 15 * 1000;
/** How long a version that is still downloading may take before the page is reloaded anyway (the page then comes from the network; the download goes on by itself). */
export const DOWNLOAD_TIMEOUT_MS = 20 * 1000;
/** The server said we are behind but the new files are not live yet (the two halves of a deploy go live a minute apart): look again this many times, one gap apart. */
export const BEHIND_RETRIES = 9;
/** Anything typed or pasted this recently means the dentist is in the middle of something (only `isSafeToAutoUpdate` asks; the forced update does not). */
const TYPING_QUIET_MS = 5000;
/** A pointer "down" for longer than this is taken as a missed release (a drag that ended outside the window). */
const POINTER_STALE_MS = 60 * 1000;
/** Tries for the same build are never closer than this (no reload loop, whatever happens)... */
export const MIN_RETRY_GAP_MS = 30 * 1000;
/** ...and each try waits twice as long as the one before, up to this. */
export const MAX_RETRY_GAP_MS = 10 * 60 * 1000;
/** After the reload was started, how long the page may still be alive before the update counts as failed (the screen then goes away). A slow phone's reload can take a while. */
export const RELOAD_WATCHDOG_MS = 30 * 1000;
/** localStorage key: the update that is under way on this device (see UpdateTarget). Kept in localStorage so it survives the reload, a closed app and a new tab. */
export const TARGET_KEY = 'cc.updateTarget';
/** A note older than this is forgotten (it belongs to some other time). */
const TARGET_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** How long to wait before the try after try number `attempts` for the same build: 30 s, 1, 2, 4, 8, then every 10 minutes. */
export function retryGap(attempts: number): number {
  return Math.min(MAX_RETRY_GAP_MS, MIN_RETRY_GAP_MS * 2 ** Math.max(0, Math.min(10, attempts - 1)));
}
/** sessionStorage key: where the dentist was when the page was reloaded for an update (page, scroll). Used once, then removed. */
export const PLACE_KEY = 'cc.updatePlace';
/** A remembered place older than this is ignored (it belongs to some other reload). */
const PLACE_MAX_AGE_MS = 2 * 60 * 1000;

/** Pages that are never reloaded by an update: a link page keeps its key only in the address (a reload could lose it) and a visitor is not a user. */
const LINK_PAGE = /^\/(?:j|s|p|e|dr)(?:\/|$)/;

/** Is this address one of the link pages (/j/, /s/, /p/, /e/, /dr/)? */
export const isLinkPage = (pathname: string): boolean => LINK_PAGE.test(pathname);

/**
 * Is this page shown INSIDE a frame of another page (another company's system shows the "link for another app" this way)? A framed page never reloads itself for an update, a repair or a
 * stale copy: it has nobody to ask, the outer page may be in the middle of something, and a reload of a frame on a slow phone is what showed a blank box. A newer version is picked up the
 * next time the app is opened on its own.
 */
export function isFramed(): boolean {
  return typeof window !== 'undefined' && pageActions.framed();
}

/** This page must not reload by itself: a link page (its key lives only in the address) or any frame. */
export const cannotSelfReload = (): boolean => typeof window !== 'undefined' && (isFramed() || isLinkPage(window.location.pathname));

/** Indirection so tests can watch the reload (a real page reload is not available in a test environment). */
export const pageActions = {
  reload: () => window.location.reload(),
  /** Is this page inside a frame of another page? (A read of the top window that is refused across sites also means yes.) */
  framed: (): boolean => {
    try {
      return window.top !== window.self;
    } catch {
      return true;
    }
  },
};

let registration: ServiceWorkerRegistration | undefined;
/** The version this page was opened under (the worker controlling it, or the active one when the page is not controlled yet). */
let bootWorker: ServiceWorker | null = null;
/** This page's files are older than the version now switched on (another window switched it, or it switched itself on unnoticed). */
let stale = false;
let reloading = false;
/** A waiting worker was switched on only to bring the offline copy up to date (this page already is that build): its takeover is not news. */
let quietSwitch = false;
let applyRun: Promise<void> | null = null;
let stopCurrent: (() => void) | null = null;

function reloadOnce() {
  if (reloading || isFramed()) return;
  reloading = true;
  pageActions.reload();
}

/** Re-reads what the browser knows and makes the state match it: `ready` only when a newer version is really waiting. */
function syncFromRegistration(reg: ServiceWorkerRegistration | undefined) {
  if (!reg) return;
  // A worker is only a NEW version when another one is already running: the very first install is "installed" for a moment before it takes over, and is not an update.
  if (reg.waiting && reg.active) {
    markReady();
    forceIfWaiting();
    return;
  }
  if (stale || useAppUpdate.getState().applying || useAppUpdate.getState().chunkTrouble || useAppUpdate.getState().behind) return;
  // Nothing is waiting any more (it was replaced, or already applied).
  if (useAppUpdate.getState().ready) useAppUpdate.setState({ ready: false });
}

function markStale() {
  stale = true;
  markReady();
  forceIfWaiting();
}

/** The worker the page is under changed. Ours (the switch) -> reload onto it. Anyone else's -> this page is old: it is forced onto the new version at once. */
function onControllerChange() {
  if (useAppUpdate.getState().applying) {
    reloadOnce();
    return;
  }
  if (quietSwitch) {
    quietSwitch = false;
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
}

/**
 * Tells the waiting worker to take over and resolves once it has (the page is handed to it, or it reports "activated"), or after SWITCH_TIMEOUT_MS, or when it
 * is gone. Either way the caller reloads: the page comes from the network first (public/shell-sw.js), and the page that comes back checks itself.
 */
function switchOn(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const container = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    function finish() {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      container?.removeEventListener?.('controllerchange', finish);
      resolve();
    }
    function onState() {
      if (worker.state === 'activated' || worker.state === 'redundant') finish();
    }
    const timer = setTimeout(finish, SWITCH_TIMEOUT_MS);
    worker.addEventListener('statechange', onState);
    container?.addEventListener?.('controllerchange', finish);
    try {
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      finish();
    }
  });
}

/** This page already is the live build, but a newer worker waits (the page came from the network first): switch it on quietly, so the offline copy is current too. No reload. */
function switchOnQuietly() {
  const w = registration?.waiting;
  if (!w || !registration?.active) return;
  quietSwitch = true;
  try {
    w.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    quietSwitch = false;
  }
}

/**
 * THE HARD RECOVERY: drop the offline worker and every saved file (only Cache Storage: never the cases, the settings or anything else of the dentist), then
 * load the page again, now from the network. What a hard reload (Ctrl+Shift+R) does, done for the dentist. Counted as an issue report (features/issues), so
 * the owner can see how often it was needed.
 */
async function hardRecover(why: 'no_worker' | 'still_old'): Promise<void> {
  if (reloading || cannotSelfReload()) return;
  recordEvent({ name: 'app.update.hard_recover', status: 'error', detail: why });
  const rec = readTarget();
  if (rec) writeTarget({ ...rec, hard: true, verify: true });
  try {
    await Promise.race([reportUpdateRecovered({ why, attempts: rec?.attempts ?? 1 }), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    /* a report that cannot be written does not stop the recovery */
  }
  reloading = true;
  await dropOfflineCopy();
  pageActions.reload();
}

async function applyUpdate(target: string | null): Promise<void> {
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
        if (!next && isOffline()) return fail('offline');
        // Still downloading after a while (a slow phone) or the download broke: reload anyway. The page comes from the network first, the download goes on by
        // itself, and the page that comes back checks that it is the new build.
        if (!next) return reloadOnce();
      }
      if (!next) {
        // No new worker, although the server says a newer build is live: a plain reload would let an old worker show its old copy again. Drop it.
        const own = ownBuildId();
        if (target && own && target !== own) return hardRecover('no_worker');
      }
    }

    if (next && next.state === 'installed') {
      // Tell the waiting version to take over and wait until it has (or a while, on a slow phone), then reload.
      await switchOn(next);
      reloadOnce();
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
// Typing / pointer watch (only for isSafeToAutoUpdate, which other self-repairs still ask)
// ---------------------------------------------------------------------------------------------------------------------------

/** The updater has been started (nothing automatic happens before that, e.g. in tests or where there are no service workers). */
let running = false;
/** The page the dentist is on (set from the route); null until the app has told us. */
let currentPath: string | null = null;
/** Asks the server for a new version; `force` ignores the throttle and the burst guard. */
let checkNow: ((minGapMs: number, force?: boolean) => void) | null = null;
/** When something was last typed or pasted anywhere, and since when a pointer is held down (null = not down). */
let lastTypedAt = Number.NEGATIVE_INFINITY;
let pointerDownAt: number | null = null;
/** The last build the server reported that differs from ours, and when we last checked because of it. */
let lastBehindCheck: { id: string; at: number } | null = null;
let behindTimer: ReturnType<typeof setTimeout> | null = null;
let behindRetries = 0;

/**
 * Is it fine to reload by ITSELF right now, with nothing to lose? Not on a link page, no dialog / popover / menu open, nothing typed or pasted in the last
 * 5 seconds and nothing typed in the field being used, no finger or mouse button down (a drag), no long job running (export, video, photo import, reading
 * papers, share upload, backup file), no change to the open case still waiting to be saved (or failed to save), no Google Drive backup or restore running, and
 * online. The forced update does NOT ask this (the owner's rule: no waiting); the picture self-repair (features/photos/health) still does.
 * `allowHidden` is for the moment the page has gone to the background: everything above still holds, only "the app is in front" is not asked.
 */
export function isSafeToAutoUpdate(opts: { allowHidden?: boolean } = {}): boolean {
  if (typeof document === 'undefined') return false;
  if (!opts.allowHidden && document.visibilityState !== 'visible') return false;
  if (navigator.onLine === false) return false;
  if (cannotSelfReload()) return false;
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

// ---------------------------------------------------------------------------------------------------------------------------
// The forced update
// ---------------------------------------------------------------------------------------------------------------------------

/** Why an update is being forced: the app was just opened, the live line / pulse / a check says a newer build is out, a downloaded version is waiting, or a part of the app is gone. */
export type ForceReason = 'open' | 'live' | 'poll' | 'waiting' | 'chunk';
/** `forceUpdate` only ever returns when the page did NOT reload: `skipped` = it was not tried (link page, loop guard, nothing newer), `failed` = it was tried and could not finish. */
export type ForceOutcome = 'skipped' | 'failed';

/**
 * The update under way on this device (localStorage, TARGET_KEY): which build it is for, which build the page was on when it started, how many tries, whether the
 * hard recovery was already done for this build, when the next try may start, and whether the page that comes back still has to check itself.
 */
export interface UpdateTarget {
  /** The build the update is for ('unknown' when not known). */
  target: string;
  /** The page's own build when the update started (null when not known: then the page that comes back cannot tell, and does not try). */
  from: string | null;
  /** When the last try started. */
  at: number;
  /** Tries for this build so far (each normal try and the hard recovery count). */
  attempts: number;
  /** The hard recovery was done for this build (it is done once per build). */
  hard: boolean;
  /** No new try for this build before this time (see retryGap). */
  next: number;
  /** A reload was started: the page that comes back must check that it is the new build. */
  verify: boolean;
}

/** The update under way on this device, or null (none, damaged, or older than a week). Never throws. */
export function readTarget(now = Date.now()): UpdateTarget | null {
  try {
    const raw = window.localStorage.getItem(TARGET_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<UpdateTarget>;
    if (typeof v.target !== 'string' || typeof v.at !== 'number' || !Number.isFinite(v.at)) return null;
    if (Math.abs(now - v.at) > TARGET_MAX_AGE_MS) return null;
    return {
      target: v.target,
      from: typeof v.from === 'string' ? v.from : null,
      at: v.at,
      attempts: typeof v.attempts === 'number' && v.attempts >= 1 ? Math.floor(v.attempts) : 1,
      hard: v.hard === true,
      next: typeof v.next === 'number' && Number.isFinite(v.next) ? v.next : 0,
      verify: v.verify === true,
    };
  } catch {
    return null;
  }
}

function writeTarget(rec: UpdateTarget | null) {
  try {
    if (rec) window.localStorage.setItem(TARGET_KEY, JSON.stringify(rec));
    else window.localStorage.removeItem(TARGET_KEY);
  } catch {
    /* private mode or storage blocked: the in-memory guards still hold for this page */
  }
}

let forceRun: Promise<ForceOutcome> | null = null;

/**
 * Switch to the newest version NOW and reload onto it, whatever the dentist is doing. Safe to call from anywhere and any number of times: a call while one is
 * running joins it. It only returns when the page did not reload (see ForceOutcome); on success the page is replaced and this never returns.
 * `target` is the build id that is known to be live (null when not known); the tries for one build are spaced out (retryGap).
 */
export function forceUpdate(reason: ForceReason, target: string | null = null): Promise<ForceOutcome> {
  if (!forceRun) {
    forceRun = doForce(reason, target).finally(() => {
      forceRun = null;
    });
  }
  return forceRun;
}

async function doForce(reason: ForceReason, target: string | null): Promise<ForceOutcome> {
  return traceOp('app.update', async () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return 'skipped';
    // A link page is never reloaded: the newer version waits there and goes in the next time the app is opened.
    if (cannotSelfReload()) return 'skipped';
    if (reloading) return 'skipped';
    if (!running && reason !== 'open') return 'skipped';

    const own = ownBuildId();
    let build = target;
    if (reason === 'waiting' && own) {
      // A downloaded version is waiting, but this page may well be that very build already (the page came from the network, the worker caught up): then it
      // is only switched on quietly, so that the offline copy is the newest too.
      build = await fetchLiveBuild(2500);
      if (build && build === own) {
        switchOnQuietly();
        return 'skipped';
      }
    }

    // The tries for one build are spaced out: 30 s, then 1, 2, 4, 8, 10 minutes (never a reload loop). The same for a build we cannot name.
    const key = build ?? 'unknown';
    const now = Date.now();
    const last = readTarget(now);
    const same = last !== null && last.target === key;
    if (same && now < last.next) return 'skipped';
    const attempts = same ? last.attempts + 1 : 1;
    writeTarget({ target: key, from: own, at: now, attempts, hard: same ? last.hard : false, next: now + retryGap(attempts), verify: true });
    rememberPlace();

    // From here the dentist sees the full-screen "Updating…" and can no longer type into the page behind it.
    const shown = showUpdateScreen();
    if (reason !== 'open') {
      try {
        (document.activeElement as HTMLElement | null)?.blur?.();
      } catch {
        /* a field that cannot lose focus: the save below still runs */
      }
      await runBeforeUpdate();
      // Whatever long job is STILL running now is cut off by the reload: write it down for the page that comes back.
      noteInterruptedJobs(busyReasons());
    }

    await refreshApp(build);
    if (!useAppUpdate.getState().problem) {
      // The reload has been started. A page that is still here after the watchdog did not make it.
      await new Promise<void>((resolve) => setTimeout(resolve, RELOAD_WATCHDOG_MS));
    }

    // The update did not happen: the app carries on as it was, and a later trigger tries again (not before the gap above).
    // A forced update that failed or never finished (not just no internet) is a problem worth telling (features/issues; only when the dentist's switch allows it).
    if (useAppUpdate.getState().problem !== 'offline' && !isOffline()) reportUpdateFailed({ online: true, waiting: useAppUpdate.getState().ready });
    reloading = false;
    const rec = readTarget();
    if (rec && rec.target === key) writeTarget({ ...rec, verify: false });
    clearInterruptedJobs();
    // "Could not update now, will try again", then the screen goes away.
    if (shown || isUpdateScreenShowing()) showUpdateLater();
    useAppUpdate.setState({ applying: false });
    return 'failed';
  });
}

/** What the page that comes back after an update reload found (see verifyAfterUpdate). */
export type VerifyOutcome = 'none' | 'ok' | 'later' | 'recovering';

/**
 * THE CHECK AFTER AN UPDATE RELOAD, run when the page starts, before anything is drawn (openUpdate.ts). `liveOf` answers which build is live (the question
 * asked at open). It answers:
 *   - 'none': no update was under way (or this page must not act: a link page, a frame);
 *   - 'ok': the page is another build than the one the update started from (the new one), or nothing newer is live any more: the note is removed;
 *   - 'recovering': the page is STILL the old build although a newer one is live, and the hard recovery has not been done for that build yet: it is being done
 *     now (the page is being replaced);
 *   - 'later': still the old build, but the internet does not answer or the hard recovery was already done (the server may not be fully live yet): the app
 *     opens as it is, and the next try waits (retryGap).
 */
export async function verifyAfterUpdate(liveOf: () => Promise<string | null>): Promise<VerifyOutcome> {
  if (typeof window === 'undefined') return 'none';
  const rec = readTarget();
  if (!rec) {
    // (a damaged or week-old note goes)
    writeTarget(null);
    return 'none';
  }
  if (!rec.verify) return 'none';
  const own = ownBuildId();
  if (!own || rec.from === null || own !== rec.from) {
    writeTarget(null);
    return 'ok';
  }
  if (cannotSelfReload()) return 'none';
  const live = await liveOf();
  if (live === own) {
    // nothing newer is live any more (the publish was taken back): nothing to do
    writeTarget(null);
    return 'ok';
  }
  const now = Date.now();
  if (!live || isOffline() || rec.hard) {
    writeTarget({ ...rec, verify: false, next: Math.max(rec.next, now + retryGap(rec.attempts)) });
    return 'later';
  }
  const attempts = rec.attempts + 1;
  writeTarget({ ...rec, at: now, attempts, verify: true, next: now + retryGap(attempts) });
  showUpdateScreen();
  await hardRecover('still_old');
  return reloading ? 'recovering' : 'later';
}

/** A version is waiting, or this page is old: force it (unless the page is a link page, or the loop guard says no). */
function forceIfWaiting() {
  if (!running) return;
  void forceUpdate('waiting');
}

/**
 * The server tells which build it runs now (the account poll and the live line's hello pass it in). A different one means this page is behind:
 * remember it (`behind`) and confirm it at once, but about the same build at most every 20 seconds. The confirmation asks `/version.json`
 * (the new files go live a little after the server announces them) and then forces the update. The same build clears it.
 * In development (no build id) and for an empty or 'dev' answer nothing happens.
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
  markReady();
  if (!running) return;
  const now = Date.now();
  if (lastBehindCheck && lastBehindCheck.id === id && now - lastBehindCheck.at < BEHIND_CHECK_GAP_MS) return;
  lastBehindCheck = { id, at: now };
  void confirmBehind();
}

/** Asks which build is live: a different one -> force the update now; not live yet (the Worker is announced first) -> look again shortly; no answer -> ask the service worker. */
async function confirmBehind(): Promise<void> {
  const own = ownBuildId();
  const live = await fetchLiveBuild();
  if (!running) return;
  if (live && own && live !== own) {
    behindRetries = 0;
    markReady();
    void forceUpdate('live', live);
    return;
  }
  if (live === null) {
    // /version.json could not be read: the service worker's own look still finds a new version (-> `waiting` -> forced).
    checkNow?.(0, true);
  }
  // Behind, but nothing live yet: the other half of the deploy may still be going live. A few more looks, one gap apart.
  if (useAppUpdate.getState().behind && behindRetries < BEHIND_RETRIES && !behindTimer) {
    behindRetries++;
    behindTimer = setTimeout(() => {
      behindTimer = null;
      // The follow-up counts as the look for this build, so the poll that reports it again right now does not look a second time.
      const id = useAppUpdate.getState().serverBuild;
      if (id) lastBehindCheck = { id, at: Date.now() };
      void confirmBehind();
    }, BEHIND_CHECK_GAP_MS);
  }
}

/**
 * A part of the app that this (old) page asked for is gone from the server (see chunkRecovery.ts): the page is old whatever the checks say.
 * The update is forced at once.
 */
export function noteChunkTrouble(): void {
  useAppUpdate.setState({ chunkTrouble: true });
  markReady();
  if (running) void forceUpdate('chunk');
}

/** Is the dentist on the home screen or the case list right now (a calm place: nothing is being typed or edited there)? */
export function isOnHomeScreens(): boolean {
  return currentPath === '/' || currentPath === '/cases';
}

/**
 * The dentist moved to another page (`path` = its address), or the app root went away (null). Every arrival looks for a newer build
 * (at most once per CHECK_THROTTLE_MS).
 */
export function setCurrentPath(path: string | null) {
  if (currentPath === path) return;
  currentPath = path;
  if (path !== null) checkNow?.(CHECK_THROTTLE_MS);
}

/**
 * Switch on the waiting version and reload onto it. Safe to call twice: the second call joins the first. Resolves when the switch has started;
 * the page reload itself ends the page.
 */
export function refreshApp(target: string | null = null): Promise<void> {
  if (!applyRun) {
    applyRun = applyUpdate(target).finally(() => {
      applyRun = null;
    });
  }
  return applyRun;
}

/**
 * Registers the app's saved copy and keeps looking for a newer one: on start, when the app comes back to the front (tab shown,
 * window focused, network back, or restored from the phone's page cache), when the dentist moves to another page, and every
 * 2 minutes while it stays in front, never more than once per 30 seconds; and at once when the server says the app is behind
 * (noteServerBuild). A check that failed does not count against that limit (only a short 5-second guard stops a burst).
 * Each check asks the browser for a new service worker AND `/version.json` for the live build; either finding a newer one forces the update.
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
  quietSwitch = false;
  bootWorker = navigator.serviceWorker.controller ?? null;

  const check = async (minGapMs: number = CHECK_THROTTLE_MS, force = false) => {
    if (navigator.onLine === false) return;
    const now = Date.now();
    if (!force && (now - lastCheck < minGapMs || now - lastStart < CHECK_GUARD_MS)) return;
    lastStart = now;
    let answered = false;
    try {
      // Ask the browser for a new worker (so a new version is already downloaded when the update is forced)...
      if (registration) {
        await registration.update();
        answered = true;
        syncFromRegistration(registration);
      }
    } catch {
      /* offline or the server is busy: the next check tries again */
    }
    // ...and ask which build is live (works on every page that is running, with or without a worker).
    const own = ownBuildId();
    if (own && running && !cannotSelfReload()) {
      const live = await fetchLiveBuild();
      if (live) {
        answered = true;
        if (live !== own) {
          markReady();
          void forceUpdate('poll', live);
        }
      }
    }
    if (answered) lastCheck = Date.now();
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  // An installed app resumed from the phone's page cache fires pageshow (persisted) and sometimes no visibilitychange at all.
  const onPageShow = (e: Event) => {
    if ((e as PageTransitionEvent).persisted) void check();
  };
  const onFocus = () => void check();
  const onOnline = () => void check();
  const onUpdateFound = () => registration && watchInstalling(registration);
  // Typing and held-down pointers are only watched for isSafeToAutoUpdate (the picture self-repair asks it). Passive: they never slow the page down.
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
    if (document.visibilityState === 'visible') void check();
  }, CHECK_EVERY_MS);

  running = true;
  lastBehindCheck = null;
  behindRetries = 0;
  lastTypedAt = Number.NEGATIVE_INFINITY;
  pointerDownAt = null;
  checkNow = (gap, force) => void check(gap, force);

  // On a link page (a shared case, a patient page, an invitation) the offline worker waits until the page is drawn: its first install downloads the whole app
  // (about 3 MB) and would take the visitor's connection away from the page they came for. Everywhere else it registers at once.
  const register = () => {
    try {
      registerSW({
        immediate: true,
        // Waiting versions are found by sync/check below; the helper's own reload-on-takeover is turned off (it would reload every
        // window at once): onControllerChange decides instead.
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
    behindTimer = null;
    behindRetries = 0;
    checkNow = null;
    running = false;
    currentPath = null;
    lastBehindCheck = null;
    lastTypedAt = Number.NEGATIVE_INFINITY;
    pointerDownAt = null;
    useAppUpdate.setState({ ready: false, behind: false, serverBuild: null, chunkTrouble: false });
    registration = undefined;
    bootWorker = null;
    applyRun = null;
    forceRun = null;
    stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
