import type { ReceiptRead } from '@casecapture/shared';
import { normalizeAiRead, type NormalizedExtra } from './normalize.js';
import { formatNowCairo } from './prompt.js';
import type { ReaderFailure, ReaderResult, ReceiptImage, ReceiptReader } from './types.js';
import { safeDetail, sniffImage } from './util.js';

export * from './types.js';
export { normalizeAiRead, normalizeParty, parseAmountText, type NormalizedExtra, type NormalizedRead } from './normalize.js';
export { ANSWER_SCHEMA, PROMPT_VERSION, SYSTEM_PROMPT, formatNowCairo } from './prompt.js';
// The Anthropic adapter is NOT re-exported here on purpose: its SDK must only be loaded when that reader is chosen (`import('./anthropic.js')`), never on the payment path.
export { createWorkersAiReader, buildWorkersAiInput, estimateCostUsd, WORKERS_AI_MODELS, DEFAULT_WORKERS_AI_MODEL, type WorkersAiRun } from './workersAi.js';
export { FakeReceiptReader, fakeFail, fakeOk } from './fake.js';

/** A picture over this size is not sent to a provider (a phone screenshot is far smaller; the web app shrinks pictures before upload). */
export const MAX_RECEIPT_IMAGE_BYTES = 3_500_000;
/** One attempt may take this long (a read measures 5-7 s on the default model). */
export const ATTEMPT_MS = 12_000;
/** The whole read (attempt, retry) may take this long. */
export const TOTAL_BUDGET_MS = 15_000;
/** A retry is only started when at least this much of the total budget is left. */
export const MIN_RETRY_MS = 7_000;

/** A timeout is NOT retried: a second 12 s wait would only make the dentist wait longer for the same silence. */
const RETRYABLE: ReadonlySet<ReaderFailure> = new Set(['rate_limited', 'provider_error']);

export interface ReadReceiptDeps {
  /** `null` = no reader is configured (the read fails with `disabled`). */
  reader: ReceiptReader | null;
  now: () => number;
  /** Tests only: shorter limits. */
  timing?: { attemptMs?: number; totalMs?: number; minRetryMs?: number };
}

/** A picture as it arrives from an upload: the declared type may be anything (a PDF, for example). */
export interface ReceiptImageInput {
  bytes: Uint8Array;
  mime: string;
}

export interface ReadReceiptOutcome {
  result: ReaderResult;
  /** What the model said, after `normalizeAiRead`. Empty when the read failed. */
  read: ReceiptRead;
  extra: NormalizedExtra;
  issues: string[];
}

const ALLOWED_MIME: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);

const failed = (provider: Extract<ReaderResult, { ok: false }>['provider'], reason: ReaderFailure, detail?: string, model?: string): ReadReceiptOutcome => ({
  result: { ok: false, provider, ...(model ? { model } : {}), ms: 0, reason, ...(detail ? { detail } : {}) },
  read: {},
  extra: {},
  issues: [],
});

/** Runs one attempt with a deadline; never throws. The reader gets an abort signal, and a reader that ignores it is still cut off. */
async function attempt(reader: ReceiptReader, image: ReceiptImage, nowCairo: string, limitMs: number): Promise<ReaderResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const started = Date.now();
  const timedOut = new Promise<ReaderResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, provider: reader.id, ms: Date.now() - started, reason: 'timeout', detail: 'no answer in time' });
    }, Math.max(1, limitMs));
  });
  try {
    // `new Promise` also catches a reader that throws before it returns a promise
    const answer = new Promise<ReaderResult>((resolve) => resolve(reader.read(image, { nowCairo }, controller.signal))).catch(
      (e: unknown): ReaderResult => ({ ok: false, provider: reader.id, ms: Date.now() - started, reason: controller.signal.aborted ? 'timeout' : 'provider_error', detail: safeDetail(e) }),
    );
    return await Promise.race([answer, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads one payment screenshot. NEVER throws: every problem comes back as a failed `result` and an empty `read`.
 *
 * Gates first (size, file type), then one attempt of at most 12 s; one retry only for `rate_limited` or `provider_error` (not a timeout), and only while
 * at least 7 s of the 15 s total budget remain. A successful answer is passed through `normalizeAiRead`.
 */
export async function readReceipt(deps: ReadReceiptDeps, input: ReceiptImageInput): Promise<ReadReceiptOutcome> {
  const provider = deps.reader?.id ?? 'none';
  try {
    if (!(input.bytes instanceof Uint8Array) || input.bytes.length === 0) return failed(provider, 'unsupported_file', 'empty file');
    if (input.bytes.length > MAX_RECEIPT_IMAGE_BYTES) return failed(provider, 'too_large', `over ${MAX_RECEIPT_IMAGE_BYTES} bytes`);
    const sniffed = sniffImage(input.bytes);
    if (sniffed === 'pdf' || input.mime === 'application/pdf') return failed(provider, 'unsupported_file', 'PDF files are not read');
    // what the first bytes say wins over what the upload claimed
    const mime = sniffed ?? (ALLOWED_MIME.has(input.mime) ? input.mime : undefined);
    if (!mime) return failed(provider, 'unsupported_file', 'not a JPEG, PNG or WebP picture');
    if (!deps.reader) return failed('none', 'disabled', 'no reader is configured');

    const attemptMs = deps.timing?.attemptMs ?? ATTEMPT_MS;
    const totalMs = deps.timing?.totalMs ?? TOTAL_BUDGET_MS;
    const minRetryMs = deps.timing?.minRetryMs ?? MIN_RETRY_MS;
    const image: ReceiptImage = { bytes: input.bytes, mime: mime as ReceiptImage['mime'] };
    const nowCairo = formatNowCairo(deps.now());
    const started = deps.now();

    let result = await attempt(deps.reader, image, nowCairo, Math.min(attemptMs, totalMs));
    if (!result.ok && RETRYABLE.has(result.reason)) {
      const left = totalMs - (deps.now() - started);
      if (left >= minRetryMs) result = await attempt(deps.reader, image, nowCairo, Math.min(attemptMs, left));
    }
    if (!result.ok) return { result, read: {}, extra: {}, issues: [] };

    const { read, extra, issues } = normalizeAiRead(result.raw, { now: deps.now() });
    return { result, read, extra, issues };
  } catch (e) {
    return failed(provider, 'provider_error', safeDetail(e));
  }
}
