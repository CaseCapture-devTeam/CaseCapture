import Anthropic from '@anthropic-ai/sdk';
import { ANSWER_SCHEMA, SYSTEM_PROMPT, userLine } from './prompt.js';
import type { ReaderFailure, ReaderResult, ReceiptReader } from './types.js';
import { extractFirstJsonObject, safeDetail, toBase64 } from './util.js';

/**
 * Anthropic adapter (official SDK, which is fetch-based and runs on Workers). The picture goes in as a base64 image block followed by the one
 * "Now in Cairo" line; the answer is forced into {@link ANSWER_SCHEMA} with structured outputs (`output_config.format`). Nothing else is sent:
 * the adapter never receives an expected amount or our receiving number.
 *
 * Request shape: Claude API skill, TypeScript README ("Vision", "Error Handling") and tool-use.md ("Structured Outputs"), model table of 2026-10-06.
 * Haiku 5.5 takes no sampling parameters (a non-default `temperature` is a 400), so none is sent; thinking is switched off (accepted at effort
 * `high` or below) because this is plain transcription and the call has a short time budget.
 */

export const ANTHROPIC_MODEL = 'claude-haiku-5-5';
const MAX_OUTPUT_TOKENS = 1024;

export interface AnthropicReaderOptions {
  /** `ANTHROPIC_API_KEY`. Missing or empty: every read fails with `no_key` and no request is made. */
  apiKey: string | undefined;
  /** Injected for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  model?: string;
  baseURL?: string;
}

export function createAnthropicReader(opts: AnthropicReaderOptions): ReceiptReader {
  const model = opts.model ?? ANTHROPIC_MODEL;
  let client: Anthropic | undefined;
  return {
    id: 'anthropic',
    async read(image, hints, signal): Promise<ReaderResult> {
      const started = Date.now();
      const fail = (reason: ReaderFailure, detail?: string): ReaderResult => ({ ok: false, provider: 'anthropic', model, ms: Date.now() - started, reason, ...(detail ? { detail: detail.slice(0, 120) } : {}) });
      if (!opts.apiKey) return fail('no_key');
      if (signal?.aborted) return fail('timeout');

      // The SDK's own retries are off (maxRetries 0): the caller owns the single retry and the time budget.
      client ??= new Anthropic({ apiKey: opts.apiKey, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.baseURL ? { baseURL: opts.baseURL } : {}) });

      let response: Anthropic.Message;
      try {
        response = await client.messages.create(
          {
            model,
            max_tokens: MAX_OUTPUT_TOKENS,
            system: SYSTEM_PROMPT,
            thinking: { type: 'disabled' },
            output_config: { effort: 'low', format: { type: 'json_schema', schema: ANSWER_SCHEMA as unknown as Record<string, unknown> } },
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'image', source: { type: 'base64', media_type: image.mime, data: toBase64(image.bytes) } },
                  { type: 'text', text: userLine(hints.nowCairo) },
                ],
              },
            ],
          },
          signal ? { signal } : undefined,
        );
      } catch (e) {
        const f = failureFromAnthropicError(e, signal?.aborted === true);
        return fail(f.reason, f.detail);
      }

      if (response.stop_reason === 'refusal') return fail('refused', 'the model declined to read this picture');
      if (response.stop_reason === 'max_tokens') return fail('bad_output', 'the answer was cut off');

      const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
      let raw: unknown;
      try {
        raw = JSON.parse(text) as unknown;
      } catch {
        raw = extractFirstJsonObject(text);
      }
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fail('bad_output', 'the answer was not a JSON object');

      return {
        ok: true,
        provider: 'anthropic',
        model,
        ms: Date.now() - started,
        raw,
        usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
      };
    },
  };
}

/** Typed SDK errors -> our failure reasons (most specific first: a timeout is also a connection error). */
export function failureFromAnthropicError(e: unknown, aborted: boolean): { reason: ReaderFailure; detail: string } {
  if (aborted || e instanceof Anthropic.APIUserAbortError || e instanceof Anthropic.APIConnectionTimeoutError) return { reason: 'timeout', detail: 'no answer in time' };
  if (e instanceof Anthropic.RateLimitError) return { reason: 'rate_limited', detail: 'HTTP 429' };
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { reason: 'provider_error', detail: `the key was not accepted (HTTP ${e.status})` };
  if (e instanceof Anthropic.InternalServerError) return { reason: 'provider_error', detail: `HTTP ${e.status}` };
  if (e instanceof Anthropic.APIConnectionError) return { reason: 'provider_error', detail: 'network error' };
  if (e instanceof Anthropic.APIError) return { reason: 'provider_error', detail: safeDetail(`HTTP ${e.status ?? '?'} ${e.message}`) };
  return { reason: 'provider_error', detail: safeDetail(e) };
}
