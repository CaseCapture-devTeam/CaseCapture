/**
 * The little pictures that show the dentist what was read for each row ("strips"). One per row box, made once, on demand, and kept as
 * object URLs until the cache is cleared (the dialog closes or starts again). A strip that cannot be made is remembered as failed.
 */
import type { Rect } from '@/features/reader/raster';

interface StripSource {
  strip(rect: Rect, maxW?: number): Promise<Blob>;
}

export const STRIP_MAX_WIDTH = 480;

const canUrl = () => typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

export class StripCache {
  private entries = new Map<string, Promise<string | null>>();
  private urls: string[] = [];
  private generation = 0;

  /** The object URL of the strip for `rect`, or null when it cannot be made. The same promise comes back for the same `id`. */
  get(id: string, raster: StripSource, rect: Rect): Promise<string | null> {
    const have = this.entries.get(id);
    if (have) return have;
    const generation = this.generation;
    const made = Promise.resolve()
      .then(() => raster.strip(rect, STRIP_MAX_WIDTH))
      .then((blob) => {
        if (generation !== this.generation || !canUrl()) return null;
        const url = URL.createObjectURL(blob);
        this.urls.push(url);
        return url;
      })
      .catch(() => null);
    this.entries.set(id, made);
    return made;
  }

  /** Free every strip (their URLs stop working). Strips still being made are dropped when they arrive. */
  clear(): void {
    this.generation++;
    this.entries.clear();
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
  }
}

/** Key of a strip: the document, the page and the row's box. */
export const stripId = (docId: number, page: number, r: Rect): string => `${docId}:${page}:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`;
