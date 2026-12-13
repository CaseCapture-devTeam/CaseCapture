import type { PhotoRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { beginSpan } from '@/features/drive/diag/storageTiming';

/**
 * Can this device still READ its stored pictures? Chrome keeps the Blobs of IndexedDB as separate files and, now and then, its reader
 * for those files gets stuck: the Blob still reports its size and type and an object URL can still be made, but reading its BYTES
 * fails or never ends (the picture shows as broken while the case text, names and counts look fine). Asking for one byte is the
 * cheapest way to tell. Nothing here touches the database except `probeDevice` (reads only) and nothing here ever throws.
 */

/** How long one byte may take before the picture counts as unreadable (a stuck reader hangs rather than failing). */
export const READ_TIMEOUT_MS = 4000;

/** The parts of a photo that hold picture bytes. */
export type PhotoPart = 'blob' | 'thumb' | 'orig';

/** Anything that decides whether one stored picture can be read (the real one is `canRead`; tests give their own). */
export type Reader = (blob: Blob) => Promise<boolean>;

/**
 * Is at least one byte of this Blob readable within `timeoutMs`? A rejection or a hang is "no"; an empty Blob is "no" as well
 * (a stored picture is never empty, so an empty one is a picture that was lost). A value that is not a Blob at all is not judged: true.
 */
export async function canRead(blob: Blob | null | undefined, timeoutMs = READ_TIMEOUT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // (Reading a picture file is storage work of its own kind in the Sync details timing.)
  let endSpan: (() => void) | null = null;
  try {
    if (!blob) return false;
    // Only a real Blob can have a stuck reader. Anything else stored in its place (a stand-in in a test, a value damaged some other way) is not
    // this fault and is left to the code that uses it, exactly as before picture health existed.
    if (typeof blob.slice !== 'function' || typeof blob.size !== 'number') return true;
    if (!(blob.size > 0)) return false;
    endSpan = beginSpan('pictures');
    const read = blob.slice(0, 1).arrayBuffer().then(
      (buf) => buf.byteLength > 0,
      () => false,
    );
    const hang = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    return await Promise.race([read, hang]);
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    endSpan?.();
  }
}

export type DeviceProbe = 'ok' | 'stuck' | 'empty' | 'mixed';

/** The Blobs a photo row carries for the given parts (a part that is not there is simply skipped). */
const blobsOf = (p: Partial<Pick<PhotoRecord, PhotoPart>>, parts: readonly PhotoPart[]): Blob[] => parts.map((k) => p[k]).filter((b): b is Blob => !!b);

/** Up to three keys spread over the table: the first, a middle one and the last. */
function sampleKeys(keys: readonly string[]): string[] {
  if (keys.length <= 3) return [...keys];
  return [...new Set([keys[0]!, keys[Math.floor(keys.length / 2)]!, keys[keys.length - 1]!])];
}

/**
 * Tests the device as a whole: reads up to three photo rows FRESH from the database (first, middle, last; never every row) and tries
 * to read their thumbnail and full picture. All readable -> 'ok'; none readable -> 'stuck' (the device-wide fault); no photos at
 * all -> 'empty' (nothing to judge); some readable -> 'mixed' (one damaged picture, not the device-wide fault).
 * A database that cannot even be read is not a picture fault: that error is passed on (it says nothing about the pictures).
 */
export async function probeDevice(read: Reader = canRead): Promise<DeviceProbe> {
  const keys = (await db.photos.toCollection().primaryKeys()) as string[];
  if (!keys.length) return 'empty';
  const rows = (await db.photos.bulkGet(sampleKeys(keys))).filter((r): r is PhotoRecord => !!r);
  const blobs = rows.flatMap((r) => blobsOf(r, ['thumb', 'blob']));
  if (!blobs.length) return 'empty';
  const results = await Promise.all(blobs.map((b) => read(b)));
  const good = results.filter(Boolean).length;
  return good === results.length ? 'ok' : good === 0 ? 'stuck' : 'mixed';
}

export interface UnreadableOptions {
  /** Which parts of each photo to test. Default: all three. */
  parts?: readonly PhotoPart[];
  /** How many pictures are tested at once. Default 4. */
  concurrency?: number;
  read?: Reader;
}

/**
 * The ids of the photos (from this list) with a picture that cannot be read. It stops looking once it found one in the batch under
 * way, so a stuck device answers after one timeout, not after one per picture: callers only need to know "none" or "some".
 */
export async function unreadableOf(photos: readonly Pick<PhotoRecord, 'id' | PhotoPart>[], opts: UnreadableOptions = {}): Promise<string[]> {
  const parts = opts.parts ?? (['thumb', 'blob', 'orig'] as const);
  const read = opts.read ?? canRead;
  const bad: string[] = [];
  let next = 0;
  const worker = async () => {
    while (!bad.length) {
      const p = photos[next++];
      if (!p) return;
      const results = await Promise.all(blobsOf(p, parts).map((b) => read(b)));
      // A photo with none of the asked parts (a stand-in with no picture) has nothing to read; it is not a stuck reader.
      if (results.some((ok) => !ok)) bad.push(p.id);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 4, photos.length || 1)) }, worker));
  return bad;
}
