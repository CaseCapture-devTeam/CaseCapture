import type { PhotoRecord } from '@/domain/types';

/**
 * The "tiny" display copy of a photo's thumbnail (see `PhotoRecord.tiny`): the rules that do not need the image engine, so any screen can
 * import them cheaply. Building the copy is in `tinyBuild.ts`, filling it in the background in `tinyFill.ts`, showing it in `thumbUrl.ts`.
 */

/** The copy is at most this many bytes. With the rest of a photo row it stays far below the size at which Chrome moves a stored value out into a separate file (about 60 KB measured). */
export const TINY_MAX_BYTES = 40 * 1024;
/** A row whose other fields (name, classifier numbers, edit recipe, composite) already take more than this many characters of JSON gets no copy: it would risk the 60 KB. */
export const TINY_ROW_MAX_BYTES = 12 * 1024;

/** The three fields a photo row holds for the copy. They are device-only and never travel. */
export const TINY_KEYS = ['tiny', 'tinyType', 'tinyOf'] as const;
export const isTinyKey = (k: string): boolean => (TINY_KEYS as readonly string[]).includes(k);

/**
 * What the thumbnail is, in a few characters: byte size, type and the picture's dimensions. A copy made from a thumbnail with another key is
 * not used (a replaced thumbnail shows its own picture until the copy is made again). It does not include `updatedAt` on purpose: a rename, a
 * move or a reorder changes that, and must not take the copy away (it is the copy that works when the stored thumbnail cannot be read).
 */
export function thumbKey(p: Pick<PhotoRecord, 'thumb' | 'w' | 'h'>): string {
  const t = p.thumb as Partial<Blob> | undefined;
  return `${t?.size ?? 0}:${t?.type ?? ''}:${p.w}x${p.h}`;
}

export const isBuffer = (v: unknown): v is ArrayBuffer => Object.prototype.toString.call(v) === '[object ArrayBuffer]';

/** Does this row hold a copy that belongs to its current thumbnail? */
export function hasFreshTiny(p: Pick<PhotoRecord, 'thumb' | 'w' | 'h' | 'tiny' | 'tinyOf'>): boolean {
  return isBuffer(p.tiny) && p.tiny.byteLength > 0 && p.tinyOf === thumbKey(p);
}

/** A copy of the row without the display copy (for everything that leaves the device or is compared). */
export function withoutTiny<T extends { tiny?: unknown; tinyType?: unknown; tinyOf?: unknown }>(row: T): Omit<T, 'tiny' | 'tinyType' | 'tinyOf'> {
  const { tiny: _a, tinyType: _b, tinyOf: _c, ...rest } = row;
  return rest;
}

/** Take the copy off a row in place (a writer that puts in another thumbnail: the old copy shows the old picture). */
export function clearTiny(row: { tiny?: unknown; tinyType?: unknown; tinyOf?: unknown }): void {
  delete row.tiny;
  delete row.tinyType;
  delete row.tinyOf;
}

/** About how many bytes the row takes apart from its pictures and the copy (its text and numbers as JSON). */
export function rowTextBytes(p: PhotoRecord): number {
  const { blob: _blob, thumb: _thumb, orig: _orig, tiny: _tiny, ...rest } = p;
  try {
    return JSON.stringify(rest).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}
