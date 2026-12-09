import { describe, expect, it } from 'vitest';
import { createReaderSource } from './source.js';

describe('the readers a Worker can offer', () => {
  const ai = { run: async () => ({ response: '{}' }) };

  it('Cloudflare reader is there when the AI binding is, and not otherwise', async () => {
    expect(createReaderSource({ ai, anthropicKey: undefined }).has('workers_ai')).toBe(true);
    const none = createReaderSource({ ai: undefined, anthropicKey: undefined });
    expect(none.has('workers_ai')).toBe(false);
    expect(await none.get('workers_ai')).toBeNull();
  });

  it('the Anthropic reader is there only with a key (a blank one is no key), and is built on demand', async () => {
    for (const key of [undefined, '', '   ']) {
      const s = createReaderSource({ ai, anthropicKey: key });
      expect(s.has('anthropic')).toBe(false);
      expect(await s.get('anthropic')).toBeNull();
    }
    const s = createReaderSource({ ai: undefined, anthropicKey: 'sk-ant-test-not-real' });
    expect(s.has('anthropic')).toBe(true);
    const reader = await s.get('anthropic');
    expect(reader?.id).toBe('anthropic');
    // the same reader is reused
    expect(await s.get('anthropic')).toBe(reader);
  });

  it('the Cloudflare reader reads through the binding it was given', async () => {
    const calls: string[] = [];
    const s = createReaderSource({
      ai: {
        run: async (model) => {
          calls.push(model);
          return { response: '{"status":"success"}' };
        },
      },
      anthropicKey: undefined,
    });
    const reader = (await s.get('workers_ai'))!;
    expect(reader.id).toBe('workers_ai');
    const result = await reader.read({ bytes: Uint8Array.from([1, 2, 3]), mime: 'image/png' }, { nowCairo: '2026-10-13 12:00 (Africa/Cairo)' });
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['@cf/moonshotai/kimi-k2.6']);
  });
});
