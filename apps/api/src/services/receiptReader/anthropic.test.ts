/* eslint-disable @typescript-eslint/no-explicit-any -- the tests dig into request bodies of a shape the test itself defines */
import { describe, expect, it } from 'vitest';
import { ANTHROPIC_MODEL, createAnthropicReader } from './anthropic.js';
import { ANSWER_SCHEMA, SYSTEM_PROMPT } from './prompt.js';
import type { ReceiptImage } from './types.js';

const BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 250, 251]);
const IMAGE: ReceiptImage = { bytes: BYTES, mime: 'image/jpeg' };
const B64 = Buffer.from(BYTES).toString('base64');
const HINTS = { nowCairo: '2026-10-13 15:00 (Africa/Cairo)' };
const TEST_KEY = 'test-key-not-real';
const ANSWER = { app: 'instapay', status: 'success', amount: 650, amount_text: '650', confidence: 0.9 };

const message = (over: Record<string, unknown> = {}) => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: ANTHROPIC_MODEL,
  content: [{ type: 'text', text: JSON.stringify(ANSWER) }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 1500, output_tokens: 120 },
  ...over,
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'content-type': 'application/json' } });

/** A fetch that records every request and answers with `respond`. It honours the abort signal, like a real fetch. */
const fakeFetch = (respond: (n: number) => Response | Promise<Response> = () => json(200, message())) => {
  const requests: { url: string; headers: Headers; body: any }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    requests.push({ url: String(input instanceof Request ? input.url : input), headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    const pending = respond(requests.length);
    return signal ? Promise.race([pending, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }))]) : pending;
  }) as typeof fetch;
  return { fetch: f, requests };
};

describe('the request', () => {
  it('sends the picture as a base64 image block, then the clock line, with the schema as the structured output', async () => {
    const { fetch, requests } = fakeFetch();
    const out = await createAnthropicReader({ apiKey: TEST_KEY, fetch }).read(IMAGE, HINTS);
    expect(out).toMatchObject({ ok: true, provider: 'anthropic', model: 'claude-haiku-5-5', raw: ANSWER, usage: { inputTokens: 1500, outputTokens: 120 } });
    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.url).toMatch(/\/v1\/messages$/);
    expect(r.headers.get('x-api-key')).toBe(TEST_KEY);
    expect(r.body.model).toBe('claude-haiku-5-5');
    expect(r.body.system).toBe(SYSTEM_PROMPT);
    expect(r.body.messages).toHaveLength(1);
    expect(r.body.messages[0].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: B64 } },
      { type: 'text', text: 'Now in Cairo: 2026-10-13 15:00 (Africa/Cairo)' },
    ]);
    expect(r.body.output_config.format).toEqual({ type: 'json_schema', schema: ANSWER_SCHEMA });
    expect(r.body.thinking).toEqual({ type: 'disabled' });
    expect(r.body.output_config.effort).toBe('low');
    expect(r.body.temperature).toBeUndefined(); // Haiku 5.5 rejects non-default sampling values
    expect(r.body.stream).toBeUndefined();
  });

  it('carries no expected amount and no receiving number (the adapter never receives them)', async () => {
    const { fetch, requests } = fakeFetch();
    await createAnthropicReader({ apiKey: TEST_KEY, fetch }).read(IMAGE, HINTS);
    const body = JSON.stringify(requests[0]!.body).replace(B64, '');
    expect(body).not.toMatch(/expected/i);
    expect(body).not.toMatch(/01[0125]\d{8}/);
  });

  it('makes no request without a key', async () => {
    const { fetch, requests } = fakeFetch();
    for (const apiKey of [undefined, '']) {
      expect(await createAnthropicReader({ apiKey, fetch }).read(IMAGE, HINTS)).toMatchObject({ ok: false, reason: 'no_key', provider: 'anthropic' });
    }
    expect(requests).toHaveLength(0);
  });

  it('makes no request when the signal is already aborted', async () => {
    const { fetch, requests } = fakeFetch();
    const controller = new AbortController();
    controller.abort();
    expect(await createAnthropicReader({ apiKey: TEST_KEY, fetch }).read(IMAGE, HINTS, controller.signal)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(requests).toHaveLength(0);
  });
});

describe('the answer', () => {
  const readWith = async (respond: (n: number) => Response | Promise<Response>) => {
    const f = fakeFetch(respond);
    const out = await createAnthropicReader({ apiKey: TEST_KEY, fetch: f.fetch }).read(IMAGE, HINTS);
    return { out, requests: f.requests };
  };

  it('is a refusal when the model declines', async () => {
    const { out } = await readWith(() => json(200, message({ stop_reason: 'refusal', content: [] })));
    expect(out).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('is bad_output when it was cut off, is not JSON, or is not an object', async () => {
    expect((await readWith(() => json(200, message({ stop_reason: 'max_tokens' })))).out).toMatchObject({ ok: false, reason: 'bad_output' });
    expect((await readWith(() => json(200, message({ content: [{ type: 'text', text: 'I cannot read this.' }] })))).out).toMatchObject({ ok: false, reason: 'bad_output' });
    expect((await readWith(() => json(200, message({ content: [{ type: 'text', text: '[1,2]' }] })))).out).toMatchObject({ ok: false, reason: 'bad_output' });
    expect((await readWith(() => json(200, message({ content: [] })))).out).toMatchObject({ ok: false, reason: 'bad_output' });
  });

  it('takes the JSON object out of surrounding text', async () => {
    const { out } = await readWith(() => json(200, message({ content: [{ type: 'text', text: `Here:\n${JSON.stringify(ANSWER)}` }] })));
    expect(out).toMatchObject({ ok: true, raw: ANSWER });
  });
});

describe('errors (one request each: the SDK does not retry, the caller does)', () => {
  const failWith = async (respond: (n: number) => Response | Promise<Response>) => {
    const f = fakeFetch(respond);
    const out = await createAnthropicReader({ apiKey: TEST_KEY, fetch: f.fetch }).read(IMAGE, HINTS);
    return { out, requests: f.requests };
  };
  const err = (type: string, message_: string) => ({ type: 'error', error: { type, message: message_ } });

  it('429 is rate_limited', async () => {
    const { out, requests } = await failWith(() => json(429, err('rate_limit_error', 'slow down')));
    expect(out).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(requests).toHaveLength(1);
  });

  it('5xx and 529 are provider_error', async () => {
    for (const status of [500, 503, 529]) {
      const { out, requests } = await failWith(() => json(status, err('api_error', 'down')));
      expect(out).toMatchObject({ ok: false, reason: 'provider_error' });
      expect(requests).toHaveLength(1);
    }
  });

  it('a rejected key is provider_error and the detail never holds the key', async () => {
    const { out } = await failWith(() => json(401, err('authentication_error', `invalid x-api-key ${TEST_KEY}`)));
    expect(out).toMatchObject({ ok: false, reason: 'provider_error' });
    expect(JSON.stringify(out)).not.toContain(TEST_KEY);
  });

  it('a bad request is provider_error', async () => {
    const { out } = await failWith(() => json(400, err('invalid_request_error', 'messages.0.content.0: bad image')));
    expect(out).toMatchObject({ ok: false, reason: 'provider_error' });
  });

  it('a network failure is provider_error', async () => {
    const { out, requests } = await failWith(() => Promise.reject(new TypeError('fetch failed')));
    expect(out).toMatchObject({ ok: false, reason: 'provider_error' });
    expect(requests).toHaveLength(1);
  });

  it('an abort while the request is running is a timeout', async () => {
    const f = fakeFetch(() => new Promise<Response>(() => undefined));
    const controller = new AbortController();
    const pending = createAnthropicReader({ apiKey: TEST_KEY, fetch: f.fetch }).read(IMAGE, HINTS, controller.signal);
    await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, reason: 'timeout' });
    expect(f.requests).toHaveLength(1);
  });

  it('every detail is at most 120 characters', async () => {
    const { out } = await failWith(() => json(400, err('invalid_request_error', 'x '.repeat(500))));
    if (!out.ok) expect(out.detail!.length).toBeLessThanOrEqual(120);
  });
});
