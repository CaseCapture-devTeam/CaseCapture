import { processImage, type ProcessedImage } from './process';

/** Small pool of image workers; falls back to the main thread when workers/OffscreenCanvas are unavailable. */
let workers: Worker[] | null = null;
let seq = 0;
let rr = 0;
const pending = new Map<number, { res: (v: ProcessedImage) => void; rej: (e: Error) => void }>();

function pool(): Worker[] {
  if (workers) return workers;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return (workers = []);
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  workers = Array.from({ length: n }, () => {
    const w = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.res(e.data.out);
      else p.rej(new Error(e.data.error));
    };
    return w;
  });
  return workers;
}

export function processInBackground(file: Blob): Promise<ProcessedImage> {
  const ws = pool();
  if (!ws.length) return processImage(file);
  const id = ++seq;
  const w = ws[rr++ % ws.length];
  return new Promise<ProcessedImage>((res, rej) => {
    pending.set(id, { res, rej });
    w.postMessage({ id, file });
  }).catch(() => processImage(file));
}
