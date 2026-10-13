/* eslint-disable @typescript-eslint/no-explicit-any -- the tests dig into request bodies of a shape the test itself defines */
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from './prompt.js';
import { DEFAULT_WORKERS_AI_MODEL, WORKERS_AI_MODELS, answerFromOutput, createWorkersAiReader, estimateCostUsd, failureFromError, findWorkersAiModel, type WorkersAiRun } from './workersAi.js';
import type { ReceiptImage } from './types.js';

const BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 250, 251, 252, 253, 254]);
const IMAGE: ReceiptImage = { bytes: BYTES, mime: 'image/png' };
const B64 = Buffer.from(BYTES).toString('base64');
const HINTS = { nowCairo: '2026-10-13 15:00 (Africa/Cairo)' };
const ANSWER = { app: 'instapay', status: 'success', amount: 650, amount_text: '650', confidence: 0.9 };

/** A fake `run` that records what it was asked and answers. */
const recorder = (answer: unknown = { response: ANSWER }) => {
  const calls: { model: string; input: Record<string, any> }[] = [];
  const run: WorkersAiRun = async (model, input) => {
    calls.push({ model, input: input as Record<string, any> });
    return answer;
  };
  return { calls, run };
};

describe('the model table', () => {
  it('has unique ids, a doc page for each, one default, and Kimi K2.6 is it', () => {
    const ids = WORKERS_AI_MODELS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of WORKERS_AI_MODELS) {
      expect(m.id).toMatch(/^@cf\//);
      expect(m.doc).toMatch(/^https:\/\/developers\.cloudflare\.com\/workers-ai\/models\//);
    }
    expect(WORKERS_AI_MODELS.filter((m) => m.role === 'default').map((m) => m.id)).toEqual(['@cf/moonshotai/kimi-k2.6']);
    expect(DEFAULT_WORKERS_AI_MODEL).toBe('@cf/moonshotai/kimi-k2.6');
    expect(findWorkersAiModel('@cf/nobody/nothing')).toBeUndefined();
  });

  it('leaves out the models that were measured not to work with this shape', () => {
    for (const id of ['@cf/meta/llama-3.2-11b-vision-instruct', '@cf/google/gemma-4-26b-a4b-it']) expect(findWorkersAiModel(id)).toBeUndefined();
    expect(WORKERS_AI_MODELS.some((m) => /clef|moondream/.test(m.id))).toBe(false);
  });

  it('knows what Kimi costs, for the cost estimate', () => {
    expect(findWorkersAiModel('@cf/moonshotai/kimi-k2.6')?.priceUsdPerMillion).toEqual({ input: 0.95, output: 4 });
    // 2,300 in + 165 out: 2300 * 0.95 / 1e6 + 165 * 4 / 1e6
    expect(estimateCostUsd('@cf/moonshotai/kimi-k2.6', { inputTokens: 2300, outputTokens: 165 })).toBeCloseTo(0.002845, 6);
    expect(estimateCostUsd('@cf/qwen/qwen3.8-27b', { inputTokens: 1, outputTokens: 1 })).toBeUndefined();
    expect(estimateCostUsd('@cf/moonshotai/kimi-k2.6', undefined)).toBeUndefined();
  });
});

describe('the request, for every model in the table', () => {
  for (const spec of WORKERS_AI_MODELS) {
    it(`${spec.id} carries the clock line and the picture, and nothing else`, async () => {
      const { calls, run } = recorder();
      const out = await createWorkersAiReader({ run, model: spec.id }).read(IMAGE, HINTS);
      expect(out.ok).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.model).toBe(spec.id);

      const input = calls[0]!.input;
      expect(Object.keys(input).sort()).toEqual(spec.reasoningEffort ? ['max_tokens', 'messages', 'reasoning_effort', 'temperature'] : ['max_tokens', 'messages', 'temperature']);
      expect(input.max_tokens).toBe(900);
      expect(input.temperature).toBe(0);
      expect(input.reasoning_effort).toBe(spec.reasoningEffort);
      expect(input.messages).toHaveLength(2);
      expect(input.messages[0]).toEqual({ role: 'system', content: SYSTEM_PROMPT });
      expect(input.messages[1].role).toBe('user');
      expect(input.messages[1].content).toEqual([
        { type: 'text', text: 'Now in Cairo: 2026-10-13 15:00 (Africa/Cairo)' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${B64}` } },
      ]);

      // The adapter never receives an expected amount or our receiving number, so neither can be in the request.
      const withoutPicture = JSON.stringify(input).replace(B64, '');
      expect(withoutPicture).not.toMatch(/expected/i);
      expect(withoutPicture).not.toMatch(/01[0125]\d{8}/);
    });
  }

  it('Kimi K2.6 is the default and is called with reasoning switched off (high takes 40-60 s or fails)', async () => {
    const { calls, run } = recorder();
    await createWorkersAiReader({ run }).read(IMAGE, HINTS);
    expect(calls[0]!.model).toBe('@cf/moonshotai/kimi-k2.6');
    expect(calls[0]!.input.reasoning_effort).toBe('none');
    expect(WORKERS_AI_MODELS.some((m) => (m.reasoningEffort as string | undefined) === 'high')).toBe(false);
  });

  it('Llama 4 Scout and Mistral Small take no reasoning parameter; GLM and Qwen get "low"', async () => {
    for (const [model, effort] of [
      ['@cf/meta/llama-4-scout-17b-16e-instruct', undefined],
      ['@cf/mistralai/mistral-small-3.1-24b-instruct', undefined],
      ['@cf/zai-org/glm-5.3-flash', 'low'],
      ['@cf/qwen/qwen3.8-27b', 'low'],
    ] as const) {
      const { calls, run } = recorder();
      await createWorkersAiReader({ run, model }).read(IMAGE, HINTS);
      expect(calls[0]!.input.reasoning_effort).toBe(effort);
    }
  });

  it('asks for no response_format and no chat_template_kwargs (not part of the measured shape)', async () => {
    const { calls, run } = recorder();
    await createWorkersAiReader({ run }).read(IMAGE, HINTS);
    expect(calls[0]!.input.response_format).toBeUndefined();
    expect(calls[0]!.input.chat_template_kwargs).toBeUndefined();
  });
});

describe('the answer, in every shape Workers AI uses', () => {
  const read = async (output: unknown) => createWorkersAiReader({ run: async () => output, model: '@cf/meta/llama-4-scout-17b-16e-instruct' }).read(IMAGE, HINTS);

  it('takes an object in `response` (JSON mode)', async () => {
    expect(await read({ response: ANSWER })).toMatchObject({ ok: true, raw: ANSWER, provider: 'workers_ai' });
  });

  it('takes a JSON string in `response`', async () => {
    expect(await read({ response: JSON.stringify(ANSWER) })).toMatchObject({ ok: true, raw: ANSWER });
  });

  it('takes the first JSON object out of prose and code fences', async () => {
    const text = 'Sure! Here you go:\n```json\n' + JSON.stringify({ ...ANSWER, note: 'a } brace in "a string"' }) + '\n```\nAnything else?';
    expect(await read({ response: text })).toMatchObject({ ok: true, raw: { ...ANSWER, note: 'a } brace in "a string"' } });
  });

  it('takes chat-completion answers (content as a string or as parts) and the usage', async () => {
    const a = await read({ choices: [{ message: { role: 'assistant', content: JSON.stringify(ANSWER) } }], usage: { prompt_tokens: 1200, completion_tokens: 90 } });
    expect(a).toMatchObject({ ok: true, raw: ANSWER, usage: { inputTokens: 1200, outputTokens: 90 } });
    const b = await read({ choices: [{ message: { content: [{ type: 'text', text: JSON.stringify(ANSWER) }] } }] });
    expect(b).toMatchObject({ ok: true, raw: ANSWER });
  });

  it('takes the REST wrapper', async () => {
    expect(await read({ result: { response: ANSWER }, success: true, errors: [], messages: [] })).toMatchObject({ ok: true, raw: ANSWER });
  });

  it('is a bad_output when there is no JSON object', async () => {
    for (const output of [{ response: 'I cannot read this picture.' }, { response: '[1,2,3]' }, { response: null }, { choices: [{ message: { content: null } }] }, { choices: [] }, 'text', null, undefined]) {
      expect(await read(output)).toMatchObject({ ok: false, reason: 'bad_output' });
    }
  });

  it('answerFromOutput leaves the checking to the normaliser', () => {
    expect(answerFromOutput({ response: { anything: 1 } })?.raw).toEqual({ anything: 1 });
  });
});

describe('errors', () => {
  const failWith = async (e: unknown) =>
    createWorkersAiReader({
      run: async () => {
        throw e;
      },
      model: '@cf/meta/llama-4-scout-17b-16e-instruct',
    }).read(IMAGE, HINTS);

  it('maps capacity and rate limits', async () => {
    expect(await failWith(new Error('3040: Capacity temporarily exceeded, please try again.'))).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(await failWith(new Error('429 Too Many Requests'))).toMatchObject({ ok: false, reason: 'rate_limited' });
  });

  it('maps the exhausted free allocation to budget', async () => {
    expect(await failWith(new Error('4006: you have used up your daily free allocation of 10,000 neurons'))).toMatchObject({ ok: false, reason: 'budget' });
  });

  it('maps everything else to provider_error, with a short detail that carries no key', async () => {
    const out = await failWith(new Error(`5007: No such model. Authorization: Bearer ${'a'.repeat(40)} ${'x'.repeat(300)}`));
    expect(out).toMatchObject({ ok: false, reason: 'provider_error', provider: 'workers_ai' });
    if (!out.ok) {
      expect(out.detail!.length).toBeLessThanOrEqual(120);
      expect(out.detail).not.toContain('a'.repeat(32));
    }
    expect(failureFromError('plain text', false).reason).toBe('provider_error');
  });

  it('gives a timeout when the signal is aborted while the call is still running', async () => {
    const controller = new AbortController();
    const reader = createWorkersAiReader({ run: () => new Promise(() => undefined), model: '@cf/meta/llama-4-scout-17b-16e-instruct' });
    const pending = reader.read(IMAGE, HINTS, controller.signal);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('makes no call when the signal is already aborted', async () => {
    const { calls, run } = recorder();
    const controller = new AbortController();
    controller.abort();
    expect(await createWorkersAiReader({ run }).read(IMAGE, HINTS, controller.signal)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(calls).toHaveLength(0);
  });

  it('is disabled without an AI binding or with a model that is not in the table, and makes no call', async () => {
    expect(await createWorkersAiReader({ run: undefined }).read(IMAGE, HINTS)).toMatchObject({ ok: false, reason: 'disabled' });
    const { calls, run } = recorder();
    expect(await createWorkersAiReader({ run, model: '@cf/nobody/nothing' }).read(IMAGE, HINTS)).toMatchObject({ ok: false, reason: 'disabled' });
    expect(calls).toHaveLength(0);
  });
});
