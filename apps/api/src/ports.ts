import type { Config } from './config.js';
import type { Db } from './db/client.js';
import type { Mailer } from './services/mailer.js';
import type { FileStorage } from './services/files.js';
import type { JsonCache } from './services/cache.js';
import type { UsageCollector } from './services/meter.js';
import type { ReceiptReader, ReceiptReaderSource } from './services/receiptReader/types.js';
import type { RateLimitNamespace } from './lib/rateLimit.js';

/** The part of a Durable Object namespace the Worker uses. */
export interface LineNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
}

export interface AppDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  storage: FileStorage;
  cache?: JsonCache;
  now: () => number;
  fetch?: typeof fetch;
  defer?: (task: Promise<unknown>) => void;
  line?: LineNamespaceLike;
  meterDb?: Db;
  meter?: UsageCollector;
  receiptReader?: ReceiptReader;
  receiptReaders?: ReceiptReaderSource;
  allowPrivatePushEndpoints?: boolean;
  rateLimitNamespace?: RateLimitNamespace;
}
