import type { PhotoRecord } from '@/domain/types';
import { objectUrl } from '@/lib/hooks';
import { hasFreshTiny } from './tiny';

/** What is needed to show a photo's thumbnail: the thumbnail itself and the display copy with what it was made from. */
export type ThumbSource = Pick<PhotoRecord, 'thumb' | 'w' | 'h' | 'tiny' | 'tinyType' | 'tinyOf'>;

// One in-memory Blob per copy, so the picture address (cached per Blob by `objectUrl`) stays the same from one render to the next.
const copies = new WeakMap<ArrayBuffer, Blob>();

/**
 * The thumbnail to draw: the display copy kept inside the photo row when it is there and belongs to the current thumbnail, else the stored
 * thumbnail. The copy is an ordinary in-memory Blob, so it can be drawn even when the stored Blobs cannot be read.
 * Only for what is SHOWN on screen: anything that is exported, uploaded, hashed or sent keeps using `thumb` / `blob`.
 */
export function thumbBlob(p: ThumbSource): Blob {
  if (!hasFreshTiny(p)) return p.thumb;
  const bytes = p.tiny as ArrayBuffer;
  let blob = copies.get(bytes);
  if (!blob) {
    try {
      blob = new Blob([bytes], { type: p.tinyType || 'image/jpeg' });
    } catch {
      return p.thumb;
    }
    copies.set(bytes, blob);
  }
  return blob;
}

/** The picture address of a photo's thumbnail (see `thumbBlob`), stable from one render to the next. */
export function thumbUrl(p: ThumbSource | null | undefined): string | undefined {
  return p ? objectUrl(thumbBlob(p)) : undefined;
}
