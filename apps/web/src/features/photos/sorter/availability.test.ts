import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canvasReadsTrue, isSorterProblem, probeColour, resetSorterAvailability, sorterAvailability, type AvailabilityDeps, type ProbeSurface } from './availability';

/** A drawing surface that remembers what was drawn and hands it back, as an honest browser does. `tamper` changes what is handed back (what a privacy shield does). */
function surface(tamper?: (data: Uint8ClampedArray) => void): ProbeSurface {
  const px = new Uint8ClampedArray(4 * 4 * 4);
  let style = [0, 0, 0];
  return {
    set fillStyle(v: unknown) {
      const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(String(v));
      style = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    },
    get fillStyle() {
      return style;
    },
    fillRect(x: number, y: number) {
      const i = (y * 4 + x) * 4;
      px.set([...style, 255], i);
    },
    getImageData() {
      const out = new Uint8ClampedArray(px);
      tamper?.(out);
      return { data: out };
    },
  } as ProbeSurface;
}

const deps = (over: Partial<AvailabilityDeps> = {}): AvailabilityDeps => ({ surface: () => surface(), wasm: () => true, engineFailed: () => false, light: () => false, ...over });

beforeEach(() => resetSorterAvailability());

describe('the canvas test', () => {
  it('the test picture has sixteen different opaque pixels', () => {
    const all = new Set(Array.from({ length: 16 }, (_, i) => probeColour(i).join(',')));
    expect(all.size).toBe(16);
  });

  it('passes when the pixels come back exactly as drawn', () => {
    expect(canvasReadsTrue(() => surface())).toBe(true);
  });

  it('fails when the browser changes the pixels a little (noise added to the picture)', () => {
    expect(canvasReadsTrue(() => surface((d) => (d[6] = (d[6]! + 1) % 256)))).toBe(false);
  });

  it('fails when the browser hands back a blank picture', () => {
    expect(canvasReadsTrue(() => surface((d) => d.fill(0)))).toBe(false);
  });

  it('fails when the browser refuses the read', () => {
    const s = surface();
    s.getImageData = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    expect(canvasReadsTrue(() => s)).toBe(false);
  });

  it('cannot tell (counts as fine) where there is no canvas to test, or making one throws', () => {
    expect(canvasReadsTrue(() => null)).toBe(true);
    expect(
      canvasReadsTrue(() => {
        throw new Error('no canvas here');
      }),
    ).toBe(true);
  });
});

describe('sorterAvailability', () => {
  it('ok on an ordinary browser', async () => {
    expect(await sorterAvailability({ deps: deps() })).toBe('ok');
  });

  it('canvas_protected when the pixels come back changed, before anything else', async () => {
    expect(await sorterAvailability({ deps: deps({ surface: () => surface((d) => d.fill(7)), wasm: () => false, light: () => true }) })).toBe('canvas_protected');
  });

  it('engine_failed when WebAssembly is missing or an engine could not load', async () => {
    expect(await sorterAvailability({ deps: deps({ wasm: () => false }) })).toBe('engine_failed');
    expect(await sorterAvailability({ deps: deps({ engineFailed: () => true }) })).toBe('engine_failed');
  });

  it('low_memory_light on a small device whose sorter uses its light path', async () => {
    expect(await sorterAvailability({ deps: deps({ light: () => true }) })).toBe('low_memory_light');
  });

  it('a check that throws on its own never throws out, and counts as fine', async () => {
    const boom = () => {
      throw new Error('boom');
    };
    expect(await sorterAvailability({ deps: deps({ wasm: boom, engineFailed: boom, light: boom }) })).toBe('ok');
  });

  it('only canvas_protected and engine_failed are problems to tell the dentist about', () => {
    expect(['ok', 'low_memory_light', 'canvas_protected', 'engine_failed'].filter((a) => isSorterProblem(a as never))).toEqual(['canvas_protected', 'engine_failed']);
  });

  it('is fast: the test itself never waits for anything', async () => {
    const t = performance.now();
    await sorterAvailability({ deps: deps() });
    expect(performance.now() - t).toBeLessThan(50);
  });
});

describe('the session cache (real deps)', () => {
  it('makes the canvas once per session, and again only when asked (the dentist may have just allowed the site)', async () => {
    const make = vi.fn(() => surface());
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        return make();
      }
    });
    try {
      expect(await sorterAvailability()).not.toBe('canvas_protected');
      expect(await sorterAvailability()).not.toBe('canvas_protected');
      expect(make).toHaveBeenCalledTimes(1);
      await sorterAvailability({ fresh: true });
      expect(make).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('remembers a protected canvas for the session, then lets "fresh" correct it', async () => {
    let tampered = true;
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        return surface((d) => {
          if (tampered) d.fill(1);
        });
      }
    });
    try {
      expect(await sorterAvailability()).toBe('canvas_protected');
      tampered = false;
      expect(await sorterAvailability()).toBe('canvas_protected'); // cached
      expect(await sorterAvailability({ fresh: true })).not.toBe('canvas_protected');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
