import { isBusy } from '@/app/busy';
import { db as liveDb, type CaseCaptureDB } from '@/storage/db';
import { useDrive } from '@/features/drive/store';
import type { PhotoRecord } from '@/domain/types';
import { thumbKey } from './tiny';
import { tinyFields, type TinyFields } from './tinyBuild';

/**
 * The background filler of the display copy of every thumbnail (the `photoTiny` table, see tiny.ts). It WRITES THAT TABLE ONLY: it never writes the
 * `photos` table, so it is not a change of any photo (no `updatedAt`, no Drive bookkeeping, no Drive pass, no screen's query on photos runs again).
 *
 * Work is found from keys: the photos' primary keys against the `photoTiny` primary keys, a page at a time (a photo without a copy needs one, a copy
 * without a photo is removed). The one case a key cannot show, a thumbnail that was REPLACED, is found through the Dexie hooks on `photos`
 * (a creating, a deleting, or an updating that touches `thumb`/`w`/`h` queues that photo), and a copy of another thumbnail is never shown anyway.
 * A thumbnail's bytes are read OUTSIDE any database transaction (waiting for a blob inside one would end it), a few rows at a time, with room for
 * the app between batches. Never throws into the app; a thumbnail it cannot read now is simply tried again later.
 */

/** Rows read per batch. */
export const FILL_PAGE = 20;
/** Keys read per page when looking for work (keys are tiny). */
export const FILL_KEY_PAGE = 200;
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
  /** Copies removed because their photo is gone. */
  removed: number;
  /** Photos whose thumbnail could not be read (or drawn) just now: worth trying again later. */
  skipped: string[];
  /** The run stopped early (busy, restore running, stopped). */
  paused: boolean;
  /** The ids it had not reached (null for a sweep). */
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

/** Is there a picture to copy for this row? (A row that is not a picture has nothing to do.) */
export function needsTiny(row: PhotoRecord): boolean {
  return !!row.thumb && typeof (row.thumb as Blob).size === 'number';
}

/**
 * One pass. `ids` null = a sweep over the keys of every photo and every copy (paged, never the rows); otherwise just those photos
 * (made, refreshed when the copy belongs to another thumbnail, or removed when the photo is gone).
 */
export async function fillTiny(deps: FillDeps, ids: readonly string[] | null): Promise<FillResult> {
  const { database } = deps;
  const out: FillResult = { filled: 0, removed: 0, skipped: [], paused: false, rest: null };
  const halt = () => deps.stopped() || deps.paused();

  /** Read the thumbnails and make the copies (no database write, no transaction), then write the batch to `photoTiny` only. */
  async function make(rows: readonly PhotoRecord[]): Promise<void> {
    const writes: { id: string; key: string; fields: TinyFields }[] = [];
    for (const row of rows) {
      if (!needsTiny(row)) continue;
      let fields: TinyFields | null;
      try {
        fields = await tinyFields(row);
      } catch {
        fields = null;
      }
      if (!fields) out.skipped.push(row.id);
      else writes.push({ id: row.id, key: thumbKey(row), fields });
    }
    if (writes.length === 0) return;
    try {
      // Only for photos whose thumbnail is still the one the copy was made from (it may have been replaced while the bytes were read).
      const now = await database.photos.bulkGet(writes.map((w) => w.id));
      const keep = writes.filter((w, i) => {
        const cur = now[i];
        return !!cur && thumbKey(cur) === w.key;
      });
      if (keep.length === 0) return;
      await database.photoTiny.bulkPut(keep.map((w) => ({ id: w.id, bytes: w.fields.tiny, type: w.fields.tinyType, of: w.fields.tinyOf })));
      out.filled += keep.length;
    } catch {
      /* the database is closing or a row is gone: the next run starts again */
    }
  }

  /** Queued photos: gone ones lose their copy, the others get one when they have none or have one of another thumbnail. */
  async function queued(batch: string[]): Promise<void> {
    const rows = await database.photos.bulkGet(batch);
    const gone = batch.filter((_, i) => !rows[i]);
    if (gone.length) {
      await database.photoTiny.bulkDelete(gone);
      out.removed += gone.length;
    }
    const present = rows.filter((r): r is PhotoRecord => !!r);
    const copies = await database.photoTiny.bulkGet(present.map((r) => r.id));
    await make(present.filter((r, i) => !(copies[i] && copies[i]!.of === thumbKey(r))));
  }

  try {
    if (ids) {
      for (let i = 0; i < ids.length; i += FILL_PAGE) {
        if (halt()) {
          out.paused = true;
          out.rest = ids.slice(i) as string[];
          return out;
        }
        await queued(ids.slice(i, i + FILL_PAGE) as string[]);
        await deps.breathe();
      }
      return out;
    }

    // 1. A photo without a copy: the photo keys of a page against the copy keys of the same key range.
    let after: string | undefined;
    for (;;) {
      if (halt()) {
        out.paused = true;
        return out;
      }
      const photoKeys = (await (after === undefined ? database.photos.toCollection() : database.photos.where('id').above(after)).limit(FILL_KEY_PAGE).primaryKeys()) as string[];
      if (photoKeys.length === 0) break;
      const have = new Set((await database.photoTiny.where('id').between(photoKeys[0]!, photoKeys[photoKeys.length - 1]!, true, true).primaryKeys()) as string[]);
      const missing = photoKeys.filter((k) => !have.has(k));
      for (let i = 0; i < missing.length; i += FILL_PAGE) {
        if (halt()) {
          out.paused = true;
          return out;
        }
        await make((await database.photos.bulkGet(missing.slice(i, i + FILL_PAGE))).filter((r): r is PhotoRecord => !!r));
        await deps.breathe();
      }
      after = photoKeys[photoKeys.length - 1];
      await deps.breathe();
    }

    // 2. A copy without a photo (deleted photo, case deleted for good): removed.
    let afterCopy: string | undefined;
    for (;;) {
      if (halt()) {
        out.paused = true;
        return out;
      }
      const copyKeys = (await (afterCopy === undefined ? database.photoTiny.toCollection() : database.photoTiny.where('id').above(afterCopy)).limit(FILL_KEY_PAGE).primaryKeys()) as string[];
      if (copyKeys.length === 0) break;
      const alive = new Set((await database.photos.where('id').anyOf(copyKeys).primaryKeys()) as string[]);
      const orphans = copyKeys.filter((k) => !alive.has(k));
      if (orphans.length) {
        await database.photoTiny.bulkDelete(orphans);
        out.removed += orphans.length;
      }
      afterCopy = copyKeys[copyKeys.length - 1];
      await deps.breathe();
    }
    return out;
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
  /** `after`: the first pass waits for this too (the app's calm start, see app/calmStart.ts); the hooks that note new photos are installed at once. */
  start: (after?: Promise<void>) => void;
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
  /** Counts the starts, so a start that waited for the calm start does nothing if the filler was stopped or restarted meanwhile. */
  let generation = 0;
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

  // A photo that arrives, goes, or gets another thumbnail is looked at soon. The filler writes only `photoTiny`, which these hooks (on `photos`) never see.
  const queue = (primKey: unknown) => {
    if (stopped || typeof primKey !== 'string') return;
    dirty.add(primKey);
    schedule(debounce);
  };
  const onCreating = (primKey: unknown) => queue(primKey);
  const onDeleting = (primKey: unknown) => queue(primKey);
  const onUpdating = (mods: Record<string, unknown>, primKey: unknown) => {
    if (Object.keys(mods ?? {}).some((k) => k === 'w' || k === 'h' || k === 'thumb' || k.startsWith('thumb.'))) queue(primKey);
  };

  return {
    start(after) {
      this.stop();
      database = getDb();
      stopped = false;
      const run = ++generation;
      sweep = true;
      retryDelay = retryBase;
      tries.clear();
      const table = database.photos as unknown as { hook: (event: string, fn?: (...a: never[]) => void) => { unsubscribe: (fn: (...a: never[]) => void) => void } };
      for (const [kind, fn] of [['creating', onCreating], ['updating', onUpdating], ['deleting', onDeleting]] as const) {
        try {
          table.hook(kind, fn as (...a: never[]) => void);
          unsubs.push(() => table.hook(kind).unsubscribe(fn as (...a: never[]) => void));
        } catch {
          /* the database cannot be hooked (closed): the startup pass still runs */
        }
      }
      if (after) {
        void after.then(() => {
          if (!stopped && run === generation) schedule(startDelay);
        });
      } else schedule(startDelay);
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
export function startTinyFill(after?: Promise<void>): void {
  filler ??= createTinyFiller();
  filler.start(after);
}

/** Stop it (sign-out): no timers, no hooks, nothing queued. */
export function stopTinyFill(): void {
  filler?.stop();
}
