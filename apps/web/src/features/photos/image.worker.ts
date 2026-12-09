import { processImage } from './process';
import { renderRecipe, type RenderOptions } from './editor/render';
import type { EditRecipe } from '@casecapture/shared';

type Request = { id: number; file: Blob } | { id: number; op: 'render'; source: Blob; recipe: EditRecipe; opts?: RenderOptions };

self.onmessage = async (e: MessageEvent<Request>) => {
  const msg = e.data;
  try {
    const out = 'op' in msg ? await renderRecipe(msg.source, msg.recipe, msg.opts) : await processImage(msg.file);
    self.postMessage({ id: msg.id, ok: true, out });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err as Error)?.message ?? err) });
  }
};
