/**
 * A tiny key/value cache for computed answers (the Insights page). Values are strings (JSON) that expire by themselves.
 * Cloudflare KV on Workers (`KvJsonCache`), plain memory on Node/dev/tests (`MemoryCache`). Nothing in here is patient data.
 */
export interface JsonCache {
  /** The stored text, or null when the key is unknown or expired. */
  get(key: string): Promise<string | null>;
  /** Store `value` for `ttlSeconds` (Cloudflare KV needs at least 60). */
  put(key: string, value: string, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Keeps entries in memory and expires them by the (injectable) clock. */
export class MemoryCache implements JsonCache {
  private readonly entries = new Map<string, { value: string; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async get(key: string): Promise<string | null> {
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return hit.value;
  }

  async put(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.entries.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 });
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

/** The small part of a Cloudflare KV namespace the cache uses (so this file needs no Workers types). */
export interface KvTextNamespaceLike {
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  get(key: string, type: 'text'): Promise<string | null>;
  delete(key: string): Promise<void>;
}

/** Cloudflare KV as the cache. Keys are prefixed so they can never collide with a stored file's key (those are 48 hex characters). */
export class KvJsonCache implements JsonCache {
  constructor(
    private readonly kv: KvTextNamespaceLike,
    private readonly prefix = 'cache:',
  ) {}

  async get(key: string): Promise<string | null> {
    return this.kv.get(this.prefix + key, 'text');
  }

  async put(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.kv.put(this.prefix + key, value, { expirationTtl: Math.max(60, Math.ceil(ttlSeconds)) });
  }

  async delete(key: string): Promise<void> {
    await this.kv.delete(this.prefix + key);
  }
}
