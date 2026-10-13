import { describe, expect, it } from 'vitest';
import { gateFailure, attemptFrom, MICRO_PER_CENT, readerAvailable } from './receiptReads.js';
import { FakeReceiptReader } from './receiptReader/fake.js';
import { createReaderSource } from './receiptReader/source.js';
import type { ReadReceiptOutcome } from './receiptReader/index.js';

describe('the two limits', () => {
  const settings = { readsPerHour: 3, aiDailyCapCents: 5 };
  it('nothing blocks when under both; the budget is checked in cents, the hourly count per dentist', () => {
    expect(gateFailure(settings, { spentTodayMicro: 5 * MICRO_PER_CENT - 1, readsLastHour: 2 })).toBeNull();
    expect(gateFailure(settings, { spentTodayMicro: 5 * MICRO_PER_CENT, readsLastHour: 0 })).toBe('budget');
    expect(gateFailure(settings, { spentTodayMicro: 0, readsLastHour: 3 })).toBe('rate_limited');
    // when both are over, the money comes first
    expect(gateFailure(settings, { spentTodayMicro: 10 * MICRO_PER_CENT, readsLastHour: 9 })).toBe('budget');
    // the owner reading again is not limited
    expect(gateFailure(settings, null)).toBeNull();
    expect(gateFailure({ ...settings, aiDailyCapCents: 0 }, { spentTodayMicro: 0, readsLastHour: 0 })).toBe('budget');
  });
});

describe('which reader is available', () => {
  const source = createReaderSource({ ai: { run: async () => ({}) }, anthropicKey: undefined });
  it('follows the owner choice and what the server has; a test reader answers for every choice but off', () => {
    expect(readerAvailable({ receiptReaders: source }, 'workers_ai')).toBe(true);
    expect(readerAvailable({ receiptReaders: source }, 'anthropic')).toBe(false);
    expect(readerAvailable({ receiptReaders: source }, 'off')).toBe(false);
    expect(readerAvailable({}, 'workers_ai')).toBe(false);
    const fake = new FakeReceiptReader();
    expect(readerAvailable({ receiptReader: fake }, 'anthropic')).toBe(true);
    expect(readerAvailable({ receiptReader: fake }, 'off')).toBe(false);
  });
});

describe('what an attempt keeps', () => {
  const ok = (extra: Partial<Extract<ReadReceiptOutcome['result'], { ok: true }>> = {}): ReadReceiptOutcome => ({
    result: { ok: true, provider: 'workers_ai', model: '@cf/moonshotai/kimi-k2.6', ms: 5400, raw: { status: 'success', big: 'x'.repeat(5000) }, usage: { inputTokens: 3100, outputTokens: 120 }, ...extra },
    read: { app: 'instapay', amount: 100 },
    extra: { status: 'success', edited: { value: true, reason: 'fonts' } },
    issues: ['looks_edited'],
  });

  it('judges the read of the server with the fingerprint of the picture, "by server", the status and "edited"', () => {
    const a = attemptFrom(ok(), 'f'.repeat(64), 1000);
    expect(a.read).toEqual({ app: 'instapay', amount: 100, status: 'success', edited: true, imageHash: 'f'.repeat(64), by: 'server' });
    expect(a.ok).toBe(true);
    expect(a.ai).toMatchObject({ v: 1, provider: 'workers_ai', ms: 5400, ok: true, issues: ['looks_edited'], extra: { status: 'success', edited: { value: true, reason: 'fonts' } } });
  });

  it('keeps the raw answer of the model as text, cut to 2,000 characters', () => {
    const a = attemptFrom(ok(), 'f'.repeat(64), 1000);
    expect(a.ai.raw!.length).toBe(2000);
  });

  it('counts the cost in millionths of a dollar from the tokens; unknown tokens or an unknown provider have no known cost', () => {
    expect(attemptFrom(ok(), 'a'.repeat(64), 1).log.costMicroUsd).toBe(3425);
    expect(attemptFrom(ok({ usage: undefined }), 'a'.repeat(64), 1).log.costMicroUsd).toBeNull();
    expect(attemptFrom(ok({ provider: 'fake' }), 'a'.repeat(64), 1).log.costMicroUsd).toBeNull();
    expect(attemptFrom(ok({ provider: 'anthropic', model: 'claude-haiku-5-5', usage: { inputTokens: 1000, outputTokens: 100 } }), 'a'.repeat(64), 1).log.costMicroUsd).toBeGreaterThan(0);
  });

  it('a failed read keeps the reason, an empty read with only the fingerprint, and no text at all in the log', () => {
    const failed: ReadReceiptOutcome = { result: { ok: false, provider: 'workers_ai', ms: 12000, reason: 'timeout', detail: 'no answer in time' }, read: {}, extra: {}, issues: [] };
    const a = attemptFrom(failed, 'b'.repeat(64), 5);
    expect(a.ok).toBe(false);
    expect(a.read).toEqual({ imageHash: 'b'.repeat(64), by: 'server' });
    expect(a.ai).toMatchObject({ ok: false, reason: 'timeout', extra: {} });
    expect(a.log).toMatchObject({ ok: false, reason: 'timeout', ms: 12000, inputTokens: null, costMicroUsd: null });
    expect(JSON.stringify(a.log)).not.toContain('no answer');
  });
});
