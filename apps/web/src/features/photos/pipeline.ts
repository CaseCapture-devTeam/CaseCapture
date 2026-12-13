import type { EditRecipe } from '@casecapture/shared';
import { processImage, type ProcessedImage } from './process';
import type { RenderOptions, Rendered } from './editor/render';

/** Small pool of image workers; falls back to the main thread when workers/OffscreenCanvas are unavailable. */
let workers: Worker[] | null = null;
let seq = 0;
let rr = 0;
const pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>();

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
    pending.set(id, { res: res as (v: unknown) => void, rej });
    w.postMessage({ id, file });
  }).catch(() => processImage(file));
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
  const w = ws[rr++ % ws.length];
  return new Promise<Rendered>((res, rej) => {
    pending.set(id, { res: res as (v: unknown) => void, rej });
    w.postMessage({ id, op: 'render', source, recipe, opts });
  }).catch(onPage);
}
