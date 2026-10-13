import { SYSTEM_PROMPT, userLine } from './prompt.js';
import type { ReaderFailure, ReaderHints, ReaderResult, ReceiptImage, ReceiptReader } from './types.js';
import { extractFirstJsonObject, safeDetail, toBase64 } from './util.js';

/**
 * Cloudflare Workers AI adapter. In the Worker `run` is `(model, input) => env.AI.run(model, input)`; in the evaluation script it is a REST call.
 * It receives the picture and the "Now in Cairo" line and nothing else: it cannot leak an expected amount or our receiving number because it never gets one.
 *
 * ONE request shape, measured on real screenshots (2026-10-13): an OpenAI-style chat body whose user message is the clock line followed by the picture as a
 * data-URI `image_url` part. No `response_format` and no `chat_template_kwargs`: the answer format is in the system prompt and the answer is read from the
 * text (first balanced `{...}`). Models that think by default are called with `reasoning_effort` turned down (see {@link WORKERS_AI_MODELS}).
 */

export type WorkersAiRun = (model: string, input: unknown) => Promise<unknown>;

/** The answer may need a few hundred tokens (about 165 measured); this leaves room without letting a runaway answer cost much. */
const MAX_OUTPUT_TOKENS = 900;

const dataUri = (image: ReceiptImage): string => `data:${image.mime};base64,${toBase64(image.bytes)}`;

export interface WorkersAiModel {
  id: string;
  /** `default`: the model we run. `fallback`: measured to work, kept for the evaluation and as a switch-over. */
  role: 'default' | 'fallback';
  /** `reasoning_effort` to send; omitted for models that take none. NEVER `high` for kimi-k2.6 (40-60 s or a failure). */
  reasoningEffort?: 'none' | 'low';
  /** US dollars per million tokens, for the cost estimate (published prices; not known for every model). */
  priceUsdPerMillion?: { input: number; output: number };
  /** What was measured (2026-10-13, real screenshots, REST chat endpoint). */
  measured: string;
  /** The page of Cloudflare's docs the model's inputs were taken from. */
  doc: string;
}

const DOCS = 'https://developers.cloudflare.com/workers-ai/models';

/**
 * Every Workers AI vision chat model this adapter is known to work with. Not here, on purpose: `@cf/meta/llama-3.2-11b-vision-instruct` (asks for a licence
 * "agree" prompt first), `@cf/google/gemma-4-26b-a4b-it` (thinks by default; empty answer at 900 tokens), `@cf/cloudflare/clef*` and `@cf/moondream/*`
 * (different inputs). Kimi K2.6 needs the Workers Paid plan.
 */
export const WORKERS_AI_MODELS: readonly WorkersAiModel[] = [
  {
    id: '@cf/moonshotai/kimi-k2.6',
    role: 'default',
    reasoningEffort: 'none',
    priceUsdPerMillion: { input: 0.95, output: 4 },
    measured: 'about 5-7 s, ~2,300 input + ~165 output tokens; all four Western-numeral screens fully right in 4 of 4 runs. reasoning_effort high: 40-60 s or fails',
    doc: `${DOCS}/kimi-k2.6/`,
  },
  { id: '@cf/meta/llama-4-scout-17b-16e-instruct', role: 'fallback', measured: '5-9 s, a few wrong fields; takes no reasoning parameter', doc: `${DOCS}/llama-4-scout-17b-16e-instruct/` },
  { id: '@cf/mistralai/mistral-small-3.1-24b-instruct', role: 'fallback', measured: '5-9 s, a few wrong fields; takes no reasoning parameter', doc: `${DOCS}/mistral-small-3.1-24b-instruct/` },
  { id: '@cf/zai-org/glm-5.3-flash', role: 'fallback', reasoningEffort: 'low', measured: '10-20 s with reasoning_effort low (reasoning cannot be switched off)', doc: `${DOCS}/glm-5.3-flash/` },
  { id: '@cf/qwen/qwen3.8-27b', role: 'fallback', reasoningEffort: 'low', measured: '10-20 s with reasoning_effort low (cannot be "none")', doc: `${DOCS}/qwen3.8-27b/` },
] as const;

export const findWorkersAiModel = (id: string): WorkersAiModel | undefined => WORKERS_AI_MODELS.find((m) => m.id === id);

/** The model we run unless told otherwise. */
export const DEFAULT_WORKERS_AI_MODEL = '@cf/moonshotai/kimi-k2.6';

/** What one read cost in US dollars, from the token counts the answer reported; undefined when the price or the counts are not known. */
export function estimateCostUsd(modelId: string, usage: { inputTokens?: number; outputTokens?: number } | undefined): number | undefined {
  const price = findWorkersAiModel(modelId)?.priceUsdPerMillion;
  if (!price || usage?.inputTokens === undefined || usage.outputTokens === undefined) return undefined;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}

/** The request body for `env.AI.run(model, body)` (and for the REST chat endpoint, which adds `model`). */
export function buildWorkersAiInput(model: WorkersAiModel, image: ReceiptImage, hints: ReaderHints): Record<string, unknown> {
  return {
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: [{ type: 'text', text: userLine(hints.nowCairo) }, { type: 'image_url', image_url: { url: dataUri(image) } }] },
    ],
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0,
    ...(model.reasoningEffort ? { reasoning_effort: model.reasoningEffort } : {}),
  };
}

/* ------------------------------ the answer ------------------------------ */

const record = (x: unknown): Record<string, unknown> | undefined => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : undefined);
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);

/** The model's JSON from any of the answer shapes of Workers AI: `{response: string | object}`, `{choices:[{message:{content}}]}`, with or without the REST `{result}` wrapper. */
export function answerFromOutput(output: unknown): { raw: unknown; usage?: { inputTokens?: number; outputTokens?: number } } | undefined {
  let o = record(output);
  if (o && o.response === undefined && o.choices === undefined && record(o.result)) o = record(o.result);
  if (!o) return undefined;

  const usageObj = record(o.usage);
  const inputTokens = num(usageObj?.prompt_tokens) ?? num(usageObj?.input_tokens);
  const outputTokens = num(usageObj?.completion_tokens) ?? num(usageObj?.output_tokens);
  const usage = inputTokens !== undefined || outputTokens !== undefined ? { ...(inputTokens !== undefined ? { inputTokens } : {}), ...(outputTokens !== undefined ? { outputTokens } : {}) } : undefined;

  let body: unknown = o.response;
  const firstChoice = Array.isArray(o.choices) ? record(o.choices[0]) : undefined;
  const message = record(firstChoice?.message);
  if (body === undefined && message) body = message.content;
  if (Array.isArray(body)) body = body.map((p) => (typeof p === 'string' ? p : String(record(p)?.text ?? ''))).join('');

  let raw: unknown;
  if (typeof body === 'string') {
    const text = body.trim();
    try {
      raw = JSON.parse(text) as unknown;
    } catch {
      raw = extractFirstJsonObject(text);
    }
  } else raw = body;
  if (!record(raw)) return undefined;
  return usage ? { raw, usage } : { raw };
}

/* ------------------------------ errors ------------------------------ */

class AbortedError extends Error {
  override name = 'AbortError';
}

export function failureFromError(e: unknown, aborted: boolean): { reason: ReaderFailure; detail: string } {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  if (aborted || (e instanceof Error && e.name === 'AbortError')) return { reason: 'timeout', detail: 'no answer in time' };
  if (/\b429\b|rate.?limit|too many requests|capacity|\b3040\b/i.test(text)) return { reason: 'rate_limited', detail: safeDetail(e) };
  if (/daily|allocation|neurons|\b3036\b|quota/i.test(text)) return { reason: 'budget', detail: safeDetail(e) };
  return { reason: 'provider_error', detail: safeDetail(e) };
}

/* ------------------------------ the reader ------------------------------ */

export interface WorkersAiReaderOptions {
  /** `env.AI.run` in the Worker, a REST call in the evaluation script. Missing (no AI binding): every read fails with `disabled`. */
  run: WorkersAiRun | undefined;
  model?: string;
}

export function createWorkersAiReader(opts: WorkersAiReaderOptions): ReceiptReader {
  const modelId = opts.model ?? DEFAULT_WORKERS_AI_MODEL;
  const spec = findWorkersAiModel(modelId);
  return {
    id: 'workers_ai',
    async read(image, hints, signal): Promise<ReaderResult> {
      const started = Date.now();
      const fail = (reason: ReaderFailure, detail?: string): ReaderResult => ({ ok: false, provider: 'workers_ai', model: modelId, ms: Date.now() - started, reason, ...(detail ? { detail: detail.slice(0, 120) } : {}) });
      if (!opts.run) return fail('disabled', 'no AI binding');
      if (!spec) return fail('disabled', 'model is not in the supported table');
      if (signal?.aborted) return fail('timeout');

      let input: Record<string, unknown>;
      try {
        input = buildWorkersAiInput(spec, image, hints);
      } catch (e) {
        return fail('provider_error', safeDetail(e));
      }

      let output: unknown;
      try {
        const call = opts.run(modelId, input);
        if (signal) {
          const stop = new Promise<never>((_, reject) => {
            if (signal.aborted) reject(new AbortedError('aborted'));
            signal.addEventListener('abort', () => reject(new AbortedError('aborted')), { once: true });
          });
          // the call may still be running after an abort; its late answer or error is ignored
          call.catch(() => undefined);
          output = await Promise.race([call, stop]);
        } else output = await call;
      } catch (e) {
        const f = failureFromError(e, signal?.aborted === true);
        return fail(f.reason, f.detail);
      }

      const answer = answerFromOutput(output);
      if (!answer) return fail('bad_output', 'the answer was not a JSON object');
      return { ok: true, provider: 'workers_ai', model: modelId, ms: Date.now() - started, raw: answer.raw, ...(answer.usage ? { usage: answer.usage } : {}) };
    },
  };
}
