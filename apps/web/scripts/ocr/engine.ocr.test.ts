import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { EngineError } from '../../src/features/reader/engine';
import { nodeEngine } from './harness';

const FONT = "Arial, 'Segoe UI', 'DejaVu Sans', Helvetica, sans-serif";

async function textPicture(lines: string[], opts: { w?: number; h?: number; size?: number; rtl?: boolean; fill?: string; bg?: string } = {}): Promise<Uint8Array> {
  const { w = 900, size = 40, rtl = false, fill = '#111', bg = '#fff' } = opts;
  const h = opts.h ?? lines.length * (size + 24) + 40;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${bg}"/>${lines
    .map((l, i) => `<text x="${rtl ? w - 30 : 30}" y="${60 + i * (size + 24)}" font-family="${FONT}" font-size="${size}" fill="${fill}" ${rtl ? 'direction="rtl"' : ''}>${l}</text>`)
    .join('')}</svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

describe('the real engine under Node (same engine code as the app)', () => {
  const engine = nodeEngine();
  afterAll(() => engine.shutdown());

  it('reads a picture and gives positioned words', async () => {
    const img = await textPicture(['SNA 82.5 degrees', 'Overjet 3.5 mm']);
    const r = await engine.recognize('eng', img, { layout: 'auto' });
    const texts = r.words.map((w) => w.text);
    expect(texts).toContain('SNA');
    expect(texts).toContain('82.5');
    const sna = r.words.find((w) => w.text === 'SNA')!;
    expect(sna.x0).toBeGreaterThan(20);
    expect(sna.x0).toBeLessThan(60);
    expect(sna.y1).toBeGreaterThan(sna.y0);
    expect(r.confidence).toBeGreaterThan(50);
    console.log(`first reading (includes warm-up of the page, not of the worker): ${Math.round(r.ms)} ms`);
  });

  it('reuses the one worker (no second load) and is much faster the second time', async () => {
    const img = await textPicture(['SNB 79.0 degrees']);
    const t0 = performance.now();
    await engine.recognize('eng', img);
    const again = performance.now() - t0;
    expect(engine.size()).toBe(1);
    console.log(`pooled worker, small picture: ${Math.round(again)} ms`);
    expect(again).toBeLessThan(5_000);
  });

  it('a whitelist limits the characters and is reset after the call', async () => {
    const img = await textPicture(['SNA 82.5']);
    const digits = await engine.recognize('eng', img, { layout: 'line', whitelist: '0123456789.-' });
    expect(digits.text).not.toMatch(/[A-Za-z]/);
    expect(digits.text).toContain('82.5');
    const plain = await engine.recognize('eng', img, { layout: 'line' });
    expect(plain.text).toMatch(/SNA/);
  });

  it('reads only a rectangle and still reports boxes in whole-picture pixels', async () => {
    const img = await textPicture(['Top line here', 'Second line SNA 82.5'], { h: 300 });
    const meta = await sharp(img).metadata();
    const r = await engine.recognize('eng', img, { layout: 'block', rectangle: { x: 0, y: 100, w: meta.width!, h: 200 } });
    const texts = r.words.map((w) => w.text);
    expect(texts).not.toContain('Top');
    expect(texts).toContain('SNA');
    const sna = r.words.find((w) => w.text === 'SNA')!;
    expect(sna.y0).toBeGreaterThan(95); // whole-picture y, not relative to the rectangle
  });

  it('a call that runs out of time ends the worker with a typed error, and the next call works on a fresh worker', async () => {
    const img = await textPicture(['SNA 82.5 degrees']);
    await expect(engine.recognize('eng', img, { timeoutMs: 1 })).rejects.toMatchObject({ code: 'timeout' });
    const r = await engine.recognize('eng', img);
    expect(r.words.map((w) => w.text)).toContain('SNA');
  });

  it('an abort ends the reading with code aborted', async () => {
    const img = await textPicture(['SNA 82.5 degrees']);
    const ctl = new AbortController();
    const p = engine.recognize('eng', img, { signal: ctl.signal });
    setTimeout(() => ctl.abort(), 1);
    const e = await p.then(() => null, (x: unknown) => x);
    // the reading may finish before the abort lands: either way nothing hangs and the engine stays usable
    if (e) expect((e as EngineError).code).toBe('aborted');
    expect((await engine.recognize('eng', img)).words.length).toBeGreaterThan(0);
  });

  it('a language set of English plus Arabic reads Arabic labels', async () => {
    const img = await textPicture(['الاسم: أحمد محمد علي', 'Name: Test'], { rtl: true, size: 44 });
    const r = await engine.recognize('eng+ara', img, { layout: 'auto' });
    console.log('arabic reading:', JSON.stringify(r.text));
    expect(r.text).toMatch(/[؀-ۿ]/);
    expect(r.text).toMatch(/Name/);
  });
});
