/**
 * The face check of the photo sorter. It runs fully on this device:
 *  1. the browser's own `FaceDetector` (the Shape Detection API) when it has one and it works;
 *  2. otherwise MediaPipe's BlazeFace, a small model loaded only now (lazy chunk, our own address, see vision.ts);
 *  3. when neither can run (no engine, a slow or blocked download) the answer is `null` and the sorter falls back to its colour rules.
 * The picture is also tried mirrored: a side view is found more often one way round. Nothing here ever leaves the device.
 */
import type { FaceEvidence } from '../classifier';
import type { FaceEngine, PixelSource, RawFace } from './vision';
import { smallCanvasOf, withTimeout, type SmallCanvas } from './canvas';
import { LazyEngine } from './lazy';

/** What the browser's own FaceDetector looks like (only the parts used here). */
interface NativeDetector {
  detect(src: PixelSource): Promise<Array<{ boundingBox: { x: number; y: number; width: number; height: number }; landmarks?: Array<{ type?: string; locations: Array<{ x: number; y: number }> }> }>>;
}

export interface FaceDeps {
  /** The browser's own detector, or null. */
  native: () => NativeDetector | null;
  /** Loads MediaPipe's face engine (rejects when it cannot load). */
  openVision: () => Promise<FaceEngine>;
  /** Draws a picture on a canvas no bigger than `max` on its long side. */
  canvasOf: (img: Blob, max: number, mirror: boolean) => Promise<SmallCanvas | null>;
  /** How long the engine may take to load, and one look to run, in milliseconds. */
  loadMs: number;
  lookMs: number;
  /** Let the engine go after this long unused (0 / left out = keep it). */
  idleMs?: number;
}

const FACE_MAX = 320;
/** An engine nobody used for this long is let go (its memory comes back). */
export const SORTER_IDLE_MS = 60_000;

/** A side view: one eye only, or two eyes very close together, or the nose far to the side of the eyes. */
export function isSideways(f: Pick<RawFace, 'w' | 'eyes' | 'nose'>): boolean {
  if (f.eyes.length < 2) return true;
  const [a, b] = f.eyes;
  if (f.w <= 0) return false;
  const gap = Math.abs(a.x - b.x) / f.w;
  if (gap < 0.3) return true;
  if (f.nose) return Math.abs(f.nose.x - (a.x + b.x) / 2) / f.w > 0.22;
  return false;
}

/** The best face of a list as evidence; `found: false` (a working detector that saw no face) when the list is empty. */
export function evidenceOf(faces: RawFace[]): FaceEvidence {
  if (!faces.length) return { found: false, score: 0, areaFrac: 0, sideways: false };
  const best = faces.reduce((a, b) => (b.score * b.w * b.h > a.score * a.w * a.h ? b : a));
  return { found: best.score >= 0.5, score: best.score, areaFrac: Math.max(0, Math.min(1, best.w * best.h)), sideways: isSideways(best) };
}

/** The browser's face detector, as RawFace (its landmarks give eyes and nose). */
async function nativeFaces(d: NativeDetector, src: PixelSource, w: number, h: number): Promise<RawFace[]> {
  const found = await d.detect(src);
  return found.map((f) => {
    const eyes = (f.landmarks ?? []).filter((l) => l.type === 'eye').flatMap((l) => l.locations.slice(0, 1).map((p) => ({ x: p.x / w, y: p.y / h })));
    const nose = (f.landmarks ?? []).find((l) => l.type === 'nose')?.locations[0];
    // the browser gives no score: a face it reports is a face it is fairly sure of
    return { score: 0.8, x: f.boundingBox.x / w, y: f.boundingBox.y / h, w: f.boundingBox.width / w, h: f.boundingBox.height / h, eyes, nose: nose ? { x: nose.x / w, y: nose.y / h } : undefined };
  });
}

/** The default dependencies in a browser. */
function browserDeps(): FaceDeps {
  return {
    native: () => {
      const Ctor = (globalThis as { FaceDetector?: new (o: { fastMode: boolean; maxDetectedFaces: number }) => NativeDetector }).FaceDetector;
      if (typeof Ctor !== 'function') return null;
      try {
        return new Ctor({ fastMode: true, maxDetectedFaces: 4 });
      } catch {
        return null;
      }
    },
    openVision: async () => {
      // a browser that cannot decode a picture into pixels (createImageBitmap) cannot use the engine either: no download is started for nothing
      if (typeof createImageBitmap === 'undefined') throw new Error('no picture decoding here');
      return (await import('./vision')).openFaceEngine();
    },
    canvasOf: smallCanvasOf,
    loadMs: 8_000,
    lookMs: 5_000,
    idleMs: SORTER_IDLE_MS,
  };
}

interface Engine {
  look(src: PixelSource, w: number, h: number): Promise<RawFace[]>;
  close?: () => void;
}

/**
 * One face check, kept for the life of the page: the engine is opened once (on the first photo; it never stalls the photos for long, see lazy.ts), and the looks run one at a time.
 */
export class FaceCheck {
  private readonly vision: LazyEngine<Engine>;
  private nativeDead = false;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: FaceDeps = browserDeps()) {
    this.vision = new LazyEngine<Engine>(async () => {
      const v = await this.deps.openVision();
      return { look: async (src, w, h) => v.detect(src, w, h), close: () => v.close?.() };
    }, deps.loadMs, undefined, { idleMs: deps.idleMs, close: (e) => e.close?.() });
  }

  /** Starts loading MediaPipe's engine in the background (when the browser has no detector of its own), so the first photos do not wait for it. */
  warm(): void {
    if (!this.deps.native()) void this.vision.get();
  }

  /** Lets MediaPipe's engine go now (it loads again when needed). */
  release(): void {
    this.vision.release();
  }

  /** The engine to use now: the browser's own detector while it works, else MediaPipe's (null while that is not ready). */
  private async engine(): Promise<Engine | null> {
    const native = this.nativeDead ? null : this.deps.native();
    if (native) {
      return {
        look: async (src, w, h) => {
          try {
            return await nativeFaces(native, src, w, h);
          } catch {
            // the browser's detector is there but cannot work here (it throws NotSupported on some devices): the other engine from now on
            this.nativeDead = true;
            const e = await this.vision.get();
            return e ? e.look(src, w, h) : [];
          }
        },
      };
    }
    return this.vision.get();
  }

  /** True when no face engine can run here: the browser has none (or its own stopped working) and MediaPipe's could not load. */
  engineFailed(): boolean {
    const native = this.nativeDead ? null : this.deps.native();
    return !native && this.vision.failed;
  }

  /** The face evidence of a picture, or null when no face engine could run (the sorter then uses its colour rules alone). */
  check(img: Blob): Promise<FaceEvidence | null> {
    const run = async (): Promise<FaceEvidence | null> => {
      try {
        const engine = await this.engine();
        if (!engine) return null;
        const plain = await this.deps.canvasOf(img, FACE_MAX, false);
        if (!plain) return null;
        let faces = await withTimeout(engine.look(plain.src, plain.w, plain.h), this.deps.lookMs);
        if (!faces.some((f) => f.score >= 0.5)) {
          const flipped = await this.deps.canvasOf(img, FACE_MAX, true);
          if (flipped) faces = faces.concat(await withTimeout(engine.look(flipped.src, flipped.w, flipped.h), this.deps.lookMs));
        }
        return evidenceOf(faces);
      } catch {
        return null;
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => null);
    return next;
  }
}

let shared: FaceCheck | null = null;
/** The page's face check (made on first use). */
export function faceCheck(): FaceCheck {
  shared ??= new FaceCheck();
  return shared;
}
/** For tests: forget the page's face check. */
export function resetFaceCheck(): void {
  shared = null;
}
