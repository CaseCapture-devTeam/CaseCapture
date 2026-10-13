import type { ReaderHints, ReaderResult, ReceiptImage, ReceiptReader } from './types.js';

/** One scripted answer: a ready result, a function that makes one (it may advance a test clock first), a thrown error, or "never answers". */
export type FakeStep = ReaderResult | (() => ReaderResult | Promise<ReaderResult>) | { throws: unknown } | { hangs: true };

export interface FakeCall {
  image: ReceiptImage;
  hints: ReaderHints;
  signal: AbortSignal | undefined;
}

/**
 * A reader for tests: answers from a queue, records every call. When the queue is empty it fails with `provider_error`.
 * It never touches the network and has no key.
 */
export class FakeReceiptReader implements ReceiptReader {
  readonly id = 'fake' as const;
  readonly calls: FakeCall[] = [];
  private readonly queue: FakeStep[];

  constructor(steps: FakeStep[] = []) {
    this.queue = [...steps];
  }

  /** Add a step at the end of the queue. */
  push(step: FakeStep): this {
    this.queue.push(step);
    return this;
  }

  async read(image: ReceiptImage, hints: ReaderHints, signal?: AbortSignal): Promise<ReaderResult> {
    this.calls.push({ image, hints, signal });
    const step = this.queue.shift();
    if (step === undefined) return { ok: false, provider: 'fake', ms: 0, reason: 'provider_error', detail: 'fake reader: queue is empty' };
    if (typeof step === 'function') return step();
    if ('throws' in step) throw step.throws;
    if ('hangs' in step) {
      return new Promise<ReaderResult>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }
    return step;
  }
}

/** A successful scripted result around the given raw answer. */
export const fakeOk = (raw: unknown, ms = 10): ReaderResult => ({ ok: true, provider: 'fake', model: 'fake-model', ms, raw });

/** A failed scripted result. */
export const fakeFail = (reason: Extract<ReaderResult, { ok: false }>['reason'], ms = 10): ReaderResult => ({ ok: false, provider: 'fake', model: 'fake-model', ms, reason });
