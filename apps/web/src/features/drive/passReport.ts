import type { RequestNote, RetryNote } from './netLog';
import type { NetTiming } from './diag/resourceTimings';
import { unionMs } from './diag/resourceTimings';
import type { Span, StorageKind } from './diag/storageTiming';
import { STORAGE_KINDS, TABLE_GROUPS, tableGroupOf, type TableGroup } from './diag/storageTiming';
import type { PauseWatch, WatchSink } from './diag/pauseWatch';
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
export type StageName = 'token' | 'folder' | 'look' | 'early' | 'restore' | 'repair' | 'tidy' | 'send';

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
  /** Where the time of the step went (only steps of 2 s or more are told in the copy). All milliseconds. */
  split?: StageSplit;
}

/** Where the time of one step went: `internet` = inside requests (overlapping requests counted once); `storage` = inside this device's database; `waiting` = the rest. */
export interface StageSplit {
  internet: number;
  /** Of the internet time: before the request was sent (queue, service worker, new connection); null when the browser did not say. */
  beforeSent: number | null;
  /** Of that: a new connection (DNS, connect, TLS); null when not given. */
  connecting: number | null;
  /** Of that: the service worker waking up in front of the request. */
  worker: number | null;
  storage: number;
  /** Storage time by kind of work. */
  storageKinds: Partial<Record<StorageKind, number>>;
  /** Storage time by table (cases, pictures, settings, thumbnail copies, backup notes, other): which table the device's database spent the step's time in. Only tables that took time are listed. */
  storageTables?: Partial<Record<TableGroup, number>>;
  /** Of the `other` tables, which ones took the time (the names of the database tables, e.g. `tombstones`): the group alone said nothing about where it went. */
  otherTables?: Record<string, number>;
  /** The slowest single storage request of the step. */
  slowestStorage: { kind: StorageKind; ms: number } | null;
  waiting: number;
  /** Of the step's time, the page was paused by the device for this long. */
  paused: number;
  /** Waiting for another window to finish its sign-in renewal. */
  refreshLock: number;
}

/** The page was paused (its timers did not run) during a pass: how often and for how long. */
export interface PauseSummary {
  count: number;
  totalMs: number;
  longestMs: number;
}

/** Why the first pass of a session started when it did (the app's age is in `PassReport.appAgeMs`). */
export interface StartNotes {
  /** Milliseconds since the page loaded when the dentist was signed in / the sync engine started; null if not marked. */
  signedInAt: number | null;
  engineAt: number | null;
  /** The tab was hidden for this long before the pass started. */
  hiddenBeforeMs: number;
}

/** One request of a pass, for the table in "Sync details" and the problem reports: its note, the step it belonged to and how long after the pass began it ended. */
export interface PassRequest extends RequestNote {
  stage: StageName | null;
  at: number;
}

/** A request kind that had to be tried again, and why (how many times, and the waiting added up). */
export interface PassRetry {
  kind: RequestNote['kind'];
  reason: NonNullable<RequestNote['reason']>;
  count: number;
  waitMs: number;
}

/** The most requests one pass keeps in its list (failed and slow ones win over quick successful ones). */
export const MAX_PASS_REQUESTS = 120;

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
  /** Milliseconds since the page loaded when this pass began. */
  appAgeMs?: number;
  /** How late the timer that started this pass fired (0 when it was on time or not started by a timer). */
  timerLateMs?: number;
  startNotes?: StartNotes;
  /** Paused by the device (see diag/pauseWatch.ts). */
  pauses?: PauseSummary;
  /** The tab was hidden for this long during the pass, and the browser froze the page this many times. */
  hiddenMs?: number;
  froze?: number;
  /** One tiny read of this device's database at the start of the pass: how long it took (null: it had not answered when the report was made), and what the storage was busy with meanwhile. */
  storageProbeMs?: number | null;
  storageProbeBusy?: StorageKind[];
  /** A service worker install ran during the pass for this long (ms) and ended in this state. */
  swInstallMs?: number;
  swInstallState?: string | null;
  /** Every request of the pass (see {@link MAX_PASS_REQUESTS}), in the order they ended. */
  requestList?: PassRequest[];
  /** The requests that were tried again, and why. */
  retries?: PassRetry[];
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

export interface BeginInfo {
  why: PassWhy;
  manual: boolean;
  quiet: boolean;
  /** How late the timer that started this pass fired (ms). */
  timerLateMs?: number;
  /** Only for the first pass of a session: how the app's start went. */
  startNotes?: StartNotes;
}

export interface Recorder {
  /** A pass starts. Returns its id. */
  begin(info: BeginInfo): number;
  /** A step starts (the one before it, if still open, ends here). */
  stage(name: StageName): void;
  /** The step that is open ends (ok, or with the error that stopped it). */
  endStage(error?: unknown): void;
  /** Runs `fn` as the step `name`. */
  timed<T>(name: StageName, fn: () => Promise<T>): Promise<T>;
  /** A request ended (goes to the open step). A note of kind 'lock' is a wait for another window, not a request. */
  note(n: RequestNote): void;
  /** Counts go to the open step, or to the last step of that name when one is given (the cases brought in belong to `restore` even when `repair` ran after it). */
  add(counts: { restored?: number; casesSent?: number; photosSent?: number }, stageName?: StageName): void;
  /** The time spent waiting for the lock. */
  lockWait(ms: number): void;
  /** How long one tiny read of the device's database took at the start of pass `id`, and what the storage was busy with meanwhile. */
  probe(id: number, ms: number, busy: StorageKind[]): void;
  /** A request is about to be tried again after a wait (goes to the open pass). */
  retry(n: RetryNote): void;
  /** The pass is over. Does nothing when no pass is open. */
  finish(outcome: PassOutcome, errorKind?: string | null): void;
  /** Works the numbers of the latest passes out again (requests report their timing a moment after they end) and publishes. */
  refresh(): void;
  /** Newest first. */
  list(): PassReport[];
  /** Is a pass open? */
  open(): boolean;
}

export interface RecorderOptions {
  perf: () => number;
  wall: () => number;
  publish?: (reports: PassReport[]) => void;
  max?: number;
  /** What the browser says about our requests between two moments (diag/resourceTimings.ts). */
  timings?: (from: number, to: number) => NetTiming[];
  /** Work this device's database did between two moments (diag/storageTiming.ts). */
  storage?: (from: number, to: number) => Span[];
  /** A service worker install that ran between two moments (diag/swWatch.ts). */
  sw?: (from: number, to: number) => { ms: number; state: string | null };
  /** The heartbeat that notices a paused page; started with a pass and stopped with it (diag/pauseWatch.ts). */
  watch?: PauseWatch;
  /** Told once when a pass has ended (a copy of its final report): the problem reports (features/issues) listen here. A listener that throws never breaks a pass. */
  ended?: (report: PassReport) => void;
}

interface RawStage {
  rep: StageReport;
  t0: number;
  t1: number | null;
  req: [number, number][];
  paused: number;
  lock: number;
}
interface RawPass {
  rep: PassReport;
  t0: number;
  stages: RawStage[];
  hiddenSince: number | null;
  hiddenMs: number;
  done: boolean;
}

/** Adds one request to a pass's list; at the limit a quick successful request is dropped to make room for a failed or slower one. */
function keepRequest(rep: PassReport, r: PassRequest): void {
  const list = (rep.requestList ??= []);
  if (list.length < MAX_PASS_REQUESTS) {
    list.push(r);
    return;
  }
  const bad = (x: PassRequest) => x.reason !== 'ok' && x.reason !== undefined;
  let weakest = -1;
  for (let i = 0; i < list.length; i++) if (!bad(list[i]!) && (weakest === -1 || list[i]!.ms < list[weakest]!.ms)) weakest = i;
  if (weakest !== -1 && (bad(r) || r.ms > list[weakest]!.ms)) list.splice(weakest, 1, r);
}

export function createRecorder(opts: RecorderOptions): Recorder {
  const max = opts.max ?? MAX_REPORTS;
  const ring: RawPass[] = [];
  let seq = 0;
  let cur: RawPass | null = null;
  let stage: RawStage | null = null;

  const snapshot = (): PassReport[] =>
    ring.map((r) => {
      const hiddenMs = r.hiddenMs + (r.hiddenSince !== null ? Math.max(0, opts.wall() - r.hiddenSince) : 0);
      return { ...r.rep, ...(hiddenMs > 0 || r.rep.hiddenMs !== undefined ? { hiddenMs: Math.round(hiddenMs) } : {}), stages: r.rep.stages.map((s) => ({ ...s })) };
    });
  const publish = () => {
    try {
      opts.publish?.(snapshot());
    } catch {
      /* a screen that cannot show the log never breaks a pass */
    }
  };

  /** Where the time of a step went. */
  function split(rs: RawStage): StageSplit {
    const end = rs.t1 ?? opts.perf();
    const ms = Math.max(0, end - rs.t0);
    const internet = unionMs(rs.req, rs.t0, end);
    const timings = opts.timings?.(rs.t0, end) ?? [];
    const withBefore = timings.filter((t) => t.beforeMs !== null);
    const beforeSent = withBefore.length ? unionMs(withBefore.map((t) => [t.start, t.start + t.beforeMs!] as const), rs.t0, end) : null;
    const withConnect = withBefore.filter((t) => t.connectMs !== null);
    const connecting = withConnect.length ? unionMs(withConnect.map((t) => [t.start + t.beforeMs! - t.connectMs!, t.start + t.beforeMs!] as const), rs.t0, end) : null;
    const withWorker = timings.filter((t) => t.workerMs !== null);
    const worker = withWorker.length ? unionMs(withWorker.map((t) => [t.start, t.start + t.workerMs!] as const), rs.t0, end) : null;
    const now = opts.perf();
    const spans = (opts.storage?.(rs.t0, end) ?? []).map((s) => ({ kind: s.kind, table: s.table, a: s.start, b: s.end ?? now }));
    const storageKinds: Partial<Record<StorageKind, number>> = {};
    for (const k of STORAGE_KINDS) {
      const mine = spans.filter((s) => s.kind === k).map((s) => [s.a, s.b] as const);
      const v = Math.round(unionMs(mine, rs.t0, end));
      if (v > 0) storageKinds[k] = v;
    }
    const storageTables: Partial<Record<TableGroup, number>> = {};
    for (const g of TABLE_GROUPS) {
      const mine = spans.filter((s) => s.table !== undefined && tableGroupOf(s.table) === g).map((s) => [s.a, s.b] as const);
      const v = Math.round(unionMs(mine, rs.t0, end));
      if (v > 0) storageTables[g] = v;
    }
    const otherTables: Record<string, number> = {};
    for (const name of new Set(spans.filter((s) => s.table !== undefined && tableGroupOf(s.table) === 'other' && /^[A-Za-z0-9_]{1,40}$/.test(s.table)).map((s) => s.table!))) {
      const v = Math.round(unionMs(spans.filter((s) => s.table === name).map((s) => [s.a, s.b] as const), rs.t0, end));
      if (v > 0) otherTables[name] = v;
    }
    const storage = unionMs(spans.map((s) => [s.a, s.b] as const), rs.t0, end);
    let slowestStorage: StageSplit['slowestStorage'] = null;
    for (const s of spans) if (!slowestStorage || s.b - s.a > slowestStorage.ms) slowestStorage = { kind: s.kind, ms: Math.round(s.b - s.a) };
    const busy = unionMs([...rs.req, ...spans.map((s) => [s.a, s.b] as const)], rs.t0, end);
    return {
      internet: Math.round(internet),
      beforeSent: beforeSent === null ? null : Math.round(beforeSent),
      connecting: connecting === null ? null : Math.round(connecting),
      worker: worker === null ? null : Math.round(worker),
      storage: Math.round(storage),
      storageKinds,
      storageTables,
      ...(Object.keys(otherTables).length ? { otherTables } : {}),
      slowestStorage,
      waiting: Math.max(0, Math.round(ms - busy)),
      paused: Math.round(rs.paused),
      refreshLock: Math.round(rs.lock),
    };
  }

  const closeStage = (error?: unknown) => {
    if (!stage || !cur) return;
    stage.t1 = opts.perf();
    stage.rep.ms = Math.max(0, Math.round(stage.t1 - stage.t0));
    if (error !== undefined) {
      stage.rep.ok = false;
      stage.rep.error = outcomeOf(error).errorKind;
    }
    stage.rep.split = split(stage);
    stage = null;
    cur.rep.totalMs = Math.max(0, Math.round(opts.perf() - cur.t0));
    publish();
  };

  const sinkFor = (raw: RawPass): WatchSink => ({
    paused(ms) {
      const p = (raw.rep.pauses ??= { count: 0, totalMs: 0, longestMs: 0 });
      p.count++;
      p.totalMs += ms;
      p.longestMs = Math.max(p.longestMs, ms);
      const open = raw.stages.find((s) => s.t1 === null);
      if (open) open.paused += ms;
      else {
        // The pause fell between two steps: it belongs to the step that ended last.
        const last = raw.stages.at(-1);
        if (last) last.paused += ms;
      }
    },
    hidden(is) {
      if (is && raw.hiddenSince === null) raw.hiddenSince = opts.wall();
      else if (!is && raw.hiddenSince !== null) {
        raw.hiddenMs += Math.max(0, opts.wall() - raw.hiddenSince);
        raw.hiddenSince = null;
      }
    },
    froze() {
      raw.rep.froze = (raw.rep.froze ?? 0) + 1;
    },
  });

  function derivePass(raw: RawPass): void {
    for (const rs of raw.stages) if (rs.t1 !== null) rs.rep.split = split(rs);
    const end = raw.done ? raw.t0 + raw.rep.totalMs : opts.perf();
    const sw = opts.sw?.(raw.t0, end);
    if (sw && sw.ms > 0) {
      raw.rep.swInstallMs = Math.round(sw.ms);
      raw.rep.swInstallState = sw.state;
    }
  }

  const api: Recorder = {
    begin({ why, manual, quiet, timerLateMs, startNotes }) {
      // (A pass that was never finished cannot happen, passes do not overlap; it is closed as cancelled rather than left "running".)
      if (cur) api.finish('cancelled', 'cancelled');
      const t0 = opts.perf();
      const rep: PassReport = {
        id: ++seq,
        startedAt: opts.wall(),
        why,
        manual,
        quiet,
        outcome: 'running',
        errorKind: null,
        lockWaitMs: 0,
        totalMs: 0,
        stages: [],
        requests: 0,
        slowest: null,
        restored: 0,
        casesSent: 0,
        photosSent: 0,
        appAgeMs: Math.round(t0),
        ...(timerLateMs && timerLateMs > 0 ? { timerLateMs: Math.round(timerLateMs) } : {}),
        ...(startNotes ? { startNotes } : {}),
      };
      cur = { rep, t0, stages: [], hiddenSince: null, hiddenMs: 0, done: false };
      stage = null;
      ring.unshift(cur);
      ring.length = Math.min(ring.length, max);
      try {
        opts.watch?.start(sinkFor(cur));
      } catch {
        /* no heartbeat on this device: the report simply has no pause line */
      }
      publish();
      return rep.id;
    },
    stage(name) {
      if (!cur) return;
      closeStage();
      const rep: StageReport = { stage: name, ms: 0, ok: true, requests: 0, slowest: null };
      stage = { rep, t0: opts.perf(), t1: null, req: [], paused: 0, lock: 0 };
      cur.stages.push(stage);
      cur.rep.stages.push(rep);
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
      if (n.kind === 'lock') {
        // Waiting for another window's sign-in renewal: a wait, not a request.
        if (stage) stage.lock += n.ms;
        return;
      }
      cur.rep.requests++;
      cur.rep.slowest = slower(cur.rep.slowest, n);
      keepRequest(cur.rep, { ...n, stage: stage?.rep.stage ?? null, at: Math.max(0, Math.round(opts.perf() - cur.t0)) });
      if (stage) {
        const end = opts.perf();
        stage.rep.requests++;
        stage.rep.slowest = slower(stage.rep.slowest, n);
        stage.req.push([end - n.ms, end]);
      }
    },
    add(c, stageName) {
      const s = stageName ? [...(cur?.rep.stages ?? [])].reverse().find((x) => x.stage === stageName) : (stage?.rep ?? cur?.rep.stages.at(-1));
      if (!s || !cur) return;
      for (const k of ['restored', 'casesSent', 'photosSent'] as const) {
        const v = c[k];
        if (v) {
          s[k] = (s[k] ?? 0) + v;
          cur.rep[k] += v;
        }
      }
    },
    retry(n) {
      if (!cur) return;
      const list = cur.rep.requestList;
      const last = list ? [...list].reverse().find((r) => r.kind === n.kind && !r.retried) : undefined;
      if (last) last.retried = n.reason;
      const all = (cur.rep.retries ??= []);
      const hit = all.find((r) => r.kind === n.kind && r.reason === n.reason);
      if (hit) {
        hit.count++;
        hit.waitMs += n.waitMs;
      } else all.push({ kind: n.kind, reason: n.reason, count: 1, waitMs: n.waitMs });
    },
    lockWait(ms) {
      if (cur) cur.rep.lockWaitMs = Math.max(0, Math.round(ms));
    },
    probe(id, ms, busy) {
      const raw = ring.find((r) => r.rep.id === id);
      if (!raw) return;
      raw.rep.storageProbeMs = Math.round(ms);
      raw.rep.storageProbeBusy = busy;
      publish();
    },
    finish(outcome, errorKind = null) {
      if (!cur) return;
      // A step that was still open when the pass ended badly is the one that failed.
      if (stage && outcome !== 'ok') {
        stage.rep.ok = false;
        stage.rep.error = errorKind ?? outcome;
      }
      closeStage();
      const raw = cur;
      try {
        opts.watch?.stop();
      } catch {
        /* nothing to undo */
      }
      if (raw.hiddenSince !== null) {
        raw.hiddenMs += Math.max(0, opts.wall() - raw.hiddenSince);
        raw.hiddenSince = null;
      }
      raw.rep.outcome = outcome;
      raw.rep.errorKind = errorKind;
      raw.rep.totalMs = Math.max(0, Math.round(opts.perf() - raw.t0));
      raw.rep.hiddenMs = Math.round(raw.hiddenMs);
      raw.done = true;
      derivePass(raw);
      cur = null;
      stage = null;
      publish();
      try {
        opts.ended?.(snapshot().find((r) => r.id === raw.rep.id) ?? { ...raw.rep });
      } catch {
        /* a listener that cannot keep the report never breaks a pass */
      }
    },
    refresh() {
      for (const raw of ring.slice(0, 3)) if (raw.done) derivePass(raw);
      publish();
    },
    list: snapshot,
    open: () => cur !== null,
  };
  return api;
}
