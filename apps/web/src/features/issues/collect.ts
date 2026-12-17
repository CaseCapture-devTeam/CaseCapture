import type { IssueKind } from '@casecapture/shared';
import type { PassReport, PassRequest, StageReport } from '@/features/drive/passReport';
import type { RequestNote } from '@/features/drive/netLog';
import { codeWord, componentNames, messageKey, routePattern, safeName, scrubMessage } from './scrub';

/**
 * What a problem report holds, built from the app's own notes. EVERYTHING here is picked field by field (an allow-list): kinds, numbers, short words and the app's own scrubbed error
 * text. A case is never in it (not its name, not its id, not a photo), and neither is an address, a token or an e-mail. A field that is not named here cannot get into a report.
 */

export interface DraftReport {
  kind: IssueKind;
  /** A short stable key: the group the Console puts this report in. */
  signature: string;
  facts: Record<string, unknown>;
  note?: string;
}

/** A pass is slow when it took more than this in all, or any one step took more than the second. */
export const PASS_SLOW_MS = 20_000;
export const STAGE_SLOW_MS = 10_000;

/** The most requests one report carries. */
export const REPORT_REQUESTS_MAX = 40;

const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : 0);

/** One request as a report holds it: its kind, status, answer in short words, time, size, our own error code and whether it was tried again. */
function requestFact(r: PassRequest | RequestNote): Record<string, unknown> {
  const stage = (r as PassRequest).stage;
  const at = (r as PassRequest).at;
  return {
    kind: r.kind,
    ms: num(r.ms),
    status: r.status,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.failure ? { failure: r.failure } : {}),
    ...(r.code ? { code: codeWord(r.code) } : {}),
    ...(r.bytes ? { bytes: num(r.bytes) } : {}),
    ...(r.retried ? { retried: r.retried } : {}),
    ...(stage ? { stage } : {}),
    ...(typeof at === 'number' ? { at: num(at) } : {}),
  };
}

const isBad = (r: PassRequest): boolean => (r.reason !== undefined && r.reason !== 'ok') || (r.status !== null && r.status >= 400) || r.status === null;

/** The requests worth telling: failed ones first, then the slowest, at most `REPORT_REQUESTS_MAX`. */
export function pickRequests(list: readonly PassRequest[] | undefined, max = REPORT_REQUESTS_MAX): Record<string, unknown>[] {
  if (!list || list.length === 0) return [];
  const bad = list.filter(isBad).sort((a, b) => b.ms - a.ms);
  const slow = list.filter((r) => !isBad(r)).sort((a, b) => b.ms - a.ms);
  return [...bad, ...slow].slice(0, max).map(requestFact);
}

function stageFact(s: StageReport): Record<string, unknown> {
  return {
    stage: s.stage,
    ms: num(s.ms),
    ok: s.ok,
    ...(s.error ? { error: codeWord(s.error) } : {}),
    requests: num(s.requests),
    ...(s.restored ? { restored: num(s.restored) } : {}),
    ...(s.casesSent ? { casesSent: num(s.casesSent) } : {}),
    ...(s.photosSent ? { photosSent: num(s.photosSent) } : {}),
    ...(s.split
      ? {
          split: {
            internet: num(s.split.internet),
            storage: num(s.split.storage),
            waiting: num(s.split.waiting),
            paused: num(s.split.paused),
            ...(s.split.beforeSent !== null ? { beforeSent: num(s.split.beforeSent) } : {}),
            ...(s.split.storageTables ? { storageTables: Object.fromEntries(Object.entries(s.split.storageTables).map(([k, v]) => [safeName(k, 'other'), num(v)])) } : {}),
          },
        }
      : {}),
  };
}

/** The facts of a sync pass (also what "Report a problem" sends as the readings). */
export function passFacts(p: PassReport): Record<string, unknown> {
  return {
    why: p.why,
    manual: p.manual,
    quiet: p.quiet,
    outcome: p.outcome,
    ...(p.errorKind ? { errorKind: codeWord(p.errorKind) } : {}),
    totalMs: num(p.totalMs),
    lockWaitMs: num(p.lockWaitMs),
    stages: p.stages.map(stageFact),
    requestCount: num(p.requests),
    requests: pickRequests(p.requestList),
    ...(p.retries?.length ? { retries: p.retries.map((r) => ({ kind: r.kind, reason: r.reason, count: num(r.count), waitMs: num(r.waitMs) })) } : {}),
    restored: num(p.restored),
    casesSent: num(p.casesSent),
    photosSent: num(p.photosSent),
    ...(p.appAgeMs !== undefined ? { appAgeMs: num(p.appAgeMs) } : {}),
    ...(p.timerLateMs ? { timerLateMs: num(p.timerLateMs) } : {}),
    ...(typeof p.storageProbeMs === 'number' ? { storageProbeMs: num(p.storageProbeMs) } : {}),
    ...(p.pauses ? { pauses: { count: num(p.pauses.count), totalMs: num(p.pauses.totalMs), longestMs: num(p.pauses.longestMs) } } : {}),
    ...(p.hiddenMs ? { hiddenMs: num(p.hiddenMs) } : {}),
    ...(p.froze ? { froze: num(p.froze) } : {}),
    ...(p.swInstallMs ? { swInstallMs: num(p.swInstallMs) } : {}),
  };
}

const sigPart = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').slice(0, 40) || 'unknown';

/**
 * The report for a finished sync pass, or null when nothing is worth telling: a pass that went fine and quickly, one that stepped aside for another tab or was cancelled on purpose,
 * and one that never started because the device was offline (that is the internet, not us).
 */
export function syncReportFor(p: PassReport): DraftReport | null {
  if (p.outcome === 'running' || p.outcome === 'busy' || p.outcome === 'cancelled' || p.outcome === 'offline') return null;
  if (p.outcome === 'ok') {
    const slowStage = [...p.stages].sort((a, b) => b.ms - a.ms)[0];
    const slow = p.totalMs > PASS_SLOW_MS || (slowStage !== undefined && slowStage.ms > STAGE_SLOW_MS);
    if (!slow) return null;
    return { kind: 'sync_slow', signature: `sync.slow.${sigPart(slowStage?.stage ?? 'pass')}`, facts: passFacts(p) };
  }
  return { kind: 'sync_failed', signature: `sync.failed.${sigPart(codeWord(p.errorKind, p.outcome))}`, facts: passFacts(p) };
}

/** Three or more failures of one kind of request in a few minutes: the connection is being poor for that kind (not one bad pass). */
export function requestsFailingReport(kind: string, failures: readonly { reason: string; status: number | null; ms: number }[], windowMs: number): DraftReport {
  const reasons: Record<string, number> = {};
  for (const f of failures) reasons[codeWord(f.reason)] = (reasons[codeWord(f.reason)] ?? 0) + 1;
  const top = Object.entries(reasons).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown';
  return {
    kind: 'requests_failing',
    signature: `requests.failing.${sigPart(kind)}.${top}`,
    facts: { requestKind: sigPart(kind), failures: failures.length, windowMs: num(windowMs), reasons, statuses: failures.map((f) => f.status).slice(0, 20), slowestMs: num(Math.max(0, ...failures.map((f) => f.ms))) },
  };
}

/** A screen that broke (the error boundary) or an error nobody caught. The name, a scrubbed message, the screen as a pattern and the names of the components. */
export function appErrorReport(error: unknown, where: { pathname: string; componentStack?: unknown }): DraftReport {
  const e = (error ?? {}) as { name?: unknown; message?: unknown };
  const name = safeName(e.name, typeof error === 'string' ? 'Message' : 'Error');
  const message = scrubMessage(typeof e.message === 'string' ? e.message : error, 200);
  return {
    kind: 'app_error',
    signature: `app.error:${name}:${messageKey(message)}`,
    facts: { name, message, screen: routePattern(where.pathname), components: componentNames(where.componentStack) },
  };
}

/**
 * The page that ran last time did not end normally (it was killed: out of memory, a crash, a swipe away). Numbers and yes/no only: how long it ran, how long it was quiet before this start,
 * whether photos were being brought in and how many, the memory readings, the device's memory class and the screen as a pattern. Grouped as `app.error:tab_reloaded` in the Console.
 */
export function sessionLostReport(info: { ranSec: number; quietSec: number; importing: boolean; importCount: number; heapMb: number | null; peakHeapMb: number | null; screen: string; deviceMemoryGb: number | null }): DraftReport {
  return {
    kind: 'app_error',
    signature: 'app.error:tab_reloaded',
    facts: {
      name: 'TabReloaded',
      message: 'The last session did not end normally',
      screen: routePattern(info.screen),
      components: [],
      ranSec: num(info.ranSec),
      quietSec: num(info.quietSec),
      importing: info.importing,
      importCount: num(info.importCount),
      deviceMemoryGb: info.deviceMemoryGb,
      heapMb: info.heapMb,
      peakHeapMb: info.peakHeapMb,
    },
  };
}

/** The silent update of the app could not be switched on. */
export function updateFailedReport(info: { online: boolean; waiting: boolean; swSupported: boolean }): DraftReport {
  return { kind: 'update_failed', signature: 'update.failed', facts: { online: info.online, waiting: info.waiting, swSupported: info.swSupported } };
}

/**
 * The update reached the new version only by dropping the offline copy (the hard recovery, app/appUpdate.ts): the old worker would have shown the old app again.
 * `why`: no new worker was found although a newer build was live, or the page came back still old. Counted so the owner sees how often it is needed.
 */
export function updateRecoveredReport(info: { why: 'no_worker' | 'still_old'; attempts: number; swSupported: boolean }): DraftReport {
  return { kind: 'update_failed', signature: `update.recovered.${info.why}`, facts: { why: info.why, attempts: Math.max(1, Math.min(99, Math.round(info.attempts))), swSupported: info.swSupported } };
}

/** A video that could not be made (or whose picture step failed): the state, the engine's short code and its own words (scrubbed). */
export function videoFailedReport(info: { code: 'failed' | 'picture_failed'; detail: string; counted: boolean; path: string; sample: boolean }): DraftReport {
  const detail = scrubMessage(info.detail, 200);
  return {
    kind: 'video_failed',
    signature: `video.${info.code}:${messageKey(detail)}`,
    facts: { code: info.code, detail, charged: info.counted, path: sigPart(info.path), sample: info.sample },
  };
}

/** The device cannot read its stored pictures (the picture check found it stuck). */
export function picturesStuckReport(info: { healed: number; photos: number | null; cases: number | null }): DraftReport {
  return { kind: 'pictures_stuck', signature: 'pictures.stuck', facts: { healed: num(info.healed), photos: info.photos, cases: info.cases } };
}

/** The dentist's own "Report a problem": the readings of the last sync pass, the screen, and the note the dentist wrote and saw before it was sent. */
export function userReport(note: string, lastPass: PassReport | null, screen: string): DraftReport {
  return {
    kind: 'user_report',
    signature: 'user.report',
    facts: { screen: routePattern(screen), ...(lastPass ? { lastPass: passFacts(lastPass) } : {}) },
    note: note.trim().slice(0, 500),
  };
}

/** The photo sorter could not do its job in this browser (it hides picture details, or its engine could not start). Numbers and yes/no only. */
export function sorterUnavailableReport(info: { problem: 'canvas_protected' | 'engine_failed'; photos: number; unsorted: number; wasm: boolean; deviceMemoryGb: number | null; light: boolean }): DraftReport {
  return {
    kind: 'pictures_stuck',
    signature: `photos.sorter:${info.problem}`,
    facts: { canvasProtected: info.problem === 'canvas_protected', engineFailed: info.problem === 'engine_failed', wasm: info.wasm, light: info.light, deviceMemoryGb: info.deviceMemoryGb, photos: num(info.photos), unsorted: num(info.unsorted) },
  };
}
