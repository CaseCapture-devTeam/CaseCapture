/**
 * Makes a photo's fingerprint (see embed.ts) on this device. The model is a lazy chunk loaded the first time it is needed; when it cannot load
 * (blocked, offline for the first time, too slow) the answer is `null` and everything else keeps working on the colour features alone:
 * a failure is remembered for a minute so a bad connection does not slow down every photo.
 */
import { compact } from './embed';
import { smallCanvasOf, withTimeout, type SmallCanvas } from './canvas';
import type { EmbedEngine } from './vision';

export interface EmbedDeps {
  openVision: () => Promise<EmbedEngine>;
  canvasOf: (img: Blob, max: number, mirror: boolean) => Promise<SmallCanvas | null>;
  loadMs: number;
  lookMs: number;
}

const EMBED_MAX = 256;

const browserDeps = (): EmbedDeps => ({
  openVision: async () => (await import('./vision')).openEmbedEngine(),
  canvasOf: smallCanvasOf,
  loadMs: 30_000,
  lookMs: 6_000,
});

export class PhotoEmbedder {
  private engine: Promise<EmbedEngine | null> | null = null;
  private failedAt = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: EmbedDeps = browserDeps()) {}

  private open(): Promise<EmbedEngine | null> {
    if (this.engine && !(this.failedAt && Date.now() - this.failedAt > 60_000)) return this.engine;
    this.failedAt = 0;
    this.engine = withTimeout(this.deps.openVision(), this.deps.loadMs).catch(() => {
      this.failedAt = Date.now();
      return null;
    });
    return this.engine;
  }

  /** The 64-number fingerprint of a picture, or null when the engine could not run. Never throws. */
  embed(img: Blob): Promise<Int8Array | null> {
    const run = async (): Promise<Int8Array | null> => {
      try {
        const engine = await this.open();
        if (!engine) return null;
        const c = await this.deps.canvasOf(img, EMBED_MAX, false);
        if (!c) return null;
        const full = await withTimeout(Promise.resolve().then(() => engine.embed(c.src)), this.deps.lookMs);
        return full ? compact(full) : null;
      } catch {
        return null;
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => null);
    return next;
  }
}

let shared: PhotoEmbedder | null = null;
export function photoEmbedder(): PhotoEmbedder {
  shared ??= new PhotoEmbedder();
  return shared;
}
/** For tests: forget the page's embedder. */
export function resetPhotoEmbedder(): void {
  shared = null;
}
