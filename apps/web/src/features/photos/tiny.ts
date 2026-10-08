import type { PhotoRecord } from '@/domain/types';

/**
 * The "tiny" display copy of a photo's thumbnail (see `PhotoRecord.tiny`): the rules that do not need the image engine or the database, so any
 * screen can import them cheaply. The copy is stored in the `photoTiny` table (`tinyStore.ts`), built by `tinyBuild.ts`, filled in the background
 * by `tinyFill.ts` and shown through `thumbUrl.ts`.
 */

/** The copy is at most this many bytes. */
export const TINY_MAX_BYTES = 40 * 1024;

/** The three fields a loaded photo carries for the copy (in memory only). */
export const TINY_KEYS = ['tiny', 'tinyType', 'tinyOf'] as const;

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

/** Does this loaded photo carry a copy that belongs to its current thumbnail? */
export function hasFreshTiny(p: Pick<PhotoRecord, 'thumb' | 'w' | 'h' | 'tiny' | 'tinyOf'>): boolean {
  return isBuffer(p.tiny) && p.tiny.byteLength > 0 && p.tinyOf === thumbKey(p);
}

/** A copy of the object without the display copy: apply to a photo that came from a screen's loader before it is written to the database or leaves the device. */
export function withoutTiny<T extends { tiny?: unknown; tinyType?: unknown; tinyOf?: unknown }>(row: T): Omit<T, 'tiny' | 'tinyType' | 'tinyOf'> {
  const { tiny: _a, tinyType: _b, tinyOf: _c, ...rest } = row;
  return rest;
}
