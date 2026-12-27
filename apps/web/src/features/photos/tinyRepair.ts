import { db } from '@/storage/db';
import type { PhotoRecord } from '@/domain/types';
import { decode, drawResized, THUMB_MAX } from './process';
import { blobLooksWhole } from './thumbCheck';
import { makeTiny, type TinyFields } from './tinyBuild';
import { thumbKey } from './tiny';
import { putTiny } from './tinyStore';
import { forgetThumbUrl } from './thumbUrl';

/**
 * Making a photo's small display copy again from the picture itself, for a copy (or a stored thumbnail) that turned out to be cut short: it draws as a white box or a thin strip.
 * The full picture is the source when the device holds it (a photo still waiting for its full image in Drive has only the thumbnail, which stands in for it, and cannot be repaired
 * here: the Drive pass fetches the real one). The new copy goes to the `photoTiny` table only; the photo row is not touched (no new `updatedAt`, nothing to back up).
 * One photo at a time, and a photo is tried at most once in 10 minutes (a picture that cannot be drawn is not retried in a loop).
 */
export const REPAIR_GAP_MS = 10 * 60 * 1000;
const tried = new Map<string, number>();
let chain: Promise<unknown> = Promise.resolve();

async function build(p: PhotoRecord): Promise<TinyFields | null> {
  const sources: Blob[] = [];
  if (!p.pending && !p.thumbPlaceholder && p.blob) sources.push(p.blob);
  if (p.thumb) sources.push(p.thumb);
  for (const src of sources) {
    if (!(await blobLooksWhole(src))) continue;
    try {
      const bmp = await decode(src);
      try {
        const small = await drawResized(bmp, THUMB_MAX, 'image/jpeg', 0.8, { refuseFlat: true });
        const made = await makeTiny(small.blob);
        if (made) return { tiny: made.bytes, tinyType: made.type, tinyOf: thumbKey(p) };
      } finally {
        if ('close' in bmp) bmp.close();
      }
    } catch {
      /* the next source */
    }
  }
  return null;
}

/** Makes the display copy of one photo again. Resolves true when a new copy was stored. Never throws. */
export function repairThumbCopy(id: string, now = Date.now()): Promise<boolean> {
  const last = tried.get(id);
  if (last !== undefined && now - last < REPAIR_GAP_MS) return Promise.resolve(false);
  tried.set(id, now);
  const run = async (): Promise<boolean> => {
    try {
      const p = await db.photos.get(id);
      if (!p) return false;
      const fields = await build(p);
      if (!fields) return false;
      await putTiny(id, fields);
      forgetThumbUrl(id);
      return true;
    } catch {
      return false;
    }
  };
  const next = chain.then(run, run);
  chain = next.catch(() => false);
  return next;
}

/** For tests. */
export function resetThumbRepair(): void {
  tried.clear();
  chain = Promise.resolve();
}
