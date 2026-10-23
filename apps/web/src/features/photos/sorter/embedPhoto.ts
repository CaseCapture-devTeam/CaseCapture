/**
 * Makes a photo's fingerprint (see embed.ts) on this device. The model is a lazy chunk loaded the first time it is needed; when it cannot load
 * (blocked, offline for the first time, too slow) the answer is `null` and everything else keeps working on the colour features alone;
 * a slow load goes on in the background (see lazy.ts).
 */
import { compact } from './embed';
import { smallCanvasOf, withTimeout, type SmallCanvas } from './canvas';
import { LazyEngine } from './lazy';
import type { EmbedEngine } from './vision';

export interface EmbedDeps {
  openVision: () => Promise<EmbedEngine>;
  canvasOf: (img: Blob, max: number, mirror: boolean) => Promise<SmallCanvas | null>;
  loadMs: number;
  lookMs: number;
  /** Let the engine go after this long unused (0 / left out = keep it). */
  idleMs?: number;
}

const EMBED_MAX = 256;

const browserDeps = (): EmbedDeps => ({
  openVision: async () => {
    if (typeof createImageBitmap === 'undefined') throw new Error('no picture decoding here');
    return (await import('./vision')).openEmbedEngine();
  },
  canvasOf: smallCanvasOf,
  loadMs: 8_000,
  lookMs: 6_000,
  idleMs: 60_000,
});

export class PhotoEmbedder {
  private readonly vision: LazyEngine<EmbedEngine>;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: EmbedDeps = browserDeps()) {
    this.vision = new LazyEngine<EmbedEngine>(() => this.deps.openVision(), deps.loadMs, undefined, { idleMs: deps.idleMs, close: (e) => e.close?.() });
  }

  /** Starts loading the model in the background, so the first photos do not wait for it. */
  warm(): void {
    void this.vision.get();
  }

  /** True when the model could not load (blocked, no support). */
  engineFailed(): boolean {
    return this.vision.failed;
  }

  /** Lets the model go now (it loads again when needed). */
  release(): void {
    this.vision.release();
  }

  /** The 64-number fingerprint of a picture, or null when the engine is not ready or could not run. Never throws, never stalls for long (see lazy.ts). */
  embed(img: Blob): Promise<Int8Array | null> {
    const run = async (): Promise<Int8Array | null> => {
      try {
        const engine = await this.vision.get();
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
