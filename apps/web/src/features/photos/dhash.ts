import type { PhotoRecord } from '@/domain/types';
import { canRead } from './health/probe';

/**
 * A tiny "fingerprint" of a photo (64-bit difference hash) used ONLY on this device by the reuse guard, to notice when most
 * photos of a case were replaced by other ones. It survives resizing, re-compression and small edits. Hashes are never sent
 * to the server.
 *
 * dHash: shrink the picture to 9x8 grey pixels; each of the 64 bits says "is this pixel brighter than its right neighbour?".
 */

export const HASH_COLS = 9;
export const HASH_ROWS = 8;
/** Two photos whose hashes differ by at most this many bits (out of 64) count as "the same photo". */
export const NEAR_MATCH_BITS = 10;

/** 72 grey values (9 columns x 8 rows, row by row) to 16 hex characters. */
export function dHashFromGray(gray: ArrayLike<number>): string {
  if (gray.length < HASH_COLS * HASH_ROWS) throw new Error('dHash needs 72 grey values');
  let hex = '';
  for (let y = 0; y < HASH_ROWS; y++) {
    let nibbleA = 0;
    let nibbleB = 0;
    for (let x = 0; x < 4; x++) nibbleA = (nibbleA << 1) | (gray[y * HASH_COLS + x]! > gray[y * HASH_COLS + x + 1]! ? 1 : 0);
    for (let x = 4; x < 8; x++) nibbleB = (nibbleB << 1) | (gray[y * HASH_COLS + x]! > gray[y * HASH_COLS + x + 1]! ? 1 : 0);
    hex += nibbleA.toString(16) + nibbleB.toString(16);
  }
  return hex;
}

const POP = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/** Number of differing bits between two hashes; Infinity when either is not a 16-character hex hash. */
export function hamming(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return Number.POSITIVE_INFINITY;
  let bits = 0;
  for (let i = 0; i < 16; i++) {
    const p = Number.parseInt(a[i]!, 16);
    const q = Number.parseInt(b[i]!, 16);
    if (Number.isNaN(p) || Number.isNaN(q)) return Number.POSITIVE_INFINITY;
    bits += POP[p ^ q]!;
  }
  return bits;
}

/** Is there a stored hash close enough to `hash` to be the same photo? */
export const hasNearMatch = (hash: string, pool: readonly string[], maxBits = NEAR_MATCH_BITS): boolean => pool.some((h) => hamming(hash, h) <= maxBits);

/** Share (0..1) of the current photos that have no near match among the stored hashes. 0 when there is nothing to compare. */
export function changedShare(current: readonly string[], stored: readonly string[], maxBits = NEAR_MATCH_BITS): number {
  if (current.length === 0 || stored.length === 0) return 0;
  const changed = current.filter((h) => !hasNearMatch(h, stored, maxBits)).length;
  return changed / current.length;
}

/** "Most photos were replaced": at least `thresholdPct` percent of the current photos have no near match. */
export function photosReplaced(current: readonly string[], stored: readonly string[], thresholdPct: number, maxBits = NEAR_MATCH_BITS): boolean {
  if (current.length === 0 || stored.length === 0) return false;
  const changed = current.filter((h) => !hasNearMatch(h, stored, maxBits)).length;
  return changed * 100 >= thresholdPct * current.length;
}

/* ------------------------------ from a picture (browser only) ------------------------------ */

/** Grey values of a picture reduced to 9x8 (box-averaged from a 72x64 draw, so tiny details cannot flip bits). */
async function grayOf(blob: Blob): Promise<number[] | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  const bmp = await createImageBitmap(blob);
  try {
    const W = HASH_COLS * 8;
    const H = HASH_ROWS * 8;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    const out: number[] = [];
    for (let by = 0; by < HASH_ROWS; by++) {
      for (let bx = 0; bx < HASH_COLS; bx++) {
        let sum = 0;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const i = ((by * 8 + y) * W + bx * 8 + x) * 4;
            sum += 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
          }
        }
        out.push(sum / 64);
      }
    }
    return out;
  } finally {
    bmp.close?.();
  }
}

/** A picture whose bytes are not read within this long counts as unreadable (a stuck reader hangs instead of failing). */
const HASH_TIMEOUT_MS = 20_000;

interface HashOutcome {
  hash: string | null;
  /** The picture's bytes could not be READ just now (as opposed to: this browser cannot turn it into a hash). Never to be remembered. */
  readFailed: boolean;
}

async function hashOutcome(blob: Blob): Promise<HashOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const gray = await Promise.race([
      grayOf(blob),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('hash timeout')), HASH_TIMEOUT_MS);
      }),
    ]);
    return { hash: gray ? dHashFromGray(gray) : null, readFailed: false };
  } catch {
    // Failed to decode, or failed to read? Only the bytes tell: a picture that reads fine but cannot be decoded will never be hashable here.
    return { hash: null, readFailed: !(await canRead(blob)) };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The hash of one picture, or null when this browser cannot read it (the guard then simply does not judge that photo). */
export async function hashBlob(blob: Blob): Promise<string | null> {
  return (await hashOutcome(blob)).hash;
}

const cache = new Map<string, string | null>();

const isHash = (h: unknown): h is string => typeof h === 'string' && /^[0-9a-f]{16}$/.test(h);

export interface PhotoHashes {
  hashes: string[];
  /** How many photos were left out ONLY because their bytes could not be read right now (a stuck device), not because they cannot be hashed. */
  readFailures: number;
}

/**
 * Hashes of these photos. A photo normally carries its own fingerprint (`hash`, worked out once when it was added, from the
 * original thumbnail), which is used as is, even if the thumbnail was changed since. Only photos without one (added before
 * fingerprints were stored) are read from their thumbnail, and that result is kept in memory per photo so opening the export
 * page again costs nothing. It is deliberately not written back to the database: this runs while a page is showing, and a
 * write there would re-run live queries and could stamp a picture that was just replaced. Photos that cannot be hashed are left out.
 * A photo whose bytes could not be READ right now is left out too, but is never remembered (the device may read it a moment later) and
 * is counted in `readFailures`, so a caller that saves the list can tell a complete one from one cut short by a stuck device.
 */
export async function hashPhotosDetailed(photos: readonly (Pick<PhotoRecord, 'id' | 'thumb'> & { hash?: string; thumbPlaceholder?: boolean })[]): Promise<PhotoHashes> {
  const hashes: string[] = [];
  let readFailures = 0;
  for (const p of photos) {
    if (isHash(p.hash)) {
      hashes.push(p.hash);
      continue;
    }
    // A neutral stand-in for a thumbnail that was missing in Google Drive says nothing about the photo: never fingerprint it.
    if (p.thumbPlaceholder) continue;
    const key = `${p.id}:${p.thumb?.size ?? 0}`;
    if (!cache.has(key)) {
      if (!p.thumb) {
        cache.set(key, null);
      } else {
        const out = await hashOutcome(p.thumb);
        if (out.readFailed) {
          readFailures++;
          continue;
        }
        cache.set(key, out.hash);
      }
    }
    const h = cache.get(key);
    if (h) hashes.push(h);
  }
  return { hashes, readFailures };
}

export async function hashPhotos(photos: Parameters<typeof hashPhotosDetailed>[0]): Promise<string[]> {
  return (await hashPhotosDetailed(photos)).hashes;
}
