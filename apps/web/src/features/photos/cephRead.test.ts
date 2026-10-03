import { describe, expect, it, vi } from 'vitest';
import { CephReadCancelled, scanCephImage, type CephReadDeps } from './cephRead';
import { pageFromText, regroupIntoRows, type OcrPage, type OcrSession, type OcrWord } from './ocrSession';
import type { RegionRenderer } from './ocr';
import type { OcrRegion, RenderOptions } from './ocrImage';

interface Call {
  region: OcrRegion;
  opts: RenderOptions;
  layout: string;
}

function fakeDeps(script: (c: Call, n: number) => OcrPage | string | Error | null) {
  const calls: Call[] = [];
  const session: OcrSession = {
    recognize: vi.fn(async (blob: Blob, layout = 'sparse') => {
      const meta = JSON.parse(await blob.text()) as Omit<Call, 'layout'>;
      const call = { ...meta, layout };
      calls.push(call);
      const out = script(call, calls.length);
      if (out instanceof Error) throw out;
      if (!out) return pageFromText('');
      return typeof out === 'string' ? pageFromText(out, 90) : out;
    }),
    useLanguages: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  const closed = vi.fn();
  const open = vi.fn(
    async (): Promise<RegionRenderer> => ({
      render: async (region, opts) => ({ blob: new Blob([JSON.stringify({ region, opts })]), inverted: false }),
      close: closed,
    }),
  );
  const deps: CephReadDeps = { session, open };
  return { deps, calls, closed };
}

const FULL = `Measurement Norm Value Diff
SNA 82.0 84.5 2.5
SNB 80.0 79.2 -0.8
ANB 2.0 5.3 3.3
Wits 0.0 3.1 3.1
FMA 25.0 31.0 6.0
SN-MP 32.0 38.4 6.4
LAFH 55.0 58.2 3.2
U1-SN 103.0 111.5 8.5
IMPA 90.0 97.0 7.0
Interincisal 131.0 118.0 -13.0`;

const img = new Blob(['x']);

describe('scanCephImage', () => {
  it('stops after the first pass when most measurements are found; reports are not inverted', async () => {
    const { deps, calls, closed } = fakeDeps(() => FULL);
    const r = await scanCephImage(img, deps);
    expect(r.readings.length).toBe(10);
    expect(calls).toHaveLength(1);
    expect(calls[0].opts).toMatchObject({ invert: false });
    expect(calls[0].region).toBe('full');
    expect(closed).toHaveBeenCalled();
  });

  it('combines passes: the right half has what the whole picture missed', async () => {
    const { deps, calls } = fakeDeps((c) => (c.region === 'full' && !c.opts.binarize ? 'SNA 84.5' : c.region === 'right' ? 'SNB 79.2\nIMPA 97' : null));
    const r = await scanCephImage(img, deps);
    expect(r.readings.map((x) => [x.key, x.value])).toEqual([['sna', 84.5], ['snb', 79.2], ['impa', 97]]);
    expect(calls.map((c) => c.region).slice(0, 2)).toEqual(['full', 'right']);
  });

  it('stops when extra passes add nothing', async () => {
    const { deps, calls } = fakeDeps((c) => (c.region === 'full' && c.layout === 'auto' ? 'SNA 84.5' : null));
    await scanCephImage(img, deps);
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('tries the opposite polarity once when nothing at all is found', async () => {
    const { deps, calls } = fakeDeps((c) => (c.opts.invert === 'opposite' ? 'SNA 84.5\nSNB 79.2' : null));
    const r = await scanCephImage(img, deps);
    expect(calls).toHaveLength(5);
    expect(calls[4].opts).toMatchObject({ invert: 'opposite' });
    expect(r.readings).toHaveLength(2);
  });

  it('returns an empty result when the picture has nothing', async () => {
    const { deps } = fakeDeps(() => null);
    const r = await scanCephImage(img, deps);
    expect(r.found).toBe(0);
  });

  it('cancels between passes', async () => {
    const ctl = new AbortController();
    const { deps, calls } = fakeDeps((_c, n) => {
      if (n === 1) ctl.abort();
      return null;
    });
    await expect(scanCephImage(img, deps, { signal: ctl.signal })).rejects.toBeInstanceOf(CephReadCancelled);
    expect(calls).toHaveLength(1);
  });

  it('reports progress', async () => {
    const { deps } = fakeDeps(() => null);
    const seen: unknown[] = [];
    await scanCephImage(img, deps, { onProgress: (p) => seen.push(p) });
    expect(seen[0]).toEqual({ pass: 1, total: 4 });
  });

  it('surfaces a broken reader instead of "nothing found"', async () => {
    const { deps } = fakeDeps(() => new Error('Failed to fetch'));
    await expect(scanCephImage(img, deps)).rejects.toThrow('Failed to fetch');
  });
});

describe('regroupIntoRows', () => {
  const w = (text: string, x: number, y: number, conf = 90): OcrWord => ({ text, confidence: conf, bbox: { x0: x, y0: y, x1: x + 40, y1: y + 20 } });
  it('puts the cells of a table row back together even when the reader made one line per cell', () => {
    const page: OcrPage = {
      text: '',
      confidence: 80,
      lines: [
        { text: '84.5', confidence: 90, words: [w('84.5', 300, 102)] },
        { text: 'SNA', confidence: 90, words: [w('SNA', 10, 100)] },
        { text: '82.0', confidence: 90, words: [w('82.0', 150, 99)] },
        { text: 'SNB', confidence: 90, words: [w('SNB', 10, 140)] },
        { text: '79.2', confidence: 90, words: [w('79.2', 300, 141)] },
        { text: '80.0', confidence: 90, words: [w('80.0', 150, 142)] },
      ],
    };
    const rows = regroupIntoRows(page);
    expect(rows.lines.map((l) => l.text)).toEqual(['SNA 82.0 84.5', 'SNB 80.0 79.2']);
  });
  it('leaves pages without positions alone', () => {
    const p = pageFromText('a\nb');
    expect(regroupIntoRows(p)).toBe(p);
  });
});
