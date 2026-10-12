import type { RequestNote } from './netLog';
import { AuthExpired, Cancelled, Offline, QuotaExceeded, RateLimited, ServerError, TimedOut } from './provider';

/**
 * What the sync tells about itself, for the "Sync details" screen: the last 20 passes, each with how it started, how it ended, how long it took and,
 * stage by stage, how long each step took and what failed. Kept in memory only (a ring buffer in the engine, shown from the drive store): it is not in
 * the database and not in any backup. Never an address, never a token, never a name: a case is only ever an id.
 */

/** Why a pass started. */
export type PassWhy =
  | 'start' // the first pass after the app opened
  | 'timer' // the regular 5-minute tick
  | 'change' // something was edited here (or a short follow-up)
  | 'retry' // the back-off after a problem
  | 'online' // the internet came back
  | 'hidden' // the tab was hidden: send what is waiting
  | 'foreground' // the app came back to the front
  | 'fast' // the "Faster" setting's one-minute look
  | 'beat' // another device said its Drive changed
  | 'signal' // another device removed / restored a case and said so through the live line
  | 'open_case' // a case was opened
  | 'held' // a newer copy waited for a good moment
  | 'panel' // the sync panel was opened while the last look was old
  | 'sync_now' // the dentist pressed Sync now / Restore
  | 'restore' // a look asked for by the editor closing or "Update now"
  | 'other';

/** The steps of a pass, in order. */
export type StageName = 'token' | 'folder' | 'look' | 'restore' | 'repair' | 'tidy' | 'send';

/** How a pass ended. 'busy' = another tab held the lock; 'cancelled' = the page was frozen / the lock was taken over / the engine stopped. */
export type PassOutcome = 'running' | 'ok' | 'timeout' | 'offline' | 'busy' | 'cancelled' | 'auth' | 'full' | 'pictures' | 'some_failed' | 'error';

export interface StageReport {
  stage: StageName;
  ms: number;
  ok: boolean;
  /** A short code of what failed (never a message with patient data). */
  error?: string;
  requests: number;
  slowest: RequestNote | null;
  /** What the step did: cases brought in (`restore`), cases and photos sent (`send`). */
  restored?: number;
  casesSent?: number;
  photosSent?: number;
}

export interface PassReport {
  id: number;
  /** Wall-clock time the pass started (milliseconds since 1970). */
  startedAt: number;
  why: PassWhy;
  /** The dentist asked for it. */
  manual: boolean;
  /** A quiet look: shows nothing unless it finds something. */
  quiet: boolean;
  outcome: PassOutcome;
  /** A short code of the problem when it did not end well: 'timeout_drive', 'timeout_server', 'server_503', 'rate_limited', 'auth_expired'… */
  errorKind: string | null;
  /** Waiting for the lock before the pass could start, in ms. */
  lockWaitMs: number;
  /** From the start of the pass to its end, in ms (still growing while `outcome` is 'running'). */
  totalMs: number;
  stages: StageReport[];
  requests: number;
  slowest: RequestNote | null;
  /** Totals over the stages. */
  restored: number;
  casesSent: number;
  photosSent: number;
}

export const MAX_REPORTS = 20;

/** How a thrown error is told in a report: the outcome and a short code. */
export function outcomeOf(e: unknown): { outcome: PassOutcome; errorKind: string } {
  if (e instanceof Cancelled) return { outcome: 'cancelled', errorKind: 'cancelled' };
  if (e instanceof AuthExpired) return { outcome: 'auth', errorKind: 'auth_expired' };
  if (e instanceof QuotaExceeded) return { outcome: 'full', errorKind: 'drive_full' };
  if (e instanceof TimedOut) return { outcome: 'timeout', errorKind: e.where === 'server' ? 'timeout_server' : 'timeout_drive' };
  if (e instanceof Offline) return { outcome: 'offline', errorKind: e.where === 'server' ? 'offline_server' : 'offline_drive' };
  if (e instanceof RateLimited) return { outcome: 'error', errorKind: 'rate_limited' };
  if (e instanceof ServerError) return { outcome: 'error', errorKind: `server_${e.status || 0}` };
  return { outcome: 'error', errorKind: 'unknown' };
}

/** The slower of two request notes (null counts as nothing). */
const slower = (a: RequestNote | null, b: RequestNote): RequestNote => (a && a.ms >= b.ms ? a : b);

export interface Recorder {
  /** A pass starts. */
  begin(info: { why: PassWhy; manual: boolean; quiet: boolean }): void;
  /** A step starts (the one before it, if still open, ends here). */
  stage(name: StageName): void;
  /** The step that is open ends (ok, or with the error that stopped it). */
  endStage(error?: unknown): void;
  /** Runs `fn` as the step `name`. */
  timed<T>(name: StageName, fn: () => Promise<T>): Promise<T>;
  /** A request ended (goes to the open step). */
  note(n: RequestNote): void;
  /** Counts for the open step (or the last one). */
  /** Counts go to the open step, or to the last step of that name when one is given (the cases brought in belong to `restore` even when `repair` ran after it). */
  add(counts: { restored?: number; casesSent?: number; photosSent?: number }, stageName?: StageName): void;
  /** The time spent waiting for the lock. */
  lockWait(ms: number): void;
  /** The pass is over. Does nothing when no pass is open. */
  finish(outcome: PassOutcome, errorKind?: string | null): void;
  /** Newest first. */
  list(): PassReport[];
  /** Is a pass open? */
  open(): boolean;
}

export function createRecorder(opts: { perf: () => number; wall: () => number; publish?: (reports: PassReport[]) => void; max?: number }): Recorder {
  const max = opts.max ?? MAX_REPORTS;
  const ring: PassReport[] = [];
  let seq = 0;
  let cur: PassReport | null = null;
  let t0 = 0;
  let stage: StageReport | null = null;
  let stageT0 = 0;

  const snapshot = (): PassReport[] => ring.map((r) => ({ ...r, stages: r.stages.map((s) => ({ ...s })) }));
  const publish = () => {
    try {
      opts.publish?.(snapshot());
    } catch {
      /* a screen that cannot show the log never breaks a pass */
    }
  };
  const closeStage = (error?: unknown) => {
    if (!stage || !cur) return;
    stage.ms = Math.max(0, Math.round(opts.perf() - stageT0));
    if (error !== undefined) {
      stage.ok = false;
      stage.error = outcomeOf(error).errorKind;
    }
    stage = null;
    cur.totalMs = Math.max(0, Math.round(opts.perf() - t0));
    publish();
  };

  const api: Recorder = {
    begin({ why, manual, quiet }) {
      // (A pass that was never finished — it cannot happen, passes do not overlap — is closed as cancelled rather than left "running".)
      if (cur) api.finish('cancelled', 'cancelled');
      cur = { id: ++seq, startedAt: opts.wall(), why, manual, quiet, outcome: 'running', errorKind: null, lockWaitMs: 0, totalMs: 0, stages: [], requests: 0, slowest: null, restored: 0, casesSent: 0, photosSent: 0 };
      t0 = opts.perf();
      ring.unshift(cur);
      ring.length = Math.min(ring.length, max);
      publish();
    },
    stage(name) {
      if (!cur) return;
      closeStage();
      stage = { stage: name, ms: 0, ok: true, requests: 0, slowest: null };
      stageT0 = opts.perf();
      cur.stages.push(stage);
    },
    endStage(error) {
      closeStage(error);
    },
    async timed(name, fn) {
      api.stage(name);
      try {
        const out = await fn();
        api.endStage();
        return out;
      } catch (e) {
        api.endStage(e);
        throw e;
      }
    },
    note(n) {
      if (!cur) return;
      cur.requests++;
      cur.slowest = slower(cur.slowest, n);
      if (stage) {
        stage.requests++;
        stage.slowest = slower(stage.slowest, n);
      }
    },
    add(c, stageName) {
      const s = stageName ? [...(cur?.stages ?? [])].reverse().find((x) => x.stage === stageName) : (stage ?? cur?.stages.at(-1));
      if (!s || !cur) return;
      for (const k of ['restored', 'casesSent', 'photosSent'] as const) {
        const v = c[k];
        if (v) {
          s[k] = (s[k] ?? 0) + v;
          cur[k] += v;
        }
      }
    },
    lockWait(ms) {
      if (cur) cur.lockWaitMs = Math.max(0, Math.round(ms));
    },
    finish(outcome, errorKind = null) {
      if (!cur) return;
      // A step that was still open when the pass ended badly is the one that failed.
      if (stage && outcome !== 'ok') {
        stage.ok = false;
        stage.error = errorKind ?? outcome;
      }
      closeStage();
      cur.outcome = outcome;
      cur.errorKind = errorKind;
      cur.totalMs = Math.max(0, Math.round(opts.perf() - t0));
      cur = null;
      publish();
    },
    list: snapshot,
    open: () => cur !== null,
  };
  return api;
}
