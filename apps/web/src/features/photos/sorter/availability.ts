/**
 * Can the photo sorter really work in THIS browser? Some browsers (Brave with its privacy shield, Firefox with "resist fingerprinting", Tor) protect the page's canvas: what the page reads back
 * from a picture is changed, blank or refused, so the colours and the picture fingerprint the sorter looks at are wrong and it would sort by garbage, or fail without a word. And the
 * sorter's engines (WebAssembly and two small models) can be blocked by the browser, by a network filter or by missing support.
 *
 * `sorterAvailability()` answers once per session with one of:
 *   - 'canvas_protected'  : the browser changed a known test picture when it was read back (so reading pictures cannot be trusted);
 *   - 'engine_failed'     : the sorter's engine could not be started here (no WebAssembly, or the face engine / model could not load);
 *   - 'low_memory_light'  : this is a small device and the sorter runs its light path (face finder and colour rules, no fingerprint model): not a problem, only a fact;
 *   - 'ok'.
 * The canvas test is a few microseconds on a 4x4 canvas and is remembered for the session; the engine check only reads flags the engines already keep. Nothing here loads a model, waits for the
 * network or throws: any unexpected trouble in the test itself counts as "cannot tell" = fine, so a photo import is never blocked or slowed by it.
 */
import { wantsLightSorter } from '@/lib/memory';
import { faceCheck } from './faceDetect';
import { photoEmbedder } from './embedPhoto';

export type SorterAvailability = 'ok' | 'canvas_protected' | 'engine_failed' | 'low_memory_light';

/** The part of a 2D drawing surface the test needs. */
export interface ProbeSurface {
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> };
}

export interface AvailabilityDeps {
  /** A 4x4 drawing surface, or null when this browser has no canvas to test (then the test cannot tell and the answer is "fine"). */
  surface: () => ProbeSurface | null;
  /** Whether WebAssembly exists here. */
  wasm: () => boolean;
  /** Whether the engine that the sorter needs is known to have failed to load. */
  engineFailed: () => boolean;
  /** Whether this device uses the sorter's light path. */
  light: () => boolean;
}

const SIDE = 4;

/** The known test picture: sixteen opaque pixels, none equal to another (so a shuffle, a blank or a noise all show). */
export function probeColour(i: number): [number, number, number] {
  return [(i * 16 + 5) % 256, (255 - i * 13) % 256, (i * 37 + 11) % 256];
}

/** Draws the test picture and reads it back; true when the browser handed back exactly what was drawn (or there is nothing to test), false when it did not or refused. */
export function canvasReadsTrue(make: () => ProbeSurface | null): boolean {
  let ctx: ProbeSurface | null;
  try {
    ctx = make();
  } catch {
    return true; // cannot make a canvas: not a protection, only no canvas
  }
  if (!ctx) return true;
  try {
    for (let i = 0; i < SIDE * SIDE; i++) {
      const [r, g, b] = probeColour(i);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(i % SIDE, Math.floor(i / SIDE), 1, 1);
    }
    const d = ctx.getImageData(0, 0, SIDE, SIDE).data;
    if (!d || d.length !== SIDE * SIDE * 4) return false;
    for (let i = 0; i < SIDE * SIDE; i++) {
      const [r, g, b] = probeColour(i);
      if (d[i * 4] !== r || d[i * 4 + 1] !== g || d[i * 4 + 2] !== b || d[i * 4 + 3] !== 255) return false;
    }
    return true;
  } catch {
    return false; // the read was refused: the canvas is protected
  }
}

const realDeps: AvailabilityDeps = {
  surface: () => {
    // (the same kind of canvas the photo workers use first; a test browser without any canvas cannot tell, which counts as fine)
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true }) as unknown as ProbeSurface | null;
    if (typeof document === 'undefined' || /jsdom/i.test(globalThis.navigator?.userAgent ?? '')) return null;
    const c = document.createElement('canvas');
    c.width = SIDE;
    c.height = SIDE;
    return c.getContext('2d', { willReadFrequently: true }) as ProbeSurface | null;
  },
  wasm: () => typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
  engineFailed: () => {
    const f = faceCheck() as { engineFailed?: () => boolean };
    const e = photoEmbedder() as { engineFailed?: () => boolean };
    return f.engineFailed?.() === true || (!wantsLightSorter() && e.engineFailed?.() === true);
  },
  light: wantsLightSorter,
};

let canvasVerdict: boolean | null = null;

function compute(deps: AvailabilityDeps, cachedCanvas: boolean | null): { answer: SorterAvailability; canvasOk: boolean } {
  let canvasOk = cachedCanvas ?? true;
  if (cachedCanvas === null) {
    try {
      canvasOk = canvasReadsTrue(deps.surface);
    } catch {
      canvasOk = true;
    }
  }
  const safe = (f: () => boolean, fallback: boolean): boolean => {
    try {
      return f();
    } catch {
      return fallback;
    }
  };
  if (!canvasOk) return { answer: 'canvas_protected', canvasOk };
  if (!safe(deps.wasm, true) || safe(deps.engineFailed, false)) return { answer: 'engine_failed', canvasOk };
  if (safe(deps.light, false)) return { answer: 'low_memory_light', canvasOk };
  return { answer: 'ok', canvasOk };
}

/**
 * The answer for this browser. The canvas test runs once per session (`fresh: true` runs it again: the dentist may have just allowed the site in the browser's shield); the engine
 * flags are looked at every time, because an engine only fails when it is first asked to load.
 */
export async function sorterAvailability(opts: { fresh?: boolean; deps?: AvailabilityDeps } = {}): Promise<SorterAvailability> {
  try {
    if (opts.deps) return compute(opts.deps, null).answer;
    if (opts.fresh) canvasVerdict = null;
    const r = compute(realDeps, canvasVerdict);
    canvasVerdict = r.canvasOk;
    return r.answer;
  } catch {
    return 'ok';
  }
}

/** For tests: forget the session's canvas test. */
export function resetSorterAvailability(): void {
  canvasVerdict = null;
}

/** The two answers that mean "the dentist should be told": the sorter could not do its job here. */
export const isSorterProblem = (a: SorterAvailability): a is 'canvas_protected' | 'engine_failed' => a === 'canvas_protected' || a === 'engine_failed';
