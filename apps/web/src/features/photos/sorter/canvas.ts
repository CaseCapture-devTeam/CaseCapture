import type { PixelSource } from './vision';

/** A picture drawn on a canvas no bigger than `max` on its long side (optionally mirrored), for the face check and the fingerprint. Null where the browser cannot decode or draw. */
export interface SmallCanvas {
  src: PixelSource;
  w: number;
  h: number;
}

export async function smallCanvasOf(img: Blob, max: number, mirror: boolean): Promise<SmallCanvas | null> {
  if (typeof createImageBitmap === 'undefined') return null;
  const bmp = await createImageBitmap(img);
  try {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const c: HTMLCanvasElement | OffscreenCanvas = typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d') as CanvasRenderingContext2D | null;
    if (!ctx) return null;
    if (mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(bmp, 0, 0, w, h);
    return { src: c, w, h };
  } finally {
    bmp.close();
  }
}

/** Gives up on a slow job: rejects with Error('timeout') after `ms` (the job itself is not stopped). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        res(v);
      },
      (e) => {
        clearTimeout(t);
        rej(e);
      },
    );
  });
}
