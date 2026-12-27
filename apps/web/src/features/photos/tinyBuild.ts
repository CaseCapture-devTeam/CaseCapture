import type { PhotoRecord } from '@/domain/types';
import { decode, drawResized } from './process';
import { TINY_MAX_BYTES, thumbKey } from './tiny';
import { blobLooksWhole } from './thumbCheck';

/**
 * Making the display copy of a thumbnail (see `PhotoRecord.tiny`). Never throws: a thumbnail that cannot be read or drawn right now
 * answers `null` (the caller just tries again later), and nothing is recorded about it.
 */

/** A thumbnail that does not answer in this time is treated as unreadable (a stuck blob file never answers at all). */
const TINY_READ_TIMEOUT_MS = 10_000;

/** How a thumbnail over the budget is drawn again, in this order; the first result within `TINY_MAX_BYTES` is the copy. */
export const TINY_STEPS: readonly { max: number; quality: number }[] = [
  { max: 480, quality: 0.7 },
  { max: 480, quality: 0.6 },
  { max: 360, quality: 0.7 },
  { max: 240, quality: 0.7 },
];

export interface TinyFields {
  tiny: ArrayBuffer;
  tinyType: string;
  tinyOf: string;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('read timed out')), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function readBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsArrayBuffer(blob);
  });
}

const isBlobLike = (b: unknown): b is Blob => !!b && typeof (b as Blob).size === 'number' && (typeof (b as Blob).arrayBuffer === 'function' || typeof FileReader !== 'undefined') && typeof (b as Blob).slice === 'function';

/** The bytes and type of the copy of one thumbnail, or null (unreadable now, not a picture, or nothing fits the budget). */
export async function makeTiny(thumb: Blob, timeoutMs = TINY_READ_TIMEOUT_MS): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  try {
    if (!isBlobLike(thumb) || thumb.size === 0) return null;
    // A thumbnail that is known to be cut short is never copied (its copy would be the same white box): the caller leaves it for the repair from the full picture.
    if (!(await blobLooksWhole(thumb))) return null;
    // Small enough: the copy is the thumbnail's own bytes, unchanged.
    if (thumb.size <= TINY_MAX_BYTES) {
      const bytes = await withTimeout(readBuffer(thumb), timeoutMs);
      return bytes.byteLength > 0 ? { bytes, type: thumb.type || 'image/jpeg' } : null;
    }
    // A heavy thumbnail is drawn again, smaller, on a white background.
    const src = await withTimeout(decode(thumb), timeoutMs);
    try {
      for (const step of TINY_STEPS) {
        // (a copy that came out empty is never kept: the stored thumbnail shows instead, see flat.ts)
        const drawn = await drawResized(src, step.max, 'image/jpeg', step.quality, { refuseFlat: true });
        if (drawn.blob.size > 0 && drawn.blob.size <= TINY_MAX_BYTES) {
          const bytes = await withTimeout(readBuffer(drawn.blob), timeoutMs);
          if (bytes.byteLength > 0 && bytes.byteLength <= TINY_MAX_BYTES) return { bytes, type: 'image/jpeg' };
        }
      }
      return null;
    } finally {
      if ('close' in src) src.close();
    }
  } catch {
    return null;
  }
}

/** The copy of a photo's thumbnail (the fields of its `photoTiny` row), or null when the thumbnail cannot be read now or nothing fits. */
export async function tinyFields(row: Pick<PhotoRecord, 'thumb' | 'w' | 'h'>, timeoutMs = TINY_READ_TIMEOUT_MS): Promise<TinyFields | null> {
  const made = await makeTiny(row.thumb, timeoutMs);
  return made ? { tiny: made.bytes, tinyType: made.type, tinyOf: thumbKey(row) } : null;
}
