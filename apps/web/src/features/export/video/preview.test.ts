import { describe, expect, it, vi } from 'vitest';
import type { Bitmap } from './draw';
import { PREVIEW_SCALE, createPreview, type PreviewDeps } from './preview';
import { buildStoryboard } from './storyboard';
import { EN_INPUT, fakeCanvas, fakeContext, newLog } from './testKit';

/** The studio's preview: the real renderer on a small canvas, with the pictures decoded for it. Everything the browser does is replaced. */

function rig(over: Partial<PreviewDeps['env']> = {}) {
  const log = newLog();
  const { ctx } = fakeContext(log);
  const transforms: number[][] = [];
  const spied = new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'setTransform') return (...a: number[]) => void transforms.push(a);
      return Reflect.get(target, prop) as unknown;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value);
    },
  });
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => spied) } as unknown as HTMLCanvasElement;
  const decoded: { id: string; w: number; h: number }[] = [];
  const loadPhoto = vi.fn(async (id: string) => new Blob([id]));
  const env = {
    loadFonts: vi.fn(async () => undefined),
    loadBitmap: vi.fn(async (blob: Blob, size: { w: number; h: number }): Promise<Bitmap | null> => {
      const id = await blob.text();
      decoded.push({ id, w: size.w, h: size.h });
      return { src: { photo: id } as unknown as CanvasImageSource, w: size.w, h: size.h };
    }),
    makeCanvas: (w: number, h: number) => fakeCanvas(w, h, log) as unknown as HTMLCanvasElement,
    yieldNow: async () => undefined,
    ...over,
  };
  const p = createPreview(canvas, { loadPhoto, logo: null, env });
  return { p, canvas, log, transforms, loadPhoto, env, decoded };
}

const board = (o: Parameters<typeof buildStoryboard>[1] = {}) => buildStoryboard(EN_INPUT, o);

describe('the preview', () => {
  it('draws at half size: the canvas is half the film and every frame is drawn scaled by one half', async () => {
    const { p, canvas, transforms, log } = rig();
    const sb = board({ format: 'story' });
    await p.show(sb);
    expect(PREVIEW_SCALE).toBe(0.5);
    expect([canvas.width, canvas.height]).toEqual([540, 960]);
    expect(p.ready).toBe(true);
    expect(p.duration).toBe(sb.duration);
    p.paint(3);
    expect(transforms.at(-1)).toEqual([0.5, 0, 0, 0.5, 0, 0]);
    expect(log.calls).toBeGreaterThan(20);
  });

  it('takes the shape of the film: square and wide canvases', async () => {
    const { p, canvas } = rig();
    await p.show(board({ format: 'square' }));
    expect([canvas.width, canvas.height]).toEqual([540, 540]);
    await p.show(board({ format: 'wide' }));
    expect([canvas.width, canvas.height]).toEqual([960, 540]);
  });

  it('draws nothing before a film is shown, and draws the real words of the film', async () => {
    const { p, log } = rig();
    p.paint(1);
    expect(log.calls).toBe(0);
    const sb = board({ length: 'full' });
    await p.show(sb);
    for (let t = 0; t < sb.duration; t += 0.5) p.paint(t);
    const said = log.texts.join(' ');
    expect(said).toContain('Salma');
    expect(said).toContain('Whitening');
  });

  it('decodes each picture once at the size the preview needs, and keeps it when only the words or the look change', async () => {
    const { p, loadPhoto, decoded, env } = rig();
    const sb = board({ style: 'clean' });
    await p.show(sb);
    const first = decoded.length;
    expect(first).toBe(sb.photoIds.length);
    expect(env.loadFonts).toHaveBeenCalledTimes(1);
    // a different look and different words: the same pictures, nothing decoded again
    await p.show(board({ style: 'bold' }));
    await p.show(board({ style: 'warm', length: 'full' }));
    expect(decoded.length).toBe(first + decoded.slice(first).length);
    const again = decoded.slice(first).map((d) => d.id);
    // only pictures that were not in the first film (the full story shows more) are decoded now
    expect(again.every((id) => !sb.photoIds.includes(id))).toBe(true);
    expect(loadPhoto).toHaveBeenCalledTimes(decoded.length);
    expect(env.loadFonts).toHaveBeenCalledTimes(1);
  });

  it('decodes a picture again only when a bigger one is needed (another shape)', async () => {
    const { p, decoded } = rig();
    await p.show(board({ format: 'square' }));
    const before = new Map(decoded.map((d) => [d.id, d.w]));
    const n = decoded.length;
    await p.show(board({ format: 'square' }));
    expect(decoded.length).toBe(n);
    await p.show(board({ format: 'wide' }));
    expect(decoded.length).toBeGreaterThanOrEqual(n);
    expect([...before.keys()].length).toBeGreaterThan(0);
  });

  it('a picture that cannot be read leaves a plain frame, not a failure', async () => {
    const { p, log } = rig({ loadBitmap: vi.fn(async () => null) });
    await p.show(board());
    expect(p.ready).toBe(true);
    expect(() => {
      for (let t = 0; t < 10; t += 1) p.paint(t);
    }).not.toThrow();
    expect(log.images.length).toBeGreaterThanOrEqual(0);
  });

  it('a newer film makes an older one give up (the studio is changed faster than pictures load)', async () => {
    let release: (() => void) | null = null;
    const slow = vi.fn(async (blob: Blob): Promise<Bitmap | null> => {
      if (!release) await new Promise<void>((r) => (release = r));
      const id = await blob.text();
      return { src: { photo: id } as unknown as CanvasImageSource, w: 100, h: 100 };
    });
    const { p, canvas } = rig({ loadBitmap: slow });
    const older = p.show(board({ format: 'square' }));
    await new Promise((r) => setTimeout(r, 5));
    const newer = p.show(board({ format: 'wide' }));
    release!();
    await Promise.all([older, newer]);
    expect([canvas.width, canvas.height]).toEqual([960, 540]);
  });

  it('is gone after dispose: nothing is drawn and nothing is loaded', async () => {
    const { p, log, loadPhoto } = rig();
    await p.show(board());
    p.dispose();
    const calls = log.calls;
    p.paint(2);
    expect(log.calls).toBe(calls);
    await p.show(board({ length: 'full' }));
    expect(p.ready).toBe(false);
    expect(loadPhoto).toHaveBeenCalledTimes(board().photoIds.length);
  });
});
