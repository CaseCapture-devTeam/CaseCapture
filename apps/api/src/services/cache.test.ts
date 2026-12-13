import { describe, expect, it } from 'vitest';
import { KvJsonCache, MemoryCache, type KvTextNamespaceLike } from './cache.js';

describe('MemoryCache', () => {
  it('returns what was stored until it expires, by the injected clock', async () => {
    let now = 1_000_000;
    const cache = new MemoryCache(() => now);
    expect(await cache.get('k')).toBeNull();
    await cache.put('k', '{"a":1}', 600);
    expect(await cache.get('k')).toBe('{"a":1}');
    now += 599_000;
    expect(await cache.get('k')).toBe('{"a":1}');
    now += 1_000;
    expect(await cache.get('k')).toBeNull();
  });

  it('delete removes an entry', async () => {
    const cache = new MemoryCache();
    await cache.put('k', 'v', 60);
    await cache.delete('k');
    expect(await cache.get('k')).toBeNull();
  });
});

describe('KvJsonCache', () => {
  function fakeKv() {
    const store = new Map<string, { value: string; ttl?: number }>();
    const kv: KvTextNamespaceLike = {
      async put(key, value, options) {
        store.set(key, { value, ttl: options?.expirationTtl });
      },
      async get(key) {
        return store.get(key)?.value ?? null;
      },
      async delete(key) {
        store.delete(key);
      },
    };
    return { kv, store };
  }

  it('prefixes keys (so they can never be a stored file) and passes the lifetime on', async () => {
    const { kv, store } = fakeKv();
    const cache = new KvJsonCache(kv);
    await cache.put('insights:v1:30', 'x', 600);
    expect([...store.keys()]).toEqual(['cache:insights:v1:30']);
    expect(store.get('cache:insights:v1:30')?.ttl).toBe(600);
    expect(await cache.get('insights:v1:30')).toBe('x');
    await cache.delete('insights:v1:30');
    expect(await cache.get('insights:v1:30')).toBeNull();
  });

  it('never asks KV for a lifetime under its 60-second minimum', async () => {
    const { kv, store } = fakeKv();
    await new KvJsonCache(kv).put('k', 'v', 5);
    expect(store.get('cache:k')?.ttl).toBe(60);
  });
});
