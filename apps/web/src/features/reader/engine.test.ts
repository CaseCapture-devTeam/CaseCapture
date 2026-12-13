import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEngine, EngineError, resultFromTesseract, type EngineEnv, type TessWorkerLike } from './engine';

const page = (text = 'SNA 82.0') => ({
  text,
  confidence: 88,
  blocks: [
    {
      paragraphs: [
        {
          lines: [
            {
              text,
              confidence: 88,
              bbox: { x0: 10, y0: 10, x1: 200, y1: 40 },
              words: text.split(' ').map((t, i) => ({ text: t, confidence: 90 - i, bbox: { x0: 10 + i * 100, y0: 10, x1: 90 + i * 100, y1: 40 } })),
            },
          ],
        },
      ],
    },
  ],
});

interface Fake extends TessWorkerLike {
  id: number;
  terminated: boolean;
  params: Record<string, string>[];
  reads: { options: unknown; at: number }[];
  /** What the next read does: resolve with a page, wait forever, or fail. */
  behaviour: 'ok' | 'hang' | 'fail';
  paramsSeenByRead: Record<string, string>[];
}

function setup(opts: { loadHangs?: boolean; errorOnLoad?: string } = {}) {
  const workers: Fake[] = [];
  const state: Record<string, string> = {};
  const createWorker = vi.fn(async (langs: string, oem: number, options: Record<string, unknown>) => {
    if (opts.errorOnLoad) {
      (options.errorHandler as (e: unknown) => void)(opts.errorOnLoad);
      return new Promise<never>(() => undefined); // like tesseract.js: never settles
    }
    if (opts.loadHangs) return new Promise<never>(() => undefined);
    const w: Fake = {
      id: workers.length,
      terminated: false,
      params: [],
      reads: [],
      paramsSeenByRead: [],
      behaviour: 'ok',
      async setParameters(p) {
        w.params.push(p);
        Object.assign(state, p);
        return {};
      },
      async recognize(_image, options2) {
        w.reads.push({ options: options2, at: Date.now() });
        w.paramsSeenByRead.push({ ...state });
        if (w.behaviour === 'hang') return new Promise<never>(() => undefined);
        if (w.behaviour === 'fail') throw 'Error attempting to read image.';
        return { data: page() };
      },
      async terminate() {
        w.terminated = true;
        return {};
      },
    };
    workers.push(w);
    void langs;
    void oem;
    return w;
  });
  const env: EngineEnv = {
    loadTesseract: async () => ({ createWorker }),
    workerOptions: async () => ({ workerPath: '/ocr/worker.min.js', corePath: '/ocr/core.js', langPath: '/ocr' }),
  };
  return { workers, createWorker, env, state };
}

const img = new Uint8Array([1, 2, 3]);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('resultFromTesseract', () => {
  it('flattens blocks into positioned words and lines', () => {
    const r = resultFromTesseract(page('Overjet 3.5 mm'));
    expect(r.words.map((w) => w.text)).toEqual(['Overjet', '3.5', 'mm']);
    expect(r.words[1]).toEqual({ text: '3.5', conf: 89, x0: 110, y0: 10, x1: 190, y1: 40 });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].words).toHaveLength(3);
    expect(r.confidence).toBe(88);
  });
  it('skips empty and box-less words, clamps confidence, copes with nothing', () => {
    const r = resultFromTesseract({
      blocks: [{ paragraphs: [{ lines: [{ words: [{ text: ' ', confidence: 50, bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } }, { text: 'a', confidence: 150 }, { text: 'b', confidence: -5, bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } }] }] }] }],
    });
    expect(r.words).toEqual([{ text: 'b', conf: 0, x0: 0, y0: 0, x1: 1, y1: 1 }]);
    expect(resultFromTesseract(null).words).toEqual([]);
    expect(resultFromTesseract({ text: 'x', blocks: null }).text).toBe('x');
  });
});

describe('engine pooling', () => {
  it('reuses one worker for every call with the same languages, and returns positioned words', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    const a = await engine.recognize('eng', img);
    await engine.recognize('eng', img, { layout: 'sparse' });
    await engine.recognize('eng', img);
    expect(s.createWorker).toHaveBeenCalledTimes(1);
    expect(s.createWorker.mock.calls[0][0]).toBe('eng');
    expect(s.createWorker.mock.calls[0][1]).toBe(1); // LSTM only
    expect(s.createWorker.mock.calls[0][2]).toMatchObject({ workerPath: '/ocr/worker.min.js', corePath: '/ocr/core.js', langPath: '/ocr' });
    expect(a.words.map((w) => w.text)).toEqual(['SNA', '82.0']);
    expect(engine.size()).toBe(1);
  });

  it('sets layout, dpi and spacing once and only sends what changed', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img, { layout: 'sparse' });
    await engine.recognize('eng', img, { layout: 'sparse' });
    await engine.recognize('eng', img, { layout: 'block', dpi: 200 });
    const w = s.workers[0];
    expect(w.params[0]).toEqual({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '11', user_defined_dpi: '300' });
    expect(w.params).toHaveLength(2);
    expect(w.params[1]).toEqual({ tessedit_pageseg_mode: '6', user_defined_dpi: '200' });
  });

  it('passes a rectangle in the form tesseract wants', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img, { rectangle: { x: 10.4, y: 20, w: 300, h: 40.6 } });
    expect(s.workers[0].reads[0].options).toEqual({ rectangle: { left: 10, top: 20, width: 300, height: 41 } });
  });

  it('runs calls on one worker one after the other', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    const order: number[] = [];
    await Promise.all([1, 2, 3].map((n) => engine.recognize('eng', img).then(() => order.push(n))));
    expect(order).toEqual([1, 2, 3]);
    expect(s.workers[0].reads).toHaveLength(3);
  });

  it('gives each language set its own worker and lets go of an idle worker for other languages', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    await engine.recognize('eng+ara', img);
    expect(s.createWorker).toHaveBeenCalledTimes(2);
    expect(s.workers[0].terminated).toBe(true);
    expect(engine.size()).toBe(1);
    await engine.recognize('eng+ara', img);
    expect(s.createWorker).toHaveBeenCalledTimes(2);
  });

  it('does not end a worker for other languages while it is reading', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'hang';
    const busy = engine.recognize('eng', img, { timeoutMs: 100_000 });
    busy.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);
    void engine.recognize('eng+ara', img);
    await vi.advanceTimersByTimeAsync(10);
    expect(s.workers[0].terminated).toBe(false);
    expect(engine.size()).toBe(2);
  });
});

describe('idle shutdown', () => {
  it('ends the worker after 90 s without a call and starts a new one on the next call', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(s.workers[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.workers[0].terminated).toBe(true);
    expect(engine.size()).toBe(0);
    await engine.recognize('eng', img);
    expect(s.createWorker).toHaveBeenCalledTimes(2);
  });

  it('a new call restarts the idle clock', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    await vi.advanceTimersByTimeAsync(60_000);
    await engine.recognize('eng', img);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.workers[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(s.workers[0].terminated).toBe(true);
  });

  it('shutdown() ends everything at once', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    await engine.shutdown();
    expect(s.workers[0].terminated).toBe(true);
    expect(engine.size()).toBe(0);
  });
});

describe('time limit', () => {
  it('ends a stuck read after 20 s with a typed error and reads the next call on a fresh worker', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'hang';
    const p = engine.recognize('eng', img);
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(s.workers[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    const e = await caught;
    expect(e).toBeInstanceOf(EngineError);
    expect((e as EngineError).code).toBe('timeout');
    expect(s.workers[0].terminated).toBe(true);
    const ok = await engine.recognize('eng', img);
    expect(ok.words).toHaveLength(2);
    expect(s.createWorker).toHaveBeenCalledTimes(2);
  });

  it('honours a per-call limit', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'hang';
    const caught = engine.recognize('eng', img, { timeoutMs: 3_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(((await caught) as EngineError).code).toBe('timeout');
  });

  it('does not count the time the worker needs to load', async () => {
    const s = setup();
    const slow = s.env.workerOptions;
    s.env.workerOptions = async () => {
      await new Promise((r) => setTimeout(r, 60_000));
      return slow();
    };
    const engine = createEngine({ env: s.env });
    const p = engine.recognize('eng', img);
    await vi.advanceTimersByTimeAsync(61_000);
    expect((await p).words).toHaveLength(2);
  });

  it('a call queued behind a timed-out one is read on the new worker', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'hang';
    const first = engine.recognize('eng', img).catch((e: unknown) => e);
    const second = engine.recognize('eng', img);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(((await first) as EngineError).code).toBe('timeout');
    expect((await second).words).toHaveLength(2);
    expect(s.workers).toHaveLength(2);
  });
});

describe('abort', () => {
  it('a read that is aborted ends the worker and rejects with code aborted', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'hang';
    const ctl = new AbortController();
    const caught = engine.recognize('eng', img, { signal: ctl.signal }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(100);
    ctl.abort();
    expect(((await caught) as EngineError).code).toBe('aborted');
    expect(s.workers[0].terminated).toBe(true);
    expect(engine.size()).toBe(0);
  });

  it('an already aborted signal rejects at once and starts nothing', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    const ctl = new AbortController();
    ctl.abort();
    await expect(engine.recognize('eng', img, { signal: ctl.signal })).rejects.toMatchObject({ code: 'aborted' });
    expect(s.createWorker).not.toHaveBeenCalled();
  });

  it('a call that is still waiting in line leaves without ending the worker that is busy', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'hang';
    const busy = engine.recognize('eng', img, { timeoutMs: 50_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    const ctl = new AbortController();
    const waiting = engine.recognize('eng', img, { signal: ctl.signal }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    ctl.abort();
    expect(((await waiting) as EngineError).code).toBe('aborted');
    expect(s.workers[0].terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(51_000);
    expect(((await busy) as EngineError).code).toBe('timeout');
  });

  it('warm() can be aborted too', async () => {
    const s = setup({ loadHangs: true });
    const engine = createEngine({ env: s.env });
    const ctl = new AbortController();
    const p = engine.warm('eng', ctl.signal).catch((e: unknown) => e);
    ctl.abort();
    expect(((await p) as EngineError).code).toBe('aborted');
  });
});

describe('whitelist', () => {
  it('applies the whitelist for the call and resets it right after', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img, { whitelist: '0123456789.-' });
    await engine.recognize('eng', img);
    const w = s.workers[0];
    expect(w.paramsSeenByRead[0].tessedit_char_whitelist).toBe('0123456789.-');
    expect(w.paramsSeenByRead[1].tessedit_char_whitelist).toBe('');
    expect(s.state.tessedit_char_whitelist).toBe('');
  });

  it('two calls with the same whitelist still read with it (the reset in between is not skipped over)', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img, { whitelist: '0123456789' });
    await engine.recognize('eng', img, { whitelist: '0123456789' });
    const w = s.workers[0];
    expect(w.paramsSeenByRead[0].tessedit_char_whitelist).toBe('0123456789');
    expect(w.paramsSeenByRead[1].tessedit_char_whitelist).toBe('0123456789');
    expect(s.state.tessedit_char_whitelist).toBe('');
  });

  it('resets even when the restricted read fails', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'fail';
    await expect(engine.recognize('eng', img, { whitelist: '01' })).rejects.toMatchObject({ code: 'recognize-failed' });
    expect(s.state.tessedit_char_whitelist).toBe('');
  });
});

describe('failures', () => {
  it('a failed read rejects with recognize-failed, ends that worker and the next call starts a clean one', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.recognize('eng', img);
    s.workers[0].behaviour = 'fail';
    const e = await engine.recognize('eng', img).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EngineError);
    expect((e as EngineError).code).toBe('recognize-failed');
    expect(s.workers[0].terminated).toBe(true);
    await engine.recognize('eng', img);
    expect(s.createWorker).toHaveBeenCalledTimes(2);
  });

  it('language data that cannot be fetched rejects with load-failed (tesseract itself never settles) and is retried next time', async () => {
    const s = setup({ errorOnLoad: 'Network error while fetching /ocr/eng.traineddata.gz. Response code: 404' });
    const engine = createEngine({ env: s.env });
    const e = await engine.recognize('eng', img).catch((x: unknown) => x);
    expect((e as EngineError).code).toBe('load-failed');
    expect((e as EngineError).message).toContain('404');
    expect(engine.size()).toBe(0);
    await engine.recognize('eng', img).catch(() => undefined);
    expect(s.createWorker).toHaveBeenCalledTimes(2);
  });

  it('a worker that never loads gives up after the load limit', async () => {
    const s = setup({ loadHangs: true });
    const engine = createEngine({ env: s.env, loadTimeoutMs: 30_000 });
    const caught = engine.recognize('eng', img).catch((x: unknown) => x);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(((await caught) as EngineError).code).toBe('load-failed');
  });

  it('warm() loads the worker without reading and rejects when it cannot', async () => {
    const s = setup();
    const engine = createEngine({ env: s.env });
    await engine.warm('eng');
    expect(s.workers[0].reads).toHaveLength(0);
    await engine.recognize('eng', img);
    expect(s.createWorker).toHaveBeenCalledTimes(1);
    const bad = setup({ errorOnLoad: 'boom' });
    await expect(createEngine({ env: bad.env }).warm('eng')).rejects.toMatchObject({ code: 'load-failed' });
  });
});
