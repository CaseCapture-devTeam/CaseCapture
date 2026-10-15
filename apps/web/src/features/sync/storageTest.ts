import type { CaseCaptureDB } from '@/storage/db';

/**
 * "Test this device's storage": times, one after another, the few things the backup asks of this device's database, so a slow device can be told WHY it is slow
 * (its picture files? or everything?) with numbers instead of guesses. It only reads, except for one tiny settings write; it never changes a case or a picture.
 *
 * The last result is kept on this device only (the settings key starts with `drive.`, which never goes into a backup, Drive or the library) and is part of the
 * pasted Sync details text. Nothing here contains a name, a case or a picture.
 */

export type StorageStep = 'caseKeys' | 'caseRecords' | 'photoRows' | 'pictureReads' | 'tinyReads' | 'settingWrite';
export const STORAGE_STEPS: readonly StorageStep[] = ['caseKeys', 'caseRecords', 'photoRows', 'pictureReads', 'tinyReads', 'settingWrite'];

export interface StorageStepResult {
  step: StorageStep;
  /** How many things were timed (0: the device had none to try). */
  items: number;
  /** All of them together, in ms. */
  ms: number;
  /** Per item, in ms (0 when there were none). */
  perItemMs: number;
  /** A step that failed or did not answer in time: the others still ran. */
  failed?: 'error' | 'timeout';
}

export type StorageVerdict =
  /** Everything answered quickly. */
  | 'fast'
  /** The picture files answer slowly; the rest is fine: the backup avoids them, so sending should take seconds. */
  | 'picturesSlow'
  /** The small things (cases, settings) and the pictures are all slow: the device's storage itself is slow. */
  | 'allSlow'
  /** Only the small things are slow. */
  | 'smallSlow'
  /** A picture could not be read at all or did not answer in time. */
  | 'picturesStuck'
  /** Nothing to time (an empty device) and the small write was fast. */
  | 'empty'
  /** The test could not run. */
  | 'failed';

export interface StorageTestResult {
  /** When the test finished (ms since 1970). */
  at: number;
  steps: StorageStepResult[];
  verdict: StorageVerdict;
  /** The average time of one picture read, in ms (what "about N s each" in the verdict says). */
  pictureMs: number;
}

/** How many items are timed in each of the "10 of them" steps. */
export const SAMPLE = 10;
/** A step that has not answered after this long is given up (the device is not answering). */
export const STEP_TIMEOUT_MS = 15_000;
/** Per item: a read of a stored picture file, a photo row or a thumbnail copy at or above this is slow. */
export const SLOW_PICTURE_MS = 300;
/** Per item: a case record at or above this is slow; reading all case keys, or the small write, at or above their own limits is slow too. */
export const SLOW_RECORD_MS = 100;
export const SLOW_KEYS_MS = 1_000;
export const SLOW_WRITE_MS = 500;

export const STORAGE_TEST_KEY = 'drive.storageTest';

export interface StorageTestDeps {
  db: CaseCaptureDB;
  /** A clock in ms (performance.now). */
  perf?: () => number;
  /** The wall clock (Date.now). */
  now?: () => number;
  timeoutMs?: number;
  /** Reads one byte of a stored picture (how many bytes came back). Tests give their own. */
  readByte?: (blob: Blob) => Promise<number>;
  /** Told after each step, so the screen can show how far it is. */
  onStep?: (step: StorageStep, index: number) => void;
}

const readOneByte = async (blob: Blob): Promise<number> => (await blob.slice(0, 1).arrayBuffer()).byteLength;
const defaultPerf = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

type Outcome<T> = { ok: true; value: T } | { ok: false; why: 'error' | 'timeout' };

async function guarded<T>(work: () => Promise<T>, timeoutMs: number): Promise<Outcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<Outcome<T>>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, why: 'timeout' }), timeoutMs);
    });
    const run = work().then(
      (value): Outcome<T> => ({ ok: true, value }),
      (): Outcome<T> => ({ ok: false, why: 'error' }),
    );
    return await Promise.race([run, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The plain verdict, chosen by rules from the numbers alone. */
export function verdictOf(steps: readonly StorageStepResult[]): StorageVerdict {
  const by = new Map(steps.map((s) => [s.step, s]));
  const get = (k: StorageStep) => by.get(k);
  const pictures = [get('photoRows'), get('pictureReads'), get('tinyReads')].filter((s): s is StorageStepResult => !!s);
  const keys = get('caseKeys');
  const records = get('caseRecords');
  const write = get('settingWrite');

  const smallAnswered = [keys, records, write].filter((s): s is StorageStepResult => !!s && !s.failed);
  if (smallAnswered.length === 0 && pictures.every((s) => s.failed)) return 'failed';

  const reads = get('pictureReads');
  // A picture file that cannot be read at all (an error) or does not answer: that is a different trouble than slowness.
  if (reads?.failed) return 'picturesStuck';

  const smallSlow = (keys && !keys.failed && keys.ms >= SLOW_KEYS_MS) || (records && !records.failed && records.items > 0 && records.perItemMs >= SLOW_RECORD_MS) || (write && !write.failed && write.ms >= SLOW_WRITE_MS) || false;
  const pictureSlow = pictures.some((s) => !s.failed && s.items > 0 && s.perItemMs >= SLOW_PICTURE_MS);
  const nothingToTime = pictures.every((s) => s.items === 0) && (records?.items ?? 0) === 0;

  if (smallSlow && pictureSlow) return 'allSlow';
  if (pictureSlow) return 'picturesSlow';
  if (smallSlow) return 'smallSlow';
  if (nothingToTime) return 'empty';
  return 'fast';
}

/** Runs the whole test. Never throws: a step that fails is told in its row. */
export async function runStorageTest(deps: StorageTestDeps): Promise<StorageTestResult> {
  const { db } = deps;
  const perf = deps.perf ?? defaultPerf;
  const now = deps.now ?? Date.now;
  const limit = deps.timeoutMs ?? STEP_TIMEOUT_MS;
  const readByte = deps.readByte ?? readOneByte;
  const steps: StorageStepResult[] = [];
  let index = 0;

  const record = (step: StorageStep, items: number, ms: number, failed?: 'error' | 'timeout') => {
    steps.push({ step, items, ms: Math.round(ms), perItemMs: items > 0 ? Math.round((ms / items) * 10) / 10 : 0, ...(failed ? { failed } : {}) });
    deps.onStep?.(step, ++index);
  };
  /** Times one step; `work` returns how many things it handled. */
  const timed = async (step: StorageStep, work: () => Promise<number>) => {
    const t0 = perf();
    const r = await guarded(work, limit);
    const ms = perf() - t0;
    if (r.ok) record(step, r.value, ms);
    else record(step, 0, ms, r.why);
  };

  // Which ten photos: the same ones for the three picture steps (the first ten by key, so a repeat test looks at the same ones).
  let photoKeys: string[] = [];
  let rows: { blob?: Blob }[] = [];

  await timed('caseKeys', async () => (await db.cases.toCollection().primaryKeys()).length);
  await timed('caseRecords', async () => {
    const keys = (await db.cases.limit(SAMPLE).primaryKeys()) as string[];
    return (await db.cases.bulkGet(keys)).filter(Boolean).length;
  });
  await timed('photoRows', async () => {
    photoKeys = (await db.photos.limit(SAMPLE).primaryKeys()) as string[];
    // (The keys are a separate quick look; the timed part is opening the rows.)
    rows = (await db.photos.bulkGet(photoKeys)).filter((r): r is NonNullable<typeof r> => !!r);
    return rows.length;
  });
  // One byte of each picture file, one after another (the slowest thing on a tablet whose files are stuck).
  {
    const t0 = perf();
    let done = 0;
    let failed: 'error' | 'timeout' | undefined;
    for (const row of rows) {
      const blob = row.blob;
      if (!blob || !(blob.size > 0)) continue;
      const r = await guarded(() => readByte(blob), limit);
      if (!r.ok) {
        failed = r.why;
        break;
      }
      done++;
    }
    record('pictureReads', done, perf() - t0, failed);
  }
  await timed('tinyReads', async () => (await db.photoTiny.bulkGet(photoKeys)).filter(Boolean).length);
  {
    const t0 = perf();
    const r = await guarded(() => db.kv.put({ key: 'drive.storageTest.write', value: now() }), limit);
    record('settingWrite', r.ok ? 1 : 0, perf() - t0, r.ok ? undefined : r.why);
  }

  const result: StorageTestResult = {
    at: now(),
    steps,
    verdict: verdictOf(steps),
    pictureMs: Math.round(steps.find((s) => s.step === 'pictureReads')?.perItemMs ?? 0),
  };
  await keepStorageTest(db, result);
  return result;
}

/** Keeps the last result on this device. Never throws. */
export async function keepStorageTest(db: CaseCaptureDB, result: StorageTestResult): Promise<void> {
  try {
    await db.kv.put({ key: STORAGE_TEST_KEY, value: result });
  } catch {
    /* a result that cannot be kept is still shown */
  }
}

/** The last result kept on this device, or null. Never throws. */
export async function lastStorageTest(db: CaseCaptureDB): Promise<StorageTestResult | null> {
  try {
    const v = (await db.kv.get(STORAGE_TEST_KEY))?.value as StorageTestResult | undefined;
    return v && Array.isArray(v.steps) && typeof v.at === 'number' ? v : null;
  } catch {
    return null;
  }
}
