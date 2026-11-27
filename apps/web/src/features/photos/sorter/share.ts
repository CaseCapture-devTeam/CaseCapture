import { SORTER_BATCH_MAX, SORTER_EMBED_VERSION, SORTER_EXTRA_VERSION, SORTER_MODEL_REFRESH_DAYS, sorterModelSchema, sorterExampleSchema, type PostSorterExamplesBody, type PostSorterExamplesAnswer, type SorterExample, type SorterModel } from '@casecapture/shared';
import { api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useSettings } from '@/app/stores';
import { kvGet, kvSet } from '@/storage/db';
import { fromB64 } from './embed';
import type { SharedModelView } from './decide';

/**
 * THE SHARED SORTER, DEVICE SIDE. When the dentist sets or corrects a photo's category, the device may tell the shared sorter THREE things and nothing else:
 * a numeric fingerprint of the photo (64 numbers, made here; not the photo), the photo's extra numbers (its colour measurements, the face check's numbers, the frame's shape; see
 * packages/shared/src/sorterBrain.ts), the photo's kind (face / intra / ...), the specialty id, and whether the sorter was right or was corrected.
 * Never the photo, a file name, a case id, a date or any text (the route refuses anything else). The switch "Help improve photo sorting" (Settings > Data > Privacy, on by default) stops it:
 * with it off nothing is queued, and what was waiting is thrown away.
 * The device also keeps the shared model (a few prototype fingerprints per kind, and the brain trained every night), downloaded about once a day.
 */

const QUEUE_KEY = 'sorter.queue';
const MODEL_KEY = 'sorter.model';
/** At most this many examples wait on the device (the oldest go first); one that waits more than a week is dropped. */
export const QUEUE_MAX = 100;
const QUEUE_MAX_AGE_MS = 7 * 86_400_000;
/** The kinds the shared model is used for: what a picture SHOWS. "During", "final" and the cover photo are about the case's story, not about looks. */
const SHARED_USE_KINDS = ['face', 'intra', 'opg', 'ceph', 'rad'] as const;

export const sorterShareEnabled = (): boolean => useSettings.getState().sorterShare !== false;

interface Queued extends SorterExample {
  queuedAt: number;
}

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

async function readQueue(): Promise<Queued[]> {
  const raw = await kvGet<unknown>(QUEUE_KEY, []).catch(() => []);
  return Array.isArray(raw) ? (raw as Queued[]).filter((r) => r && typeof r.queuedAt === 'number' && sorterExampleSchema.safeParse(strip(r)).success) : [];
}
const strip = ({ queuedAt: _q, ...ex }: Queued): SorterExample => ex;
const withoutExtras = ({ x: _x, ...ex }: SorterExample): SorterExample => ex;

/** Puts one example in the queue (after checking it fits the shared format). Nothing happens when the switch is off. Never throws. */
export function enqueueExample(ex: SorterExample, now: number = Date.now()): Promise<boolean> {
  if (!sorterShareEnabled()) return Promise.resolve(false);
  const ok = sorterExampleSchema.safeParse(ex);
  if (!ok.success) return Promise.resolve(false);
  return serial(async () => {
    const q = await readQueue();
    q.push({ ...ok.data, queuedAt: now });
    await kvSet(QUEUE_KEY, q.slice(-QUEUE_MAX));
    scheduleFlush();
    return true;
  }).catch(() => false);
}

export type FlushResult = 'sent' | 'nothing' | 'skipped' | 'failed';

export interface ShareDeps {
  post: (body: PostSorterExamplesBody) => Promise<PostSorterExamplesAnswer>;
  online: () => boolean;
  enabled: () => boolean;
  now: () => number;
}

const realDeps: ShareDeps = {
  post: (body) => api.sorterExamples(body),
  online: () => (typeof navigator === 'undefined' || navigator.onLine !== false) && useSession.getState().online && !!useSession.getState().user,
  enabled: sorterShareEnabled,
  now: () => Date.now(),
};

let flushing: Promise<FlushResult> | null = null;

/** Sends what is waiting, 25 at a time. With the switch off, throws the queue away instead. One send at a time. Never throws. */
export function flushExamples(deps: ShareDeps = realDeps): Promise<FlushResult> {
  if (flushing) return flushing;
  const f = doFlush(deps).finally(() => {
    if (flushing === f) flushing = null;
  });
  flushing = f;
  return f;
}

async function doFlush(deps: ShareDeps): Promise<FlushResult> {
  try {
    if (!deps.enabled()) {
      await serial(() => kvSet(QUEUE_KEY, []));
      return 'skipped';
    }
    if (!deps.online()) return 'skipped';
    let sent = false;
    for (let round = 0; round < 4; round++) {
      const now = deps.now();
      const q = (await serial(readQueue)).filter((r) => now - r.queuedAt <= QUEUE_MAX_AGE_MS);
      if (!q.length) {
        await serial(() => kvSet(QUEUE_KEY, []));
        return sent ? 'sent' : 'nothing';
      }
      const batch = q.slice(0, SORTER_BATCH_MAX);
      try {
        const withExtras = batch.some((e) => e.x);
        try {
          await deps.post({ v: SORTER_EMBED_VERSION, ...(withExtras ? { xv: SORTER_EXTRA_VERSION } : {}), examples: batch.map(strip) });
        } catch (e) {
          // an older server refuses the extra numbers (422): the same examples, without them, still teach it
          if (!withExtras || (e as { status?: number })?.status !== 422) throw e;
          await deps.post({ v: SORTER_EMBED_VERSION, examples: batch.map((q) => withoutExtras(strip(q))) });
        }
      } catch (e) {
        // a batch the server refuses for good (422: not in the shared format) is thrown away so it cannot block the queue
        if ((e as { status?: number })?.status === 422 || (e as { status?: number })?.status === 413) await serial(() => kvSet(QUEUE_KEY, q.slice(batch.length)));
        return 'failed';
      }
      await serial(() => kvSet(QUEUE_KEY, q.slice(batch.length)));
      sent = true;
      if (q.length <= batch.length) return 'sent';
    }
    return 'sent';
  } catch {
    return 'failed';
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
function scheduleFlush(ms = 20_000): void {
  if (timer !== null) return;
  timer = setTimeout(() => {
    timer = null;
    void flushExamples();
  }, ms);
}

/* ---------------------------------------------- the shared model ---------------------------------------------- */

interface StoredModel {
  model: SorterModel;
  fetchedAt: number;
}

/** The model's prototypes as the sorter uses them (decoded; only the kinds that are about looks). */
export function viewOf(model: SorterModel): SharedModelView {
  const protos: SharedModelView['protos'] = {};
  for (const kind of SHARED_USE_KINDS) {
    const entry = model.kinds[kind];
    const list = (entry?.protos ?? []).map((p) => fromB64(p)).filter((v): v is Int8Array => !!v);
    if (list.length) protos[kind] = list;
  }
  return { version: model.version, protos, brain: model.brain ?? null };
}

export interface ModelDeps {
  get: () => Promise<SorterModel>;
  online: () => boolean;
  enabled: () => boolean;
  now: () => number;
}

const realModelDeps: ModelDeps = { get: () => api.sorterModel(), online: realDeps.online, enabled: sorterShareEnabled, now: () => Date.now() };

let memo: { view: SharedModelView | null } | null = null;
let refreshing: Promise<void> | null = null;

/** Downloads the shared model when the saved one is older than a week. Quiet: a failure just keeps the old one. */
export function refreshSharedModel(deps: ModelDeps = realModelDeps): Promise<void> {
  if (refreshing) return refreshing;
  const p = (async () => {
    try {
      if (!deps.enabled() || !deps.online()) return;
      const saved = await kvGet<StoredModel | null>(MODEL_KEY, null).catch(() => null);
      const now = deps.now();
      if (saved && now - saved.fetchedAt < SORTER_MODEL_REFRESH_DAYS * 86_400_000) return;
      const parsed = sorterModelSchema.safeParse(await deps.get());
      if (!parsed.success) return;
      // an older model never replaces a newer one
      if (saved && saved.model.version > parsed.data.version) {
        await kvSet(MODEL_KEY, { model: saved.model, fetchedAt: now } satisfies StoredModel);
        return;
      }
      await kvSet(MODEL_KEY, { model: parsed.data, fetchedAt: now } satisfies StoredModel);
      memo = null;
    } catch {
      /* the saved model (if any) keeps being used */
    }
  })().finally(() => {
    refreshing = null;
  });
  refreshing = p;
  return p;
}

/** The shared model saved on this device (null when none), and a quiet refresh for next time. */
export async function loadSharedModel(deps: ModelDeps = realModelDeps): Promise<SharedModelView | null> {
  void refreshSharedModel(deps);
  if (memo) return memo.view;
  const saved = await kvGet<StoredModel | null>(MODEL_KEY, null).catch(() => null);
  const parsed = saved ? sorterModelSchema.safeParse(saved.model) : null;
  memo = { view: parsed?.success ? viewOf(parsed.data) : null };
  return memo.view;
}

/** For tests. */
export function resetShareMemory(): void {
  memo = null;
  flushing = null;
  refreshing = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

/* ---------------------------------------------- life ---------------------------------------------- */

let stopFn: (() => void) | null = null;
let runningFor: string | null = null;

/** While a dentist is signed in: sends what waits when the app is online again or goes to the background, and now and then. */
export function startSorterSharing(userId: string): void {
  if (runningFor === userId) return;
  stopSorterSharing();
  runningFor = userId;
  const onOnline = () => void flushExamples();
  const onHidden = () => {
    if (document.visibilityState === 'hidden') void flushExamples();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onHidden);
  const tick = window.setInterval(() => void flushExamples(), 15 * 60_000);
  scheduleFlush(45_000);
  stopFn = () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onHidden);
    window.clearInterval(tick);
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
}

export function stopSorterSharing(): void {
  stopFn?.();
  stopFn = null;
  runningFor = null;
}
