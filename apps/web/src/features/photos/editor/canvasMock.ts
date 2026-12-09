import { vi } from 'vitest';

/**
 * Test support: a fake browser for the picture code. jsdom has no real canvas, so this gives `OffscreenCanvas`, `createImageBitmap`
 * and a recording 2D context. Nothing is drawn; every call is recorded so a test can say "the picture was drawn at this size, then
 * these marks, then it was encoded as a JPEG".
 */

export interface FakeCtx {
  [k: string]: unknown;
  calls: { name: string; args: unknown[] }[];
}

export interface FakeCanvas {
  width: number;
  height: number;
  /** The size it was made with (the live size is zeroed when the code frees it). */
  created: { w: number; h: number };
  ctx: FakeCtx;
  encoded: { type: string; quality: number | undefined }[];
}

export function makeFakeCtx(): FakeCtx {
  const calls: FakeCtx['calls'] = [];
  const store: Record<string, unknown> = { calls };
  return new Proxy(store, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === 'getImageData') {
        return (_x: number, _y: number, w: number, h: number) => {
          calls.push({ name: 'getImageData', args: [_x, _y, w, h] });
          return { data: new Uint8ClampedArray(w * h * 4).fill(100), width: w, height: h };
        };
      }
      if (key === 'measureText') return (text: string) => ({ width: text.length * 10 });
      return (...args: unknown[]) => {
        calls.push({ name: key, args });
      };
    },
    set(target, key: string, value) {
      target[key] = value;
      calls.push({ name: `set:${key}`, args: [value] });
      return true;
    },
  }) as FakeCtx;
}

export interface FakeBrowser {
  canvases: FakeCanvas[];
  bitmaps: { width: number; height: number; closed: boolean }[];
  /** What the next decoded pictures measure (taken in order; the last one repeats). */
  sizes: { w: number; h: number }[];
  restore: () => void;
}

export function installFakeBrowser(sizes: { w: number; h: number }[] = [{ w: 4000, h: 3000 }]): FakeBrowser {
  const canvases: FakeCanvas[] = [];
  const bitmaps: FakeBrowser['bitmaps'] = [];
  const fake: FakeBrowser = { canvases, bitmaps, sizes: [...sizes], restore: () => undefined };

  class FakeOffscreenCanvas {
    width: number;
    height: number;
    ctx = makeFakeCtx();
    encoded: FakeCanvas['encoded'] = [];
    created: { w: number; h: number };
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
      this.created = { w, h };
      canvases.push(this as unknown as FakeCanvas);
    }
    getContext() {
      return this.ctx;
    }
    async convertToBlob(o: { type: string; quality?: number }) {
      this.encoded.push({ type: o.type, quality: o.quality });
      return new Blob([`${this.width}x${this.height}`], { type: o.type });
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => {
      const s = fake.sizes.length > 1 ? fake.sizes.shift()! : fake.sizes[0]!;
      const bmp = { width: s.w, height: s.h, closed: false, close() { this.closed = true; } };
      bitmaps.push(bmp);
      return bmp;
    }),
  );
  fake.restore = () => vi.unstubAllGlobals();
  return fake;
}

/** A real canvas element in jsdom has no drawing: give it the same recording context and encoder (for the code that insists on the page's own canvas). */
export function installFakeDomCanvas(): { canvases: FakeCanvas[]; restore: () => void } {
  const canvases: FakeCanvas[] = [];
  const ctxs = new WeakMap<HTMLCanvasElement, FakeCtx>();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    let c = ctxs.get(this);
    if (!c) {
      c = makeFakeCtx();
      ctxs.set(this, c);
      canvases.push(Object.assign(this, { ctx: c, encoded: [] as FakeCanvas['encoded'], created: { w: this.width, h: this.height } }) as unknown as FakeCanvas);
    }
    return c as never;
  } as never);
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, quality?: number) {
    (this as unknown as FakeCanvas).encoded.push({ type: type ?? 'image/png', quality });
    cb(new Blob([`${this.width}x${this.height}`], { type }));
  } as never);
  return {
    canvases,
    restore: () => {
      getContext.mockRestore();
      toBlob.mockRestore();
    },
  };
}
