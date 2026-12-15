import { ISSUE_BATCH_MAX, type IssueDevice, type IssueReportItem, type PostIssuesAnswer, type PostIssuesBody } from '@casecapture/shared';
import { api, isApiError, onServerRequest } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useSettings } from '@/app/stores';
import { ownBuildId } from '@/app/buildId';
import { getDeviceId } from '@/features/sync/deviceId';
import { flushSessionToReport } from '@/features/diagnostics/buffer';
import type { PassReport } from '@/features/drive/passReport';
import { appErrorReport, picturesStuckReport, sessionLostReport, requestsFailingReport, sorterUnavailableReport, syncReportFor, updateFailedReport, updateRecoveredReport, userReport, videoFailedReport, type DraftReport } from './collect';
import { deviceMemoryGb, wantsLightSorter } from '@/lib/memory';
import { readIssueDevice } from './device';
import { startSessionMarker, stopSessionMarker, type LostSession } from './sessionMarker';
import {
  changedTallies,
  queueAdd,
  queueDropAutomatic,
  queueRead,
  queueRemove,
  takeRoom,
  writeLastSent,
  type QueuedReport,
} from './store';
import { configureTally, currentTally, markSent, persistTally, recordRequest, resetTally, startTally } from './tally';

/**
 * THE APP REPORTS ITS OWN TROUBLES. This file is the one door: a slow or failed sync, a crash, a failed update, a video that could not be made, a device that cannot read its
 * pictures, three failed requests of one kind in ten minutes, and the dentist's own "Report a problem" all become a report here; the day's request totals are sent with them.
 *
 * - The switch Settings > Privacy > "Send problem reports" (on by default). When it is OFF nothing is collected, not even on the device; only the dentist's own "Report a problem"
 *   still works, because that is an explicit act (the dentist sees what goes before it is sent).
 * - A report waits in a small queue on the device until the internet and the sign-in allow sending (at most a week), and is sent to `POST /v1/issues` in batches of ten.
 * - Everything is best effort: nothing here ever throws into a screen, a sync pass or a request.
 */

export const issueReportsEnabled = (): boolean => useSettings.getState().issueReports !== false;

/** The reports are sent this long after the first one is queued (a crash and the next may arrive together). */
const SEND_AFTER_MS = 5_000;
/** The totals alone (no report waiting) are sent at most this often. */
const TALLY_EVERY_MS = 30 * 60 * 1000;
/** While the app is open, a look at "is something waiting to be sent" this often. */
const TICK_MS = 10 * 60 * 1000;

let running: { userId: string; stop: () => void } | null = null;
let sendTimer: ReturnType<typeof setTimeout> | null = null;
let lastTallySentAt = 0;
let flushing: Promise<FlushResult> | null = null;

export type FlushResult = 'sent' | 'nothing' | 'skipped' | 'failed';

const online = (): boolean => (typeof navigator === 'undefined' || navigator.onLine !== false) && useSession.getState().online;

/** What a send needs from the outside (tests give their own). */
export interface FlushDeps {
  post: (body: PostIssuesBody) => Promise<PostIssuesAnswer>;
  deviceId: () => Promise<string>;
  device: () => Promise<IssueDevice>;
  build: () => string | null;
  now: () => number;
  online: () => boolean;
  enabled: () => boolean;
}

const realDeps: FlushDeps = {
  post: (body) => api.issues(body),
  deviceId: () => getDeviceId(),
  device: () => readIssueDevice(),
  build: () => ownBuildId(),
  now: () => Date.now(),
  online,
  enabled: issueReportsEnabled,
};

const strip = ({ queuedAt: _queuedAt, ...item }: QueuedReport): IssueReportItem => item;

/**
 * Sends what is waiting: the queued reports (ten at a time) and the request totals that changed. One send at a time. With the switch off only the dentist's own reports go.
 * `force` sends the totals even if they were sent recently.
 */
export function flushIssues(opts: { force?: boolean; deps?: FlushDeps } = {}): Promise<FlushResult> {
  if (flushing) return flushing;
  const f: Promise<FlushResult> = doFlush(opts.deps ?? realDeps, opts.force === true).finally(() => {
    if (flushing === f) flushing = null;
  });
  flushing = f;
  return f;
}

async function doFlush(deps: FlushDeps, force: boolean): Promise<FlushResult> {
  try {
    const on = deps.enabled();
    if (!on) await queueDropAutomatic();
    if (!deps.online()) return 'skipped';
    const now = deps.now();
    let sentAny = false;
    for (let round = 0; round < 3; round++) {
      const queued = (await queueRead(now)).slice(0, ISSUE_BATCH_MAX);
      const totals = on ? changedTallies(await currentTally()) : { tallies: [], fingerprints: {} };
      const includeTotals = totals.tallies.length > 0 && (force || queued.length > 0 || now - lastTallySentAt >= TALLY_EVERY_MS);
      if (queued.length === 0 && !includeTotals) return sentAny ? 'sent' : 'nothing';
      const body: PostIssuesBody = {
        deviceId: await deps.deviceId(),
        build: deps.build(),
        device: await deps.device(),
        reports: queued.map(strip),
        tallies: includeTotals ? totals.tallies : [],
      };
      try {
        await deps.post(body);
      } catch (e) {
        // A body the server refuses for good (too big, not allowed) is thrown away so it cannot block the queue; every other problem is tried again later.
        if (isApiError(e) && (e.status === 413 || e.status === 422) && queued.length > 0) await queueRemove(queued.map((r) => r.id));
        return 'failed';
      }
      if (queued.length > 0) {
        await queueRemove(queued.map((r) => r.id));
        await writeLastSent({ at: now, kind: queued[queued.length - 1]!.kind, count: queued.length });
      }
      if (includeTotals) {
        lastTallySentAt = now;
        await markSent(totals.fingerprints, totals.tallies.map((t) => t.day));
      }
      sentAny = true;
      if (queued.length < ISSUE_BATCH_MAX) return 'sent';
    }
    return 'sent';
  } catch {
    return 'failed';
  }
}

function scheduleSend(ms = SEND_AFTER_MS): void {
  if (sendTimer !== null) return;
  sendTimer = setTimeout(() => {
    sendTimer = null;
    void flushIssues();
  }, ms);
}

/**
 * Makes a report out of a draft and puts it in the queue. An automatic report needs the switch ON, room under the daily limits and a different group than one made in the last
 * hour; an explicit one (the dentist's own "Report a problem") skips all three and is sent at once. Resolves to true when the report was queued. Never throws.
 */
export async function submitReport(draft: DraftReport, opts: { explicit?: boolean; deps?: FlushDeps } = {}): Promise<boolean> {
  try {
    const explicit = opts.explicit === true;
    if (!explicit && !issueReportsEnabled()) return false;
    if (!explicit && !(await takeRoom(draft.kind, draft.signature, Date.now()))) return false;
    const ctx = await flushSessionToReport();
    const user = useSession.getState().user;
    const item: QueuedReport = {
      id: crypto.randomUUID(),
      kind: draft.kind,
      signature: draft.signature,
      at: Date.now(),
      facts: { ...(user ? { userId: user.id, userName: user.name } : {}), ...draft.facts, ...ctx },
      ...(draft.note ? { note: draft.note } : {}),
      queuedAt: Date.now(),
    };
    await queueAdd(item);
    if (explicit) void flushIssues({ force: true, deps: opts.deps });
    else scheduleSend();
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------ the triggers ------------------------------ */

/** A sync pass ended (the engine tells): slow or failed ones become reports. */
export function reportSyncPass(pass: PassReport): void {
  const draft = syncReportFor(pass);
  if (draft) void submitReport(draft);
}

/** A screen broke or an error nobody caught. */
export function reportAppError(error: unknown, componentStack?: unknown): void {
  const pathname = typeof location === 'undefined' ? '/' : location.pathname;
  void submitReport(appErrorReport(error, { pathname, componentStack }));
}

/** The last session of this device did not end normally (see sessionMarker.ts). */
export function reportLostSession(lost: LostSession): void {
  void submitReport(sessionLostReport(lost));
}

/** The silent update of the app could not be switched on (not for "offline": that is the internet). */
export function reportUpdateFailed(info: { online: boolean; waiting: boolean }): void {
  void submitReport(updateFailedReport({ ...info, swSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator }));
}

/** The update needed the hard recovery (the offline copy was dropped to reach the new version). Resolves when the report is queued (or refused); never throws. */
export async function reportUpdateRecovered(info: { why: 'no_worker' | 'still_old'; attempts: number }): Promise<void> {
  await submitReport(updateRecoveredReport({ ...info, swSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator }));
}

/** A video could not be made. */
export function reportVideoFailed(info: { code: 'failed' | 'picture_failed'; detail: string; counted: boolean; path: string; sample: boolean }): void {
  void submitReport(videoFailedReport(info));
}

/** The picture check found the device unable to read its pictures. */
export function reportPicturesStuck(info: { healed: number; photos: number | null; cases: number | null }): void {
  void submitReport(picturesStuckReport(info));
}

/** The problems of the photo sorter already told in this session (one report each, however many photos). */
const sorterTold = new Set<string>();

/** The photo sorter could not work here (canvas hidden by the browser, or its engine could not start): ONE report per problem per session. Resolves to true when it was queued. Never throws. */
export async function reportSorterUnavailable(info: { problem: 'canvas_protected' | 'engine_failed'; photos: number; unsorted: number }): Promise<boolean> {
  try {
    if (sorterTold.has(info.problem) || !issueReportsEnabled()) return false;
    sorterTold.add(info.problem);
    return await submitReport(
      sorterUnavailableReport({
        ...info,
        wasm: typeof WebAssembly === 'object',
        deviceMemoryGb: deviceMemoryGb(),
        light: wantsLightSorter(),
      }),
    );
  } catch {
    return false;
  }
}

/** For tests: forget what was told in this session. */
export function resetSorterReports(): void {
  sorterTold.clear();
}

/** The dentist's own report with the note they wrote. Resolves to true when it was queued (and is being sent). */
export function submitUserReport(note: string, lastPass: PassReport | null): Promise<boolean> {
  const screen = typeof location === 'undefined' ? '/' : location.pathname;
  return submitReport(userReport(note, lastPass, screen), { explicit: true });
}

/* ------------------------------ the life of it ------------------------------ */

/** Starts counting requests and sending reports for the signed-in dentist. Safe to call again for the same dentist. */
export function startIssueReporting(userId: string): void {
  if (running?.userId === userId) return;
  stopIssueReporting();
  configureTally({
    enabled: issueReportsEnabled,
    onFailing: (kind, failures, windowMs) => void submitReport(requestsFailingReport(kind, failures, windowMs)),
  });
  let stopped = false;
  let offRequests: (() => void) | null = null;
  void startTally().then(() => {
    if (!stopped) offRequests = onServerRequest(recordRequest);
  });
  const onOnline = () => void flushIssues();
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      void persistTally();
      void flushIssues();
    }
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibility);
  const timer = window.setInterval(() => void flushIssues(), TICK_MS);
  // A page that was killed leaves its note behind: the next start makes one report of it (nothing is written when the switch is off).
  const { lost } = startSessionMarker(issueReportsEnabled);
  if (lost) reportLostSession(lost);
  // A report left from the last time is sent a little after the app opens.
  scheduleSend(30_000);
  running = {
    userId,
    stop() {
      stopped = true;
      offRequests?.();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
      if (sendTimer !== null) clearTimeout(sendTimer);
      sendTimer = null;
      void persistTally();
      resetTally();
      stopSessionMarker();
    },
  };
}

/** Stops (sign-out, account switch). What is waiting in the queue stays on the device for the next time. */
export function stopIssueReporting(): void {
  running?.stop();
  running = null;
}
