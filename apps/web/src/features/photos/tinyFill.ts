import { isBusy } from '@/app/busy';
import { db as liveDb, type CaseCaptureDB } from '@/storage/db';
import { useDrive } from '@/features/drive/store';
import type { PhotoRecord } from '@/domain/types';
import { TINY_ROW_MAX_BYTES, hasFreshTiny, isTinyKey, rowTextBytes, thumbKey } from './tiny';
import { tinyFields, type TinyFields } from './tinyBuild';

/**
 * The background filler of the display copy of every thumbnail (`PhotoRecord.tiny`, see tiny.ts). It finds photo rows with no copy, or a
 * copy of another thumbnail, and writes the three fields (and nothing else). It is NOT a change to the photo: `updatedAt`, the Drive
 * bookkeeping and the photo's signature are never touched, and the Drive engine ignores a write that holds only these fields (isDriveOnly).
 *
 * It reads a thumbnail's bytes OUTSIDE any database transaction (waiting for a blob inside one would end the transaction), a few rows at a
 * time, and gives the app room between batches. It never throws into the app; a thumbnail it cannot read now is simply tried again later.
 */

/** Rows read per page / batch. */
export const FILL_PAGE = 20;
/** After the app starts, and after photos are added or changed, wait this long (the browser must also be idle) before filling. */
export const FILL_START_DELAY_MS = 4_000;
export const FILL_DEBOUNCE_MS = 3_000;
/** Busy (an import or export is running) or a Drive restore is running: look again after this long. */
export const FILL_PAUSED_RETRY_MS = 15_000;
/** A thumbnail that could not be read: try again after this long, doubling each time up to the maximum, and stop after a few tries per session. */
export const FILL_RETRY_BASE_MS = 60_000;
export const FILL_RETRY_MAX_MS = 10 * 60_000;
export const FILL_MAX_TRIES = 4;
const YIELD_MS = 25;

export interface FillResult {
  /** Copies written. */
  filled: number;
  /** Rows whose thumbnail could not be read (or drawn) just now: worth trying again later. */
  skipped: string[];
  /** The run stopped early (busy, restore running, stopped): the ids it had not reached (null for a sweep over every row). */
  paused: boolean;
  rest: string[] | null;
}

export interface FillDeps {
  database: CaseCaptureDB;
  /** True while the work must wait (a long job is running, or a Drive restore). */
  paused: () => boolean;
  /** True once the filler was stopped (sign-out) or the database was swapped. */
  stopped: () => boolean;
  /** Give the rest of the app room between batches. */
  breathe: () => Promise<void>;
}

/** Is there anything to do for this row? (A row that is not a picture, or is too big for the copy, has nothing to do.) */
export function needsTiny(row: PhotoRecord): boolean {
  if (!row.thumb || typeof (row.thumb as Blob).size !== 'number') return false;
  if (hasFreshTiny(row)) return false;
  return rowTextBytes(row) <= TINY_ROW_MAX_BYTES;
}

/**
 * One pass. `ids` null = every photo row of the database (paged by key, never all at once); otherwise just those rows.
 * Safe to call at any time: it only ever writes `tiny`, `tinyType` and `tinyOf`, and only when the thumbnail is still the one it read.
 */
export async function fillTiny(deps: FillDeps, ids: readonly string[] | null): Promise<FillResult> {
  const { database } = deps;
  const out: FillResult = { filled: 0, skipped: [], paused: false, rest: null };
  const halt = () => deps.stopped() || deps.paused();

  interface Write {
    id: string;
    key: string;
    fields: TinyFields;
  }

  /** Read a thumbnail and make its copy (no database write, no transaction). Null: nothing to do, or it could not be read now (then it is in `skipped`). */
  async function prepare(row: PhotoRecord): Promise<Write | null> {
    if (!needsTiny(row)) return null;
    let fields: TinyFields | null;
    try {
      fields = await tinyFields(row);
    } catch {
      fields = null;
    }
    if (!fields) {
      out.skipped.push(row.id);
      return null;
    }
    return { id: row.id, key: thumbKey(row), fields };
  }

  /**
   * Write the copies of one batch in ONE short transaction (the screens are told about a batch once, not once per photo), each only if its
   * thumbnail is still the one the copy was made from (it may have been replaced while the bytes were read). Only the three fields are written.
   */
  async function commit(writes: Write[]): Promise<void> {
    if (writes.length === 0) return;
    try {
      await database.transaction('rw', database.photos, async () => {
        for (const w of writes) {
          const cur = await database.photos.get(w.id);
          if (!cur || thumbKey(cur) !== w.key) continue;
          await database.photos.update(w.id, { tiny: w.fields.tiny, tinyType: w.fields.tinyType, tinyOf: w.fields.tinyOf });
          out.filled++;
        }
      });
    } catch {
      /* a row is gone or the database is closing: nothing to do */
    }
  }

  async function batch(rows: readonly (PhotoRecord | undefined)[]): Promise<void> {
    const writes: Write[] = [];
    for (const row of rows) {
      if (!row) continue;
      const w = await prepare(row);
      if (w) writes.push(w);
    }
    await commit(writes);
  }

  try {
    if (ids) {
      for (let i = 0; i < ids.length; i += FILL_PAGE) {
        if (halt()) {
          out.paused = true;
          out.rest = ids.slice(i) as string[];
          return out;
        }
        const rows = await database.photos.bulkGet(ids.slice(i, i + FILL_PAGE) as string[]);
        await batch(rows);
        await deps.breathe();
      }
      return out;
    }
    let after: string | undefined;
    for (;;) {
      if (halt()) {
        out.paused = true;
        return out;
      }
      const rows = await (after === undefined ? database.photos.toCollection() : database.photos.where('id').above(after)).limit(FILL_PAGE).toArray();
      if (rows.length === 0) return out;
      await batch(rows);
      after = rows[rows.length - 1]!.id;
      await deps.breathe();
    }
  } catch {
    // The database closed under us (sign-out) or could not be read: the next run starts again.
    out.paused = true;
    return out;
  }
}

/* ------------------------------ the running filler ------------------------------ */

export interface TinyFillerOptions {
  getDb?: () => CaseCaptureDB;
  isPaused?: () => boolean;
  startDelayMs?: number;
  debounceMs?: number;
  pausedRetryMs?: number;
  retryBaseMs?: number;
  breatheMs?: number;
  /** Run `fn` when the app is idle; returns the cancel function. */
  idle?: (fn: () => void) => () => void;
}

const browserIdle = (fn: () => void): (() => void) => {
  if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
    const h = requestIdleCallback(fn, { timeout: 10_000 });
    return () => cancelIdleCallback(h);
  }
  const h = setTimeout(fn, 0);
  return () => clearTimeout(h);
};

const driveRestoring = (): boolean => {
  try {
    const s = useDrive.getState();
    return s.status === 'restoring' || s.restoreWanted || s.restore !== null;
  } catch {
    return false;
  }
};

export interface TinyFiller {
  start: () => void;
  stop: () => void;
  /** Run one pass now (what is queued, or every row on the first run after `start`); resolves when it ends. For tests and for "fill it now". */
  runNow: () => Promise<FillResult | null>;
}

export function createTinyFiller(opts: TinyFillerOptions = {}): TinyFiller {
  const getDb = opts.getDb ?? (() => liveDb);
  const isPaused = opts.isPaused ?? (() => isBusy() || driveRestoring());
  const startDelay = opts.startDelayMs ?? FILL_START_DELAY_MS;
  const debounce = opts.debounceMs ?? FILL_DEBOUNCE_MS;
  const pausedRetry = opts.pausedRetryMs ?? FILL_PAUSED_RETRY_MS;
  const retryBase = opts.retryBaseMs ?? FILL_RETRY_BASE_MS;
  const breatheMs = opts.breatheMs ?? YIELD_MS;
  const idle = opts.idle ?? browserIdle;

  let database: CaseCaptureDB | null = null;
  let stopped = true;
  let sweep = false;
  const dirty = new Set<string>();
  const retry = new Set<string>();
  const tries = new Map<string, number>();
  let retryDelay = retryBase;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleRun: (() => void) | null = null;
  let running: Promise<FillResult | null> | null = null;
  const unsubs: (() => void)[] = [];

  function schedule(ms: number) {
    if (stopped) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      cancelIdleRun?.();
      cancelIdleRun = idle(() => {
        cancelIdleRun = null;
        void runNow();
      });
    }, ms);
  }

  function runNow(): Promise<FillResult | null> {
    if (stopped || !database) return Promise.resolve(null);
    if (running) return running;
    const current = database;
    const work = async (): Promise<FillResult | null> => {
      try {
        if (isPaused()) {
          schedule(pausedRetry);
          return null;
        }
        const doSweep = sweep;
        sweep = false;
        const ids = doSweep ? null : [...new Set([...dirty, ...retry])];
        dirty.clear();
        retry.clear();
        if (ids && ids.length === 0) return null;
        const result = await fillTiny(
          {
            database: current,
            paused: isPaused,
            stopped: () => stopped || getDb() !== current,
            breathe: () => new Promise((r) => setTimeout(r, breatheMs)),
          },
          ids,
        );
        if (stopped) return result;
        if (result.paused) {
          // Not finished: pick up what was left (a sweep is simply made again).
          if (doSweep || result.rest === null) sweep = true;
          for (const id of result.rest ?? []) dirty.add(id);
          schedule(pausedRetry);
        }
        for (const id of result.skipped) {
          const n = (tries.get(id) ?? 0) + 1;
          tries.set(id, n);
          if (n < FILL_MAX_TRIES) retry.add(id);
        }
        if (retry.size > 0) {
          schedule(retryDelay);
          retryDelay = Math.min(retryDelay * 2, FILL_RETRY_MAX_MS);
        } else if (result.skipped.length === 0) {
          retryDelay = retryBase;
        }
        return result;
      } catch {
        return null; // never into the app
      }
    };
    const run: Promise<FillResult | null> = work().finally(() => {
      // (after `running` is set below: a pass that ends at once must still clear it)
      if (running === run) running = null;
      if (!stopped && (dirty.size > 0 || sweep) && timer === null) schedule(debounce);
    });
    running = run;
    return run;
  }

  // A photo that arrives or changes is looked at again soon. The filler's own write (only the copy's fields) must not start another round.
  const onCreating = (primKey: unknown) => {
    if (stopped || typeof primKey !== 'string') return;
    dirty.add(primKey);
    schedule(debounce);
  };
  const onUpdating = (mods: Record<string, unknown>, primKey: unknown) => {
    if (stopped || typeof primKey !== 'string') return;
    const keys = Object.keys(mods ?? {});
    if (keys.length > 0 && keys.every(isTinyKey)) return;
    dirty.add(primKey);
    schedule(debounce);
  };

  return {
    start() {
      this.stop();
      database = getDb();
      stopped = false;
      sweep = true;
      retryDelay = retryBase;
      tries.clear();
      const table = database.photos as unknown as { hook: (event: string, fn?: (...a: never[]) => void) => { unsubscribe: (fn: (...a: never[]) => void) => void } };
      for (const [kind, fn] of [['creating', onCreating], ['updating', onUpdating]] as const) {
        try {
          table.hook(kind, fn as (...a: never[]) => void);
          unsubs.push(() => table.hook(kind).unsubscribe(fn as (...a: never[]) => void));
        } catch {
          /* the database cannot be hooked (closed): the startup pass still runs */
        }
      }
      schedule(startDelay);
    },
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      cancelIdleRun?.();
      cancelIdleRun = null;
      for (const off of unsubs.splice(0)) {
        try {
          off();
        } catch {
          /* the database is already closed */
        }
      }
      dirty.clear();
      retry.clear();
      sweep = false;
      database = null;
    },
    runNow,
  };
}

let filler: TinyFiller | null = null;

/** Start (or restart, for the database that is open now) the background filler: called when the signed-in dentist's data is loaded. */
export function startTinyFill(): void {
  filler ??= createTinyFiller();
  filler.start();
}

/** Stop it (sign-out): no timers, no hooks, nothing queued. */
export function stopTinyFill(): void {
  filler?.stop();
}
