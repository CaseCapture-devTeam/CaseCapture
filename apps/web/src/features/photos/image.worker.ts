import { processWithRetry } from './process';
import { renderRecipe, type RenderOptions } from './editor/render';
import type { EditRecipe } from '@casecapture/shared';

type Request = { id: number; file: Blob } | { id: number; op: 'render'; source: Blob; recipe: EditRecipe; opts?: RenderOptions };

/**
 * ONE picture at a time in this worker: a message that arrives while another is being made waits for it. (Before, every message started at once, so a
 * worker given ten photos held ten decoded pictures in memory together.) A photo that fails is retried here at a smaller decode (see `processWithRetry`),
 * never on the page.
 */
let chain: Promise<void> = Promise.resolve();

async function handle(msg: Request): Promise<void> {
  try {
    const out = 'op' in msg ? await renderRecipe(msg.source, msg.recipe, msg.opts) : await processWithRetry(msg.file);
    self.postMessage({ id: msg.id, ok: true, out });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err as Error)?.message ?? err) });
  }
}

self.onmessage = (e: MessageEvent<Request>) => {
  chain = chain.then(() => handle(e.data));
};
