import type { ReceiptReader, ReceiptReaderSource } from './types.js';
import { createWorkersAiReader } from './workersAi.js';

export interface ReaderSourceOptions {
  /** `env.AI` of the Worker (the Workers AI binding); missing = Cloudflare's reader is not available. */
  ai: { run(model: string, input: unknown): Promise<unknown> } | undefined;
  /** `ANTHROPIC_API_KEY`; missing or blank = the Anthropic reader is not available. */
  anthropicKey: string | undefined;
}

/**
 * The readers a Worker can offer. Cloudflare's runs on the AI binding. Anthropic's is loaded ON DEMAND (`import()`), so its SDK is never read on the
 * payment path unless the owner chose it AND the key is there.
 */
export function createReaderSource(opts: ReaderSourceOptions): ReceiptReaderSource {
  const key = opts.anthropicKey?.trim() || undefined;
  const ai = opts.ai;
  let workers: ReceiptReader | undefined;
  let anthropic: ReceiptReader | undefined;
  return {
    has: (choice) => (choice === 'workers_ai' ? ai !== undefined : key !== undefined),
    async get(choice) {
      if (choice === 'workers_ai') {
        if (!ai) return null;
        workers ??= createWorkersAiReader({ run: (model, input) => ai.run(model, input) });
        return workers;
      }
      if (!key) return null;
      if (!anthropic) {
        const { createAnthropicReader } = await import('./anthropic.js');
        anthropic = createAnthropicReader({ apiKey: key });
      }
      return anthropic;
    },
  };
}
