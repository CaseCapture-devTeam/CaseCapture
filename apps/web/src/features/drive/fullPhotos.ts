import type { PhotoRecord } from '@/domain/types';
import type { CaseCaptureDB } from '@/storage/db';
import { syncRowOf, withSync } from '@/storage/photoSync';
import { AuthExpired, Cancelled, NotFound, Offline, type BackupProvider } from './provider';
import { origSizeOfSignature, photoSignature } from './serialize';

/**
 * Phase two of a restore from Google Drive: the full-size images (and, for a photo that was edited, its untouched original).
 *
 * A restore brings a case back with only the thumbnails (fast, small); each such photo is `pending`: its `blob` is the thumbnail.
 * `ensureFullPhotos` downloads the real images for one case and puts them in place. It is NOT an edit: it never changes `updatedAt`
 * and never marks the photo as waiting for backup (the image is exactly what Drive already has).
 *
 * It is a hard gate in front of everything that needs the real image (making a file, the .ccbackup export, duplicating a case,
 * reading text from an X-ray): those call it, wait, and stop with a clear message when it cannot finish.
 */

export type FullPhotosFailure =
  /** No internet. */
  | 'offline'
  /** Google Drive is not connected on this device (any more): the images cannot be fetched. */
  | 'not_connected'
  /** Google no longer accepts the sign-in: reconnect. */
  | 'auth'
  /** The image is no longer in the dentist's Google Drive. */
  | 'missing'
  /** Anything else (Google had a problem): try again. */
  | 'failed';

export class FullPhotosError extends Error {
  constructor(
    readonly reason: FullPhotosFailure,
    /** How many photos could not be completed. */
    readonly count = 0,
  ) {
    super(`Full-size photos could not be downloaded (${reason}).`);
    this.name = 'FullPhotosError';
  }
}

export interface FullPhotoSource {
  provider: BackupProvider;
  db: CaseCaptureDB;
  isOnline: () => boolean;
  /** Renews the sign-in once when Google refuses it. */
  refreshAuth?: () => Promise<unknown>;
}

let source: FullPhotoSource | null = null;
/** The lifecycle registers where the images come from while Drive is connected, and removes it on disconnect. */
export function setFullPhotoSource(next: FullPhotoSource | null): void {
  source = next;
}
export const hasFullPhotoSource = (): boolean => source !== null;

export interface EnsureOptions {
  /** `done` of `total` photos of this case. */
  onProgress?: (done: number, total: number) => void;
  /** Only these photos (default: every pending photo of the case). */
  photoIds?: readonly string[];
}

/** Pending photos of a case (their rows, without waiting for anything else). */
export async function pendingPhotosOf(database: CaseCaptureDB, caseId: string): Promise<PhotoRecord[]> {
  return (await database.photos.where('caseId').equals(caseId).toArray()).filter((p) => p.pending);
}

/** One download per case at a time: a second caller (the editor and the export button) joins the first one. */
const inflight = new Map<string, { promise: Promise<void>; listeners: Set<NonNullable<EnsureOptions['onProgress']>>; last: [number, number] | null }>();

/**
 * Makes sure the full images of a case's pending photos are on this device. Resolves when none is pending any more (instantly when
 * none was). Throws `FullPhotosError` when it cannot: offline, Drive not connected, sign-in expired, an image gone from Drive.
 * Safe to repeat: what was downloaded stays, so a second call carries on with what is left.
 */
export async function ensureFullPhotos(caseId: string, opts: EnsureOptions = {}): Promise<void> {
  const src = source;
  const pending = await pendingPhotosOf(src?.db ?? (await import('@/storage/db')).db, caseId);
  const wanted = opts.photoIds ? pending.filter((p) => opts.photoIds!.includes(p.id)) : pending;
  if (wanted.length === 0) return;
  if (!src) throw new FullPhotosError('not_connected', wanted.length);
  if (!src.isOnline()) throw new FullPhotosError('offline', wanted.length);

  const running = inflight.get(caseId);
  if (running) {
    if (opts.onProgress) {
      running.listeners.add(opts.onProgress);
      if (running.last) opts.onProgress(...running.last);
    }
    await running.promise;
    // The joined download may not have covered the photos this caller asked for (or may have failed): look again.
    if ((await pendingPhotosOf(src.db, caseId)).some((p) => wanted.some((w) => w.id === p.id))) return ensureFullPhotos(caseId, opts);
    return;
  }

  const entry = { promise: Promise.resolve(), listeners: new Set<NonNullable<EnsureOptions['onProgress']>>(), last: null as [number, number] | null };
  if (opts.onProgress) entry.listeners.add(opts.onProgress);
  const report = (done: number, total: number) => {
    entry.last = [done, total];
    for (const l of entry.listeners) l(done, total);
  };
  entry.promise = download(src, caseId, wanted, report).finally(() => inflight.delete(caseId));
  inflight.set(caseId, entry);
  await entry.promise;
}

function toFailure(e: unknown, count: number): FullPhotosError {
  if (e instanceof FullPhotosError) return e;
  if (e instanceof Offline) return new FullPhotosError('offline', count);
  if (e instanceof AuthExpired) return new FullPhotosError('auth', count);
  if (e instanceof Cancelled) return new FullPhotosError('not_connected', count);
  return new FullPhotosError('failed', count);
}

async function download(src: FullPhotoSource, caseId: string, wanted: PhotoRecord[], report: (done: number, total: number) => void): Promise<void> {
  const { provider, db } = src;
  const total = wanted.length;
  let done = 0;
  let missing = 0;
  // Downloads that do not match what Drive's case file says the image is (cut short, or an older image than the case now has).
  let wrong = 0;
  report(0, total);

  const work = async () => {
    // One request finds every full image of the case (where the provider can), so each download needs no search.
    let ids = new Map<string, string>();
    if (provider.listPhotoFiles) ids = await provider.listPhotoFiles(caseId, 'full');
    // Edited photos also bring back their untouched original (so they can be edited again and reset).
    if (provider.listPhotoFiles && wanted.some((p) => p.edit)) await provider.listPhotoFiles(caseId, 'orig');
    let next = 0;
    let failure: unknown = null;
    const worker = async () => {
      while (failure === null && next < wanted.length) {
        const p = wanted[next++]!;
        try {
          const blob = await provider.getPhoto(caseId, p.id, 'full');
          let orig: Blob | null = null;
          if (blob && p.edit) {
            try {
              orig = await provider.getPhoto(caseId, p.id, 'orig');
            } catch (e) {
              // Without its original an edited photo is still a good picture: it just cannot be edited again (see below).
              if (!(e instanceof NotFound)) throw e;
            }
          }
          if (!blob) {
            missing++;
          } else {
            await db.transaction('rw', db.photos, db.photoSync, async () => {
              const stored = await db.photos.get(p.id);
              const row = stored ? (await withSync(db, [stored]))[0] : undefined;
              // Gone, or replaced by the dentist meanwhile (then it is no longer pending): nothing to do.
              if (!row || !row.pending) return;
              // The first part of the signature is the image's size in bytes: a different size is a damaged or outdated download.
              const expected = Number(row.driveSig?.split(':')[0]);
              if (Number.isFinite(expected) && row.driveSig && expected !== blob.size) {
                wrong++;
                return;
              }
              const expectedOrig = origSizeOfSignature(row.driveSig);
              if (orig && expectedOrig !== undefined && expectedOrig !== orig.size) {
                wrong++;
                return;
              }
              const next: PhotoRecord = { ...row, blob, pending: false, driveFileId: ids.get(p.id) ?? row.driveFileId ?? null };
              if (row.edit) {
                if (orig) next.orig = orig;
                else delete next.edit; // no original in Drive: the picture stays, the edit history cannot
              }
              // What Drive holds for this photo is exactly these two images, so the upload engine sees nothing to send. (When the
              // thumbnail is still a stand-in, the signature stays the one Drive's case file gave.)
              if (!row.thumbPlaceholder) next.driveSig = photoSignature(next);
              await db.photos.put(next);
              await db.photoSync.put(syncRowOf(next));
            });
          }
          report(++done, total);
        } catch (e) {
          if (e instanceof NotFound) {
            missing++;
            report(++done, total);
          } else {
            failure ??= e;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, wanted.length) }, worker));
    if (failure !== null) throw failure;
  };

  try {
    try {
      await work();
    } catch (e) {
      // One renewal of the sign-in, then once more.
      if (e instanceof AuthExpired && src.refreshAuth) {
        await src.refreshAuth();
        missing = 0;
        wrong = 0;
        await work();
      } else {
        throw e;
      }
    }
  } catch (e) {
    throw toFailure(e, total - done);
  }
  if (missing > 0) throw new FullPhotosError('missing', missing);
  if (wrong > 0) throw new FullPhotosError('failed', wrong);
}

/** Every case that has pending photos, with how many (for the .ccbackup export and the background download). */
export async function casesWithPendingPhotos(database: CaseCaptureDB): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  await database.photos.each((p) => {
    if (p.pending) out.set(p.caseId, (out.get(p.caseId) ?? 0) + 1);
  });
  return out;
}

/** How many photos on this device are still small previews (0 when the database cannot be read). */
export async function countPendingPhotos(): Promise<number> {
  try {
    return await (source?.db ?? (await import('@/storage/db')).db).photos.filter((p) => !!p.pending).count();
  } catch {
    return 0;
  }
}

/** The same gate for the whole device (the manual .ccbackup file must hold the real images, so it fetches them first). */
export async function ensureAllFullPhotos(onProgress?: (done: number, total: number) => void): Promise<void> {
  const database = source?.db ?? (await import('@/storage/db')).db;
  const byCase = await casesWithPendingPhotos(database);
  if (byCase.size === 0) return;
  const total = [...byCase.values()].reduce((a, b) => a + b, 0);
  let base = 0;
  for (const [caseId, count] of byCase) {
    await ensureFullPhotos(caseId, { onProgress: (done) => onProgress?.(base + done, total) });
    base += count;
  }
}

/* ------------------------------ slowly, in the background ------------------------------ */

/** At most this many cases are completed in the background per session (the rest are fetched when the dentist opens them). */
export const BACKGROUND_CASES_PER_SESSION = 5;
const attempted = new Set<string>();
/**
 * Cases whose big files were NOT (all) in Drive when asked for, with when and how many times: the other device sends the thumbnails and the case file first and the
 * big files a few seconds after, so a first try that finds nothing is normal and is repeated soon (15 s, 45 s, 2 min, 5 min), then left to the dentist opening the case.
 */
const notThereYet = new Map<string, { at: number; tries: number }>();
const RETRY_AFTER_MS = [15_000, 45_000, 120_000, 300_000] as const;
const retryWait = (tries: number): number | null => RETRY_AFTER_MS[tries - 1] ?? null;
/** How long until a background fetch that found big files missing should try again (null: nothing to retry). Cases already retried 4 times are left alone. */
export function nextBackgroundRetryMs(now: number = Date.now()): number | null {
  let soonest: number | null = null;
  for (const e of notThereYet.values()) {
    const wait = retryWait(e.tries);
    if (wait === null) continue;
    const left = Math.max(0, e.at + wait - now);
    if (soonest === null || left < soonest) soonest = left;
  }
  return soonest;
}

interface ConnectionLike {
  saveData?: boolean;
  type?: string;
}

/** Is it a good moment to download pictures nobody asked for yet? Unknown (no Network Information API) counts as yes. */
export function backgroundDownloadAllowed(connection: ConnectionLike | undefined | null): boolean {
  if (!connection) return true;
  if (connection.saveData) return false;
  return connection.type !== 'cellular';
}

export interface BackgroundOptions {
  connection?: ConnectionLike | null;
  /** Waits for a quiet moment between cases (default: `requestIdleCallback`, else a short pause). */
  idle?: () => Promise<void>;
  /** Cases that must not be touched now (open in the editor: that one downloads by itself). */
  skip?: (caseId: string) => boolean;
}

const idleMoment = (): Promise<void> =>
  new Promise((resolve) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => resolve(), { timeout: 10_000 });
    else setTimeout(resolve, 2_000);
  });

/**
 * Best effort and bounded: downloads the full images of the most recently updated cases that still have pending photos, one case
 * at a time while idle, only on an unmetered connection (when the browser can tell), and at most five cases per session.
 * Stops quietly at the first problem (offline, sign-in); never throws.
 */
export async function downloadPendingInBackground(opts: BackgroundOptions = {}): Promise<number> {
  const src = source;
  if (!src) return 0;
  const connection = opts.connection !== undefined ? opts.connection : (typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: ConnectionLike }).connection : undefined);
  if (!backgroundDownloadAllowed(connection)) return 0;
  let finished = 0;
  try {
    const pending = await casesWithPendingPhotos(src.db);
    if (pending.size === 0) return 0;
    const rows = (await src.db.cases.bulkGet([...pending.keys()])).filter((c): c is NonNullable<typeof c> => !!c);
    rows.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const c of rows) {
      const retry = notThereYet.get(c.id);
      const retryDue = !!retry && (retryWait(retry.tries) ?? Infinity) <= Date.now() - retry.at;
      if (attempted.size >= BACKGROUND_CASES_PER_SESSION && !attempted.has(c.id)) break;
      if ((attempted.has(c.id) && !retryDue) || opts.skip?.(c.id)) continue;
      attempted.add(c.id);
      await (opts.idle ?? idleMoment)();
      if (source !== src || !src.isOnline()) break;
      try {
        await ensureFullPhotos(c.id);
        notThereYet.delete(c.id);
        finished++;
      } catch (e) {
        // The big files are not (all) there yet, or came wrong: tried again soon; the other cases go on. Anything else (offline, signed out) ends the round.
        if (e instanceof FullPhotosError && (e.reason === 'missing' || e.reason === 'failed')) notThereYet.set(c.id, { at: Date.now(), tries: (retry?.tries ?? 0) + 1 });
        else throw e;
      }
    }
  } catch {
    /* offline, signed out or Drive trouble: the dentist's own actions download what they need */
  }
  return finished;
}

/** For tests: forget what the session already tried. */
export function resetBackgroundSession(): void {
  attempted.clear();
  notThereYet.clear();
}
