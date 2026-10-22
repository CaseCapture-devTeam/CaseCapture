import type { PhotoRecord } from '@/domain/types';
import { objectUrl } from '@/lib/hooks';
import { hasFreshTiny } from './tiny';

/** What is needed to show a photo's thumbnail: the thumbnail itself and the display copy with what it was made from (and, when known, the photo's id). */
export type ThumbSource = Pick<PhotoRecord, 'thumb' | 'w' | 'h' | 'tiny' | 'tinyType' | 'tinyOf'> & { id?: string };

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

/**
 * What the picture is, in a few characters: which source is drawn and its size/type/shape. Reading the same photo again from the database gives NEW Blob and ArrayBuffer
 * objects with the same content; this key says "same picture" so the address does not change.
 */
export function thumbSignature(p: ThumbSource): string {
  if (hasFreshTiny(p)) {
    const bytes = new Uint8Array(p.tiny as ArrayBuffer);
    const n = bytes.byteLength;
    // the length and a few bytes spread over the copy: a copy made again is not mistaken for the old one
    const probe = [0, 1, n >> 2, n >> 1, n - 3, n - 2, n - 1].map((i) => bytes[Math.max(0, Math.min(n - 1, i))] ?? 0).join('.');
    return `t:${n}:${p.tinyType ?? ''}:${probe}`;
  }
  const t = p.thumb as Partial<Blob> | undefined;
  return `s:${t?.size ?? 0}:${t?.type ?? ''}:${p.w}x${p.h}`;
}

interface Held {
  sig: string;
  url: string;
}
const held = new Map<string, Held>();
/** How many addresses are kept at most (the oldest go first, a few seconds late, see `release`). */
export const MAX_HELD = 1500;
/** An address that was replaced is revoked this long afterwards (a picture on screen may still be drawing from it). */
export const REVOKE_LATER_MS = 10_000;

function release(url: string): void {
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* gone already */
    }
  }, REVOKE_LATER_MS);
}

/**
 * The address of a photo's picture, kept by the photo's id and what the picture is (`thumbSignature`): the same photo read from the database again (every time its case is
 * written) keeps its address, so a card never goes blank for a moment because it was handed a new address. The address changes, and the old one is let go a little later,
 * only when the picture really is another one.
 */
function stableUrl(id: string, p: ThumbSource): string {
  const sig = thumbSignature(p);
  const h = held.get(id);
  if (h && h.sig === sig) {
    // (move to the end: the least recently used go first)
    held.delete(id);
    held.set(id, h);
    return h.url;
  }
  if (h) release(h.url);
  const url = URL.createObjectURL(thumbBlob(p));
  held.set(id, { sig, url });
  while (held.size > MAX_HELD) {
    const [oldId, old] = held.entries().next().value as [string, Held];
    held.delete(oldId);
    release(old.url);
  }
  return url;
}

/** Forget the address kept for this photo (its picture was repaired or replaced): the next call makes a new one. */
export function forgetThumbUrl(id: string): void {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  release(h.url);
}

/** The picture address of a photo's thumbnail (see `thumbBlob`), stable from one render to the next. */
export function thumbUrl(p: ThumbSource | null | undefined): string | undefined {
  if (!p) return undefined;
  return p.id ? stableUrl(p.id, p) : objectUrl(thumbBlob(p));
}

/** For tests: forget every kept address. */
export function resetThumbUrls(): void {
  held.clear();
}
