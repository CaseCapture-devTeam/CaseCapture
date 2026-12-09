import { describe, expect, it } from 'vitest';
import { FakeReceiptReader, fakeFail, fakeOk } from './fake.js';
import { ATTEMPT_MS, MAX_RECEIPT_IMAGE_BYTES, MIN_RETRY_MS, TOTAL_BUDGET_MS, readReceipt } from './index.js';
import type { ReceiptReader } from './types.js';

const NOW = Date.UTC(2026, 9, 13, 12, 0);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

const answer = {
  app: 'instapay',
  status: 'success',
  amount: 650,
  amount_text: '650',
  fee: null,
  total: null,
  currency: null,
  receiver: '01055501234',
  receiver_name_masked: null,
  sender: null,
  reference: '482019375561',
  paid_at: '2026-10-12T22:42',
  digits_script: 'western',
  looks_edited: { value: false, reason: null },
  confidence: 0.9,
};

/** A clock the test moves by hand. */
const clock = () => {
  const c = { t: NOW, now: () => c.t, advance: (ms: number) => (c.t += ms) };
  return c;
};

describe('readReceipt', () => {
  it('reads and normalises a picture', async () => {
    const reader = new FakeReceiptReader([fakeOk(answer)]);
    const out = await readReceipt({ reader, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
    expect(out.result.ok).toBe(true);
    expect(out.read).toMatchObject({ app: 'instapay', amount: 65000, ref: '482019375561', receiver: '01055501234', confidence: 0.9 });
    expect(out.issues).toEqual([]);
    expect(reader.calls).toHaveLength(1);
    expect(reader.calls[0]!.hints).toEqual({ nowCairo: '2026-10-13 15:00 (Africa/Cairo)' });
    expect(reader.calls[0]!.image.mime).toBe('image/png');
  });

  it('hands the reader nothing but the picture and the clock', async () => {
    const reader = new FakeReceiptReader([fakeOk(answer)]);
    await readReceipt({ reader, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
    expect(Object.keys(reader.calls[0]!.hints)).toEqual(['nowCairo']);
    expect(Object.keys(reader.calls[0]!)).toEqual(['image', 'hints', 'signal']);
  });

  it('believes the first bytes rather than the declared type', async () => {
    const reader = new FakeReceiptReader([fakeOk(answer)]);
    await readReceipt({ reader, now: () => NOW }, { bytes: PNG, mime: 'image/jpeg' });
    expect(reader.calls[0]!.image.mime).toBe('image/png');
  });

  it('turns a nonsense answer into an empty read, not an exception', async () => {
    const reader = new FakeReceiptReader([fakeOk(null)]);
    const out = await readReceipt({ reader, now: () => NOW }, { bytes: JPEG, mime: 'image/jpeg' });
    expect(out.result.ok).toBe(true);
    expect(out.read).toEqual({});
    expect(out.issues).toEqual(['not_an_object']);
  });

  describe('time and retries', () => {
    it('retries once after a rate limit while 7 s or more of the 15 s remain', async () => {
      const c = clock();
      const reader = new FakeReceiptReader([
        () => {
          c.advance(8000);
          return fakeFail('rate_limited', 8000);
        },
        fakeOk(answer),
      ]);
      const out = await readReceipt({ reader, now: c.now }, { bytes: PNG, mime: 'image/png' });
      expect(reader.calls).toHaveLength(2);
      expect(out.result.ok).toBe(true);
      expect(out.read.amount).toBe(65000);
    });

    it('does not retry when less than 7 s remain', async () => {
      const c = clock();
      const reader = new FakeReceiptReader([
        () => {
          c.advance(8500);
          return fakeFail('provider_error', 8500);
        },
        fakeOk(answer),
      ]);
      const out = await readReceipt({ reader, now: c.now }, { bytes: PNG, mime: 'image/png' });
      expect(reader.calls).toHaveLength(1);
      expect(out.result).toMatchObject({ ok: false, reason: 'provider_error' });
      expect(out.read).toEqual({});
    });

    it('retries for rate_limited and provider_error, and only once', async () => {
      const reader = new FakeReceiptReader([fakeFail('rate_limited'), fakeFail('provider_error'), fakeOk(answer)]);
      const out = await readReceipt({ reader, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
      expect(reader.calls).toHaveLength(2);
      expect(out.result).toMatchObject({ ok: false, reason: 'provider_error' });
      expect(out.read).toEqual({});
      expect(out.extra).toEqual({});
      expect(out.issues).toEqual([]);
    });

    it.each(['timeout', 'refused', 'bad_output', 'no_key', 'budget', 'disabled'] as const)('does not retry %s', async (reason) => {
      const reader = new FakeReceiptReader([fakeFail(reason), fakeOk(answer)]);
      const out = await readReceipt({ reader, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
      expect(reader.calls).toHaveLength(1);
      expect(out.result).toMatchObject({ ok: false, reason });
    });

    it('cuts off a reader that never answers, and reports a timeout without a retry', async () => {
      const reader = new FakeReceiptReader([{ hangs: true }, fakeOk(answer)]);
      const out = await readReceipt({ reader, now: () => Date.now(), timing: { attemptMs: 30, totalMs: 500, minRetryMs: 100 } }, { bytes: PNG, mime: 'image/png' });
      expect(out.result).toMatchObject({ ok: false, reason: 'timeout' });
      expect(reader.calls).toHaveLength(1);
      expect(reader.calls[0]!.signal?.aborted).toBe(true);
      expect(out.read).toEqual({});
    });

    it('uses the 12 s attempt and 15 s total limits by default', () => {
      expect([ATTEMPT_MS, TOTAL_BUDGET_MS, MIN_RETRY_MS]).toEqual([12_000, 15_000, 7_000]);
    });

    it('retries a reader that throws (a provider_error), once', async () => {
      const reader = new FakeReceiptReader([{ throws: new Error('connection reset') }, fakeOk(answer)]);
      const out = await readReceipt({ reader, now: () => Date.now() }, { bytes: PNG, mime: 'image/png' });
      expect(reader.calls).toHaveLength(2);
      expect(out.result.ok).toBe(true);
    });
  });

  describe('gates', () => {
    it('refuses a picture over 3.5 MB without calling the reader', async () => {
      const reader = new FakeReceiptReader([fakeOk(answer)]);
      const big = new Uint8Array(MAX_RECEIPT_IMAGE_BYTES + 1);
      big.set(PNG);
      const out = await readReceipt({ reader, now: () => NOW }, { bytes: big, mime: 'image/png' });
      expect(out.result).toMatchObject({ ok: false, reason: 'too_large' });
      expect(out.read).toEqual({});
      expect(reader.calls).toHaveLength(0);
    });

    it('accepts a picture of exactly 3.5 MB', async () => {
      const reader = new FakeReceiptReader([fakeOk(answer)]);
      const edge = new Uint8Array(MAX_RECEIPT_IMAGE_BYTES);
      edge.set(PNG);
      const out = await readReceipt({ reader, now: () => NOW }, { bytes: edge, mime: 'image/png' });
      expect(out.result.ok).toBe(true);
    });

    it('refuses a PDF, by its type or by its first bytes', async () => {
      const reader = new FakeReceiptReader([fakeOk(answer), fakeOk(answer)]);
      const a = await readReceipt({ reader, now: () => NOW }, { bytes: PDF, mime: 'application/pdf' });
      const b = await readReceipt({ reader, now: () => NOW }, { bytes: PDF, mime: 'image/jpeg' });
      expect(a.result).toMatchObject({ ok: false, reason: 'unsupported_file' });
      expect(b.result).toMatchObject({ ok: false, reason: 'unsupported_file' });
      expect(reader.calls).toHaveLength(0);
    });

    it('refuses other files and empty files', async () => {
      const reader = new FakeReceiptReader([fakeOk(answer)]);
      const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
      expect((await readReceipt({ reader, now: () => NOW }, { bytes: gif, mime: 'image/gif' })).result).toMatchObject({ reason: 'unsupported_file' });
      expect((await readReceipt({ reader, now: () => NOW }, { bytes: new Uint8Array(0), mime: 'image/png' })).result).toMatchObject({ reason: 'unsupported_file' });
      expect(reader.calls).toHaveLength(0);
    });

    it('says "disabled" when no reader is configured', async () => {
      const out = await readReceipt({ reader: null, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
      expect(out.result).toMatchObject({ ok: false, provider: 'none', reason: 'disabled' });
    });
  });

  describe('never throws', () => {
    it('survives a reader that throws, asynchronously or at once', async () => {
      const asyncThrower = new FakeReceiptReader([{ throws: new Error('boom Bearer sk-ant-abcdefgh12345678') }, { throws: new Error('boom again') }]);
      const out = await readReceipt({ reader: asyncThrower, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
      expect(out.result).toMatchObject({ ok: false, reason: 'provider_error' });
      expect(JSON.stringify(out)).not.toContain('sk-ant');

      const syncThrower: ReceiptReader = {
        id: 'fake',
        read() {
          throw new Error('sync boom');
        },
      };
      const out2 = await readReceipt({ reader: syncThrower, now: () => NOW }, { bytes: PNG, mime: 'image/png' });
      expect(out2.result).toMatchObject({ ok: false, reason: 'provider_error' });
      expect(out2.read).toEqual({});
    });

    it('survives a broken clock and a broken input', async () => {
      const reader = new FakeReceiptReader([fakeOk(answer)]);
      const out = await readReceipt(
        {
          reader,
          now: () => {
            throw new Error('no clock');
          },
        },
        { bytes: PNG, mime: 'image/png' },
      );
      expect(out.result).toMatchObject({ ok: false, reason: 'provider_error' });
      const out2 = await readReceipt({ reader, now: () => NOW }, { bytes: 'not bytes' as unknown as Uint8Array, mime: 'image/png' });
      expect(out2.result).toMatchObject({ ok: false, reason: 'unsupported_file' });
    });
  });
});
