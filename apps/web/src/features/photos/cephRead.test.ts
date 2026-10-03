import { describe, expect, it, vi } from 'vitest';
import { EngineError, type Engine, type EngineResult, type RecognizeOptions } from '../reader/engine';
import type { RasterSource, Rect, RenderedImage } from '../reader/raster';
import type { DocPage, ReadDoc, Word } from '../reader/types';
import { tableWords, w } from './ceph/testkit';
import { CephReadCancelled, confirmWith, createCephReader } from './cephRead';
import { parseCeph, type CephReading } from './cephParse';

const REPORT = tableWords({
  header: [['Measurement', 40], ['Result', 300]],
  colX: [300],
  rows: [
    { label: 'SNA', cells: ['84.5'] },
    { label: 'IMPA', cells: ['97.0'] },
    { label: 'FMA', cells: ['31.0'] },
  ],
});

interface Call {
  layout?: string;
  whitelist?: string;
  n: number;
}

/** An engine that answers from a script: call n gets script(n, options). */
function fakeEngine(script: (n: number, o: RecognizeOptions) => Word[] | Error) {
  const calls: Call[] = [];
  const engine: Engine = {
    async recognize(_langs, _image, o = {}): Promise<EngineResult> {
      const n = calls.length + 1;
      calls.push({ layout: o.layout, whitelist: o.whitelist, n });
      if (o.signal?.aborted) throw new EngineError('aborted');
      const out = script(n, o);
      if (out instanceof Error) throw out;
      return { words: out, lines: [], text: '', confidence: 90, ms: 5 };
    },
    warm: async () => undefined,
    shutdown: async () => undefined,
    size: () => 0,
  };
  return { engine, calls };
}

function fakeRaster(width = 1200, height = 800, withSheet = true) {
  const renders: { rect?: Rect; scale: number; rotateDeg?: number; prep?: unknown }[] = [];
  const raster: RasterSource = {
    width,
    height,
    async render(o): Promise<RenderedImage> {
      renders.push({ rect: o.rect, scale: o.scale, rotateDeg: o.rotateDeg, prep: o.prep });
      // boxes the fake engine returns are already in source pixels: an identity render
      return { image: new Uint8Array([1]), width, height, rect: { x: 0, y: 0, w: width, h: height }, scale: 1, rotateDeg: 0, inverted: false };
    },
    ...(withSheet
      ? {
          async sheet(rects: Rect[]) {
            return { image: new Uint8Array([2]), width: 300, height: rects.length * 100, lines: rects.map((_, i) => ({ y0: i * 100, y1: i * 100 + 100 })) };
          },
        }
      : {}),
    strip: async () => new Blob(['x']),
    close: vi.fn(),
  };
  return { raster, renders };
}

const picDoc = (raster: RasterSource): ReadDoc => ({ kind: 'image', pages: [{ width: raster.width, height: raster.height, words: [], source: 'ocr', raster }] });
/** What the value sheet returns for these numbers (one word per line, in the line's band). */
const sheetWords = (vals: (string | null)[]): Word[] => vals.flatMap((v, i) => (v === null ? [] : [w(v, 30, i * 100 + 30)]));

const reader = (engine: Engine, extra: Parameters<typeof createCephReader>[0] = {}) => createCephReader({ engine, maxPixels: 8_000_000, ...extra });

describe('pass 0: the PDF text layer', () => {
  it('reads a text-layer page with no engine pass at all, as exact text', async () => {
    const { engine, calls } = fakeEngine(() => []);
    const page: DocPage = { width: 1200, height: 800, words: REPORT, source: 'pdf-text' };
    const p = await reader(engine).read({ kind: 'pdf', pages: [page] });
    expect(calls).toHaveLength(0);
    expect(p.readings.map((r) => [r.key, r.value, r.verified])).toEqual([['sna', 84.5, 'exact-text'], ['fma', 31, 'exact-text'], ['impa', 97, 'exact-text']]);
    expect(p.stats).toMatchObject({ passes: 0, textLayer: true });
  });
});

describe('pictures: survey, table, value sheet', () => {
  it('normally three engine passes: survey and table in layout sparse, the sheet with digits only', async () => {
    const { engine, calls } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    const { raster } = fakeRaster();
    const p = await reader(engine).read(picDoc(raster));
    expect(calls.map((c) => c.layout)).toEqual(['sparse', 'sparse', 'block']);
    expect(calls[2].whitelist).toBe('0123456789.-+');
    expect(p.readings.every((r) => r.verified === 'two-reads')).toBe(true);
    expect(p.stats?.passes).toBe(3);
  });

  it('never relies on the automatic page analysis', async () => {
    const { engine, calls } = fakeEngine(() => REPORT);
    await reader(engine).read(picDoc(fakeRaster().raster));
    expect(calls.every((c) => c.layout !== 'auto')).toBe(true);
  });

  it('the table is read straightened and enlarged from the survey: the box, the tilt and the text size come from pass A', async () => {
    const tilted = REPORT.map((x) => ({ ...x }));
    const { engine } = fakeEngine((n) => (n <= 2 ? tilted : sheetWords(['84.5', '97.0', '31.0'])));
    const { raster, renders } = fakeRaster();
    await reader(engine).read(picDoc(raster));
    expect(renders).toHaveLength(2); // survey, table (the sheet is cut by raster.sheet)
    expect(renders[1].rect).toBeDefined();
    expect(renders[1].rect!.w).toBeLessThan(1200);
    expect(renders[1].scale).toBeGreaterThan(0.7);
    // the report is read with the automatic polarity so dark reports come out dark-on-light
    expect(renders[1].prep).toMatchObject({ invert: 'auto' });
  });

  it('the dentist\'s crop replaces the detected table box', async () => {
    const { engine } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    const { raster, renders } = fakeRaster();
    await reader(engine).read(picDoc(raster), { rect: { x: 10, y: 20, w: 700, h: 500 } });
    expect(renders[1].rect).toEqual({ x: 10, y: 20, w: 700, h: 500 });
  });

  it('a second reading that disagrees keeps both values and flags the row', async () => {
    const { engine } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '91.0', '31.0'])));
    const p = await reader(engine).read(picDoc(fakeRaster().raster));
    const impa = p.readings.find((r) => r.key === 'impa')!;
    expect(impa).toMatchObject({ value: 97, verified: 'none', alternatives: [91] });
    expect(impa.flags).toContain('reread-mismatch');
  });

  it('values still unverified get a second opinion (pass C) within the normal budget of four', async () => {
    const { engine, calls } = fakeEngine((n) => (n === 3 ? [] : REPORT));
    const p = await reader(engine).read(picDoc(fakeRaster().raster));
    expect(calls).toHaveLength(4);
    expect(p.readings.every((r) => r.verified === 'two-reads')).toBe(true); // the whole table twice agrees
  });

  it('a measurement the survey saw but the table pass missed gets a second opinion even when everything else is verified', async () => {
    const withSnb = tableWords({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'SNA', cells: ['84.5'] }, { label: 'IMPA', cells: ['97.0'] }, { label: 'FMA', cells: ['31.0'] }, { label: 'SNB', cells: ['79.2'] }] });
    const { engine, calls } = fakeEngine((n) => (n === 1 || n === 4 ? withSnb : n === 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    const p = await reader(engine).read(picDoc(fakeRaster().raster));
    expect(calls).toHaveLength(4);
    expect(p.readings.find((r) => r.key === 'snb')).toMatchObject({ value: 79.2, verified: 'none' });
  });

  it('stops at once when every value is verified (no pass C)', async () => {
    const { engine, calls } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    await reader(engine).read(picDoc(fakeRaster().raster));
    expect(calls).toHaveLength(3);
  });

  it('the budget is enforced: a smaller budget means fewer passes', async () => {
    const { engine, calls } = fakeEngine(() => REPORT);
    await reader(engine, { budget: { passes: 2 } }).read(picDoc(fakeRaster().raster));
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  it('out of time: the optional passes are skipped, what was read is still returned (unverified)', async () => {
    let t = 0;
    const { engine, calls } = fakeEngine(() => REPORT);
    const p = await reader(engine, { now: () => (t += 20_000), budget: { ms: 45_000 } }).read(picDoc(fakeRaster().raster));
    expect(calls.length).toBeLessThan(3);
    expect(p.readings.length).toBe(3);
    expect(p.readings.every((r) => r.verified === 'none')).toBe(true);
  });

  it('without a sheet (a raster that cannot make one) the table is still read', async () => {
    const { engine } = fakeEngine(() => REPORT);
    const p = await reader(engine).read(picDoc(fakeRaster(1200, 800, false).raster));
    expect(p.readings).toHaveLength(3);
  });

  it('a picture with no table gives an empty result, not an error', async () => {
    const { engine } = fakeEngine(() => [w('Patient', 40, 100), w('Ahmed', 140, 100)]);
    const p = await reader(engine).read(picDoc(fakeRaster().raster));
    expect(p.found).toBe(0);
  });

  it('cancelling stops the read and rejects with CephReadCancelled', async () => {
    const ctl = new AbortController();
    const { engine, calls } = fakeEngine((n) => {
      if (n === 1) ctl.abort();
      return REPORT;
    });
    await expect(reader(engine).read(picDoc(fakeRaster().raster), { signal: ctl.signal })).rejects.toBeInstanceOf(CephReadCancelled);
    expect(calls).toHaveLength(1);
  });

  it('an engine that cannot start is an error for the dialog to show (offline first use)', async () => {
    const { engine } = fakeEngine(() => new EngineError('load-failed'));
    await expect(reader(engine).read(picDoc(fakeRaster().raster))).rejects.toMatchObject({ code: 'load-failed' });
  });

  it('reports progress in plain steps', async () => {
    const { engine } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    const steps: string[] = [];
    await reader(engine).read(picDoc(fakeRaster().raster), { onProgress: (p) => steps.push(p.step) });
    expect(steps).toEqual(['survey', 'table', 'sheet']);
  });

  it('another input merges into the same result; a verified value is never replaced by an unverified one', async () => {
    const { engine } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    const first = await reader(engine).read(picDoc(fakeRaster().raster));
    const noisy = tableWords({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'SNA', cells: ['83.9'] }, { label: 'SNB', cells: ['79.0'] }, { label: 'ANB', cells: ['5.0'] }] });
    const { engine: e2 } = fakeEngine(() => noisy);
    const merged = await reader(e2, { budget: { passes: 2 } }).read(picDoc(fakeRaster().raster), { previous: first });
    expect(merged.readings.find((r) => r.key === 'sna')).toMatchObject({ value: 84.5, verified: 'two-reads' });
    expect(merged.readings.find((r) => r.key === 'snb')).toBeDefined(); // new ones are added
  });

  it('the survey is kept: reading after asking for the table box does not survey again', async () => {
    const { engine, calls } = fakeEngine((n) => (n <= 2 ? REPORT : sheetWords(['84.5', '97.0', '31.0'])));
    const { raster } = fakeRaster();
    const r = reader(engine);
    const doc = picDoc(raster);
    const sv = await r.survey(doc);
    expect(sv.box).not.toBeNull();
    expect(calls).toHaveLength(1);
    await r.read(doc);
    expect(calls).toHaveLength(3); // table + sheet only
  });

  it('close frees the pixels', () => {
    const { raster } = fakeRaster();
    reader(fakeEngine(() => []).engine).close(picDoc(raster));
    expect(raster.close).toHaveBeenCalled();
  });
});

describe('confirmWith (second opinion of the whole table)', () => {
  const r = (key: 'sna' | 'snb', value: number, over: Partial<CephReading> = {}): CephReading => ({ ...parseCeph(`${key.toUpperCase()} ${value}`).readings[0], verified: 'none', ...over });
  it('agreement verifies, a difference flags, a measurement only the second saw is added unverified', () => {
    const out = confirmWith([r('sna', 84.5), r('snb', 79.2)], [r('sna', 84.5), r('snb', 70.2)]);
    expect(out[0].verified).toBe('two-reads');
    expect(out[1].flags).toContain('reread-mismatch');
    const added = confirmWith([r('sna', 84.5)], [r('snb', 79.2)]);
    expect(added.find((x) => x.key === 'snb')!.verified).toBe('none');
  });
});
