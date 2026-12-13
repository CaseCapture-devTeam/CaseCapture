import { describe, expect, it, vi } from 'vitest';
import type { Engine, EngineResult } from './engine';
import { planRender, type RasterRenderOptions, type RasterSource } from './raster';
import { readPage, recognizeRaster } from './read';
import type { DocPage, Word } from './types';

const w = (text: string, x: number, y: number, width = text.length * 11, h = 20): Word => ({ text, conf: 90, x0: x, y0: y, x1: x + width, y1: y + h });

/** A raster of the given size that only plans (no pixels), recording how it was asked to render. */
function fakeRaster(width: number, height: number) {
  const calls: RasterRenderOptions[] = [];
  const raster: RasterSource = {
    width,
    height,
    async render(opts) {
      calls.push(opts);
      const p = planRender(width, height, opts);
      return { image: new Uint8Array([1]), width: p.width, height: p.height, rect: p.rect, scale: p.scale, rotateDeg: p.rotateDeg };
    },
    strip: async () => new Blob(),
    close: vi.fn(),
  };
  return { raster, calls };
}

const resultOf = (words: Word[]): EngineResult => ({
  words,
  lines: [{ text: words.map((x) => x.text).join(' '), conf: 90, x0: Math.min(...words.map((x) => x.x0)), y0: Math.min(...words.map((x) => x.y0)), x1: Math.max(...words.map((x) => x.x1)), y1: Math.max(...words.map((x) => x.y1)), words }],
  text: words.map((x) => x.text).join(' '),
  confidence: 90,
  ms: 10,
});

function fakeEngine(answers: Word[][]) {
  const recognize = vi.fn(async (_langs: string, _image: unknown, _opts?: unknown) => resultOf(answers[Math.min(recognize.mock.calls.length - 1, answers.length - 1)]));
  const engine: Engine = { recognize, warm: async () => undefined, shutdown: async () => undefined, size: () => 0 };
  return { engine, recognize };
}

/** Rows of a table, optionally turned `deg` degrees clockwise about the origin. */
function table(deg = 0): Word[] {
  const a = (deg * Math.PI) / 180;
  const out: Word[] = [];
  for (let i = 0; i < 8; i++) {
    for (const [text, x] of [['Measurement' + i, 60], ['82.0', 500], ['84.5', 700], ['+2.5', 900]] as const) {
      const cx = x + 30;
      const cy = 100 + i * 40 + 10;
      const nx = cx * Math.cos(a) - cy * Math.sin(a);
      const ny = cx * Math.sin(a) + cy * Math.cos(a);
      out.push(w(text, nx - 30, ny - 10, 60));
    }
  }
  return out;
}

describe('recognizeRaster', () => {
  it('reads once for a straight page and gives boxes in source pixels (the render was enlarged)', async () => {
    const { raster, calls } = fakeRaster(1200, 800);
    // the engine saw a 2x render: its boxes are twice the source ones
    const seen = table().map((x) => ({ ...x, x0: x.x0 * 2, x1: x.x1 * 2, y0: x.y0 * 2, y1: x.y1 * 2 }));
    const { engine, recognize } = fakeEngine([seen]);
    const r = await recognizeRaster(raster, { engine, scale: 2 });
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(r.passes).toBe(1);
    expect(r.deskewed).toBe(false);
    expect(r.words[0]).toMatchObject({ x0: table()[0].x0, y0: table()[0].y0 });
    expect(r.lines[0].words).toHaveLength(r.words.length);
  });

  it('measures the tilt, renders again turned back by that angle and keeps the straightened reading', async () => {
    const { raster, calls } = fakeRaster(1400, 900);
    const { engine, recognize } = fakeEngine([table(2), table(0)]);
    const r = await recognizeRaster(raster, { engine, scale: 1 });
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(r.passes).toBe(2);
    expect(r.deskewed).toBe(true);
    expect(r.skew).toBeGreaterThan(1.5);
    expect(r.skew).toBeLessThan(2.5);
    expect(calls[0].rotateDeg).toBe(0);
    expect(calls[1].rotateDeg).toBeCloseTo(-r.skew, 6);
    expect(r.ms).toBe(20);
  });

  it('keeps the first reading when the straightened one lost most of the text', async () => {
    const { raster } = fakeRaster(1400, 900);
    const { engine } = fakeEngine([table(2), [w('x', 1, 1)]]);
    const r = await recognizeRaster(raster, { engine, scale: 1 });
    expect(r.passes).toBe(2);
    expect(r.deskewed).toBe(false);
    expect(r.words.length).toBe(32);
  });

  it('does not turn the page for a small tilt or when deskew is off, and honours a fixed angle', async () => {
    const small = fakeEngine([table(0.2)]);
    expect((await recognizeRaster(fakeRaster(1400, 900).raster, { engine: small.engine, scale: 1 })).passes).toBe(1);
    const off = fakeEngine([table(3)]);
    expect((await recognizeRaster(fakeRaster(1400, 900).raster, { engine: off.engine, scale: 1, deskew: false })).passes).toBe(1);
    const fixed = fakeRaster(1400, 900);
    const fe = fakeEngine([table(0)]);
    const r = await recognizeRaster(fixed.raster, { engine: fe.engine, scale: 1, deskew: -1.5 });
    expect(fixed.calls[0].rotateDeg).toBe(-1.5);
    expect(r.passes).toBe(1);
    expect(r.deskewed).toBe(true);
  });

  it('passes layout, languages, whitelist and signal to the engine and picks a sensible default scale', async () => {
    const { raster, calls } = fakeRaster(1200, 800);
    const { engine, recognize } = fakeEngine([table()]);
    const ctl = new AbortController();
    await recognizeRaster(raster, { engine, langs: 'eng+ara', layout: 'sparse', whitelist: '0123', signal: ctl.signal, deskew: false });
    expect(recognize.mock.calls[0][0]).toBe('eng+ara');
    expect(recognize.mock.calls[0][2]).toMatchObject({ layout: 'sparse', whitelist: '0123', signal: ctl.signal });
    expect(calls[0].scale).toBe(2); // 2400 / 1200
    const big = fakeRaster(4000, 3000);
    await recognizeRaster(big.raster, { engine, deskew: false });
    expect(big.calls[0].scale).toBe(1);
    const tiny = fakeRaster(400, 300);
    await recognizeRaster(tiny.raster, { engine, deskew: false });
    expect(tiny.calls[0].scale).toBe(3);
  });
});

describe('readPage', () => {
  it('gives a text-layer page back untouched', async () => {
    const page: DocPage = { width: 10, height: 10, words: [w('a', 0, 0)], source: 'pdf-text' };
    const { engine, recognize } = fakeEngine([[]]);
    expect(await readPage(page, { engine })).toBe(page);
    expect(recognize).not.toHaveBeenCalled();
  });

  it('reads a picture page and keeps its raster', async () => {
    const { raster } = fakeRaster(1200, 800);
    const { engine } = fakeEngine([table()]);
    const page = await readPage({ width: 1200, height: 800, words: [], source: 'ocr', raster }, { engine, deskew: false });
    expect(page.words).toHaveLength(32);
    expect(page.raster).toBe(raster);
    expect(page.source).toBe('ocr');
  });
});
