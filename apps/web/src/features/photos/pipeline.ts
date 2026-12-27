import type { EditRecipe } from '@casecapture/shared';
import { processWithRetry, type ProcessedImage } from './process';
import type { RenderOptions, Rendered } from './editor/render';
import { isLowMemory } from '@/lib/memory';
import { WORKER_STOPPED } from './flat';

/**
 * Small pool of image workers; falls back to the main thread when workers/OffscreenCanvas are unavailable. Each worker makes ONE picture at a time (see
 * image.worker.ts), and the pool is small (one worker on a device with 4 GB or less, else two), so the pictures in memory at once stay few.
 */
let workers: Worker[] | null = null;
let seq = 0;
let rr = 0;
const pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void; worker: Worker }>();
/** Workers that died (not a photo that failed: the worker itself) in a row; after two the pool is given up and the page does the work, one picture at a time. */
let deaths = 0;
const MAX_DEATHS = 2;

function failPendingOf(w: Worker, why: string): void {
  for (const [id, p] of [...pending]) {
    if (p.worker !== w) continue;
    pending.delete(id);
    p.rej(new Error(why));
  }
}

function pool(): Worker[] {
  if (workers) return workers;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return (workers = []);
  const n = Math.max(1, Math.min(isLowMemory() ? 1 : 2, (navigator.hardwareConcurrency || 2) - 1));
  workers = Array.from({ length: n }, () => {
    const w = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      deaths = 0;
      if (e.data.ok) p.res(e.data.out);
      else p.rej(new Error(e.data.error));
    };
    w.onerror = (e) => {
      // The worker itself failed (it could not start, or it was killed): what it was making fails now instead of waiting for ever.
      e.preventDefault?.();
      failPendingOf(w, WORKER_STOPPED);
      if (++deaths >= MAX_DEATHS) workers = [];
    };
    return w;
  });
  return workers;
}

/**
 * One photo made ready (export copy, thumbnail, picture features). A failure of the worker is NOT tried again on the page: the worker already tried a second time at a smaller
 * size, and the page doing it too would hold the whole picture in memory a second time, which is what shut tabs on small devices. Only when there is no worker at all does the page do it.
 */
export function processInBackground(file: Blob): Promise<ProcessedImage> {
  const ws = pool();
  if (!ws.length) return processWithRetry(file);
  const id = ++seq;
  const w = ws[rr++ % ws.length]!;
  return new Promise<ProcessedImage>((res, rej) => {
    pending.set(id, { res: res as (v: unknown) => void, rej, worker: w });
    w.postMessage({ id, file });
  });
}

/**
 * Renders an edited photo (see `renderEdited`) in a worker when there is one, else on the page. A recipe with text marks always
 * renders on the page, which is where the web fonts are. A failure in the worker is retried on the page. The rendering code is
 * loaded only now (it is part of the editor, not of the app's start).
 */
export async function renderInBackground(source: Blob, recipe: EditRecipe, opts: RenderOptions = {}): Promise<Rendered> {
  const onPage = async () => (await import('./editor/render')).renderRecipe(source, recipe, opts);
  const ws = recipe.annotations.some((a) => a.type === 'text') ? [] : pool();
  if (!ws.length) return onPage();
  const id = ++seq;
  const w = ws[rr++ % ws.length]!;
  return new Promise<Rendered>((res, rej) => {
    pending.set(id, { res: res as (v: unknown) => void, rej, worker: w });
    w.postMessage({ id, op: 'render', source, recipe, opts });
  }).catch(onPage);
}
