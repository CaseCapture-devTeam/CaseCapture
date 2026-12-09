import { describe, expect, it, vi } from 'vitest';
import type { Engine, EngineResult } from '../reader/engine';
import { ocrSessionOn, pageFromEngine } from './ocrSession';

const result: EngineResult = {
  words: [],
  lines: [
    {
      text: 'SNA 82.0',
      conf: 91,
      x0: 10,
      y0: 10,
      x1: 200,
      y1: 40,
      words: [
        { text: 'SNA', conf: 95, x0: 10, y0: 10, x1: 80, y1: 40 },
        { text: '82.0', conf: 87, x0: 100, y0: 10, x1: 200, y1: 40 },
      ],
    },
  ],
  text: 'SNA 82.0\n',
  confidence: 90,
  ms: 5,
};

const engineOf = (r: EngineResult = result) => {
  const recognize = vi.fn(async (..._args: unknown[]) => r);
  const warm = vi.fn(async (_langs: string) => undefined);
  const engine: Engine = { recognize: recognize as never, warm, shutdown: async () => undefined, size: () => 1 };
  return { engine, recognize, warm };
};

describe('pageFromEngine', () => {
  it('gives the parsers lines with word confidences and boxes', () => {
    const p = pageFromEngine(result);
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0].words?.map((w) => [w.text, w.confidence])).toEqual([['SNA', 95], ['82.0', 87]]);
    expect(p.lines[0].words?.[1].bbox).toEqual({ x0: 100, y0: 10, x1: 200, y1: 40 });
    expect(p.confidence).toBe(90);
  });
  it('falls back to the plain text when the engine returned no positioned lines', () => {
    const p = pageFromEngine({ ...result, lines: [], text: 'a\nb', confidence: 120 });
    expect(p.lines.map((l) => l.text)).toEqual(['a', 'b']);
    expect(p.confidence).toBe(100);
  });
});

describe('ocrSessionOn (the old session API over the shared engine)', () => {
  it('reads with the chosen layout (sparse by default) in the session language', async () => {
    const { engine, recognize } = engineOf();
    const s = ocrSessionOn(engine, 'eng');
    const blob = new Blob(['x']);
    const page = await s.recognize(blob);
    await s.recognize(blob, 'block');
    expect(page.lines[0].text).toBe('SNA 82.0');
    expect(recognize.mock.calls[0]).toEqual(['eng', blob, { layout: 'sparse' }]);
    expect(recognize.mock.calls[1]).toEqual(['eng', blob, { layout: 'block' }]);
  });

  it('switches language only once the data is ready, and keeps the old one when it is not', async () => {
    const { engine, recognize, warm } = engineOf();
    const s = ocrSessionOn(engine, 'eng');
    await s.useLanguages('eng+ara');
    expect(warm).toHaveBeenCalledWith('eng+ara');
    await s.recognize(new Blob(['x']));
    expect(recognize.mock.calls[0][0]).toBe('eng+ara');
    warm.mockRejectedValueOnce(new Error('offline'));
    await expect(s.useLanguages('ara')).rejects.toThrow('offline');
    await s.recognize(new Blob(['x']));
    expect(recognize.mock.calls[1][0]).toBe('eng+ara');
  });

  it('close() leaves the pooled worker alone (it shuts itself down when idle)', async () => {
    const shutdown = vi.fn(async () => undefined);
    const { engine } = engineOf();
    const s = ocrSessionOn({ ...engine, shutdown }, 'eng');
    await s.close();
    expect(shutdown).not.toHaveBeenCalled();
  });
});
