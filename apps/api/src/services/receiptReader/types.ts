/**
 * Reading a payment screenshot (InstaPay / Vodafone Cash) with an AI vision model, ON OUR SERVER. Payment screenshots are not patient data.
 *
 * Nothing in this folder trusts the model: an adapter only transports the picture and returns the model's raw answer; `normalize.ts` decides
 * what of it is believable; `index.ts` adds the size/type gates, the time budget and the one retry.
 */

export interface ReceiptImage {
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
}

/** Which adapter produced a result. `none` = no reader is configured (the call never reached a provider). */
export type ReaderId = 'workers_ai' | 'anthropic' | 'fake';

export type ReaderFailure =
  | 'no_key'
  | 'disabled'
  | 'budget'
  | 'rate_limited'
  | 'timeout'
  | 'provider_error'
  | 'refused'
  | 'bad_output'
  | 'unsupported_file'
  | 'too_large';

export type ReaderResult =
  | {
      ok: true;
      provider: ReaderId;
      model: string;
      /** Milliseconds this attempt took. */
      ms: number;
      /** The model's answer, parsed as JSON but NOT checked: only `normalizeAiRead` may turn it into facts. */
      raw: unknown;
      usage?: { inputTokens?: number; outputTokens?: number };
    }
  | {
      ok: false;
      provider: ReaderId | 'none';
      model?: string;
      ms: number;
      reason: ReaderFailure;
      /** At most 120 characters, never a key or a token. */
      detail?: string;
    };

/** What the caller tells the reader besides the picture. Deliberately tiny: never the expected amount, never our receiving number. */
export interface ReaderHints {
  /** Cairo wall-clock "now", e.g. "2026-10-13 15:02 (Africa/Cairo)" (see `formatNowCairo`): lets the model complete a date printed without its year. */
  nowCairo: string;
}

export interface ReceiptReader {
  id: ReaderId;
  read(image: ReceiptImage, hints: ReaderHints, signal?: AbortSignal): Promise<ReaderResult>;
}

/** What the Worker can offer, by the owner's choice. `has` is cheap and synchronous (is the binding or the key there?); `get` builds the reader (Anthropic's is loaded lazily). */
export interface ReceiptReaderSource {
  has(choice: 'workers_ai' | 'anthropic'): boolean;
  get(choice: 'workers_ai' | 'anthropic'): Promise<ReceiptReader | null>;
}
