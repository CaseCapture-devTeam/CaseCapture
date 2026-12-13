import type { PhotoRecord } from '@/domain/types';
import { db } from '@/storage/db';
import type { TinyFields } from './tinyBuild';

/**
 * The `photoTiny` table: one row per photo (`id` = the photo's id) holding the plain-bytes display copy of its thumbnail (see `PhotoTinyRow`).
 * Nothing here ever throws into a screen: the copy is a help, and a photo without one simply shows its stored thumbnail.
 */

/**
 * The photos with the display copy of each attached in memory (`tiny`, `tinyType`, `tinyOf`), from ONE read of the `photoTiny` rows of exactly these
 * photos. Call it in the loaders that feed screens which draw thumbnails (`thumbUrl`). The returned objects must never be written back to
 * `photos` as they are: strip them with `withoutTiny` first. On any failure the photos come back unchanged.
 */
export async function withTiny(photos: PhotoRecord[]): Promise<PhotoRecord[]> {
  if (photos.length === 0) return photos;
  try {
    const rows = await db.photoTiny.bulkGet(photos.map((p) => p.id));
    return photos.map((p, i) => {
      const r = rows[i];
      return r ? { ...p, tiny: r.bytes, tinyType: r.type, tinyOf: r.of } : p;
    });
  } catch {
    return photos;
  }
}

/** The display copy of one photo as the fields a loaded photo carries (nothing when it has none or the table cannot be read). */
export async function tinyOfPhoto(id: string): Promise<Pick<PhotoRecord, 'tiny' | 'tinyType' | 'tinyOf'>> {
  try {
    const r = await db.photoTiny.get(id);
    return r ? { tiny: r.bytes, tinyType: r.type, tinyOf: r.of } : {};
  } catch {
    return {};
  }
}

/** Store the copy of a photo (best effort: a failure is ignored, the filler tries again later). */
export async function putTiny(id: string, fields: TinyFields): Promise<void> {
  try {
    await db.photoTiny.put({ id, bytes: fields.tiny, type: fields.tinyType, of: fields.tinyOf });
  } catch {
    /* tried again by the background filler */
  }
}

/** Take the copies of these photos away (their thumbnail was replaced, or they are gone). Best effort. */
export async function dropTiny(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await db.photoTiny.bulkDelete([...ids]);
  } catch {
    /* the filler removes what is left over */
  }
}
