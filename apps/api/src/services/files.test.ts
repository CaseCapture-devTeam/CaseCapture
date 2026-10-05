import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RECEIPT_MAX_BYTES } from '@casecapture/shared';
import { KvFileStorage, MemoryFileStorage, checkReceipt, detectReceiptType, newStorageKey, type KvNamespaceLike } from './files.js';
import { LocalFileStorage } from './filesNode.js';
import { REFERENCE_CODE_RE, generateReferenceCode } from '../lib/referenceCode.js';

const bytes = (...b: number[]) => Uint8Array.from(b);

describe('detectReceiptType (magic bytes)', () => {
  it('recognises JPEG, PNG, WebP and PDF', () => {
    expect(detectReceiptType(bytes(0xff, 0xd8, 0xff, 0xe1))?.mime).toBe('image/jpeg');
    expect(detectReceiptType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.mime).toBe('image/png');
    expect(detectReceiptType(bytes(0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x45, 0x42, 0x50))?.mime).toBe('image/webp');
    expect(detectReceiptType(new TextEncoder().encode('%PDF-1.4'))?.mime).toBe('application/pdf');
  });

  it('refuses everything else, including a RIFF file that is not WebP and truncated headers', () => {
    expect(detectReceiptType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(detectReceiptType(new TextEncoder().encode('<html>'))).toBeNull();
    expect(detectReceiptType(new TextEncoder().encode('MZ\u0090\u0000 program'))).toBeNull();
    expect(detectReceiptType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBeNull(); // WAVE
    expect(detectReceiptType(bytes(0xff, 0xd8))).toBeNull();
    expect(detectReceiptType(new Uint8Array(0))).toBeNull();
  });
});

describe('checkReceipt', () => {
  it('returns the type, size and sha256 for a valid file', () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1);
    const r = checkReceipt(png);
    expect(r).toMatchObject({ ok: true, size: 9, file: { mime: 'image/png', ext: 'png' } });
    expect(r.ok && r.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('flags empty, oversized and unsupported files', () => {
    expect(checkReceipt(new Uint8Array(0))).toEqual({ ok: false, reason: 'empty' });
    expect(checkReceipt(new Uint8Array(RECEIPT_MAX_BYTES + 1))).toEqual({ ok: false, reason: 'too_large' });
    expect(checkReceipt(new TextEncoder().encode('just text'))).toEqual({ ok: false, reason: 'unsupported_type' });
  });
});

describe('LocalFileStorage', () => {
  it('stores, reads and deletes files by random key, and refuses path tricks', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-uploads-'));
    try {
      const storage = new LocalFileStorage(path.join(dir, 'nested'));
      const key = newStorageKey();
      expect(key).toMatch(/^[a-f0-9]{48}$/);
      await storage.put(key, bytes(1, 2, 3), 'image/png');
      expect([...(await storage.get(key))!]).toEqual([1, 2, 3]);
      expect(await readdir(path.join(dir, 'nested'))).toEqual([key]);
      await expect(storage.put(key, bytes(9), 'image/png')).rejects.toThrow(); // never overwrites
      await storage.delete(key);
      expect(await storage.get(key)).toBeNull();
      await storage.delete(key); // idempotent

      await expect(storage.get('../../etc/passwd')).rejects.toThrow();
      await expect(storage.put('..\\evil', bytes(1), 'image/png')).rejects.toThrow();
      await expect(storage.delete('a/b')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('generateReferenceCode', () => {
  it('makes CC-XXXXX codes from the unambiguous Crockford alphabet', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const code = generateReferenceCode();
      expect(code).toMatch(REFERENCE_CODE_RE);
      expect(code).not.toMatch(/[ILOU]/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(290);
  });
});

describe('file expiry (used by share links)', () => {
  const fakeKv = () => {
    const puts: { key: string; options: { metadata?: unknown; expirationTtl?: number } | undefined }[] = [];
    const kv: KvNamespaceLike = {
      put: async (key, _value, options) => {
        puts.push({ key, options });
      },
      get: async () => null,
      delete: async () => undefined,
    };
    return { kv, puts };
  };

  it('KV gets an expirationTtl only when one is asked for, and never less than the 60 seconds KV allows', async () => {
    const { kv, puts } = fakeKv();
    const storage = new KvFileStorage(kv);
    await storage.put(newStorageKey(), bytes(1), 'image/png');
    await storage.put(newStorageKey(), bytes(1), 'application/octet-stream', { ttlSeconds: 8 * 86400 });
    await storage.put(newStorageKey(), bytes(1), 'application/octet-stream', { ttlSeconds: 5 });
    expect(puts[0]!.options).toEqual({ metadata: { mime: 'image/png' } });
    expect(puts[1]!.options).toEqual({ metadata: { mime: 'application/octet-stream' }, expirationTtl: 8 * 86400 });
    expect(puts[2]!.options?.expirationTtl).toBe(60);
  });

  it('the in-memory store records the requested expiry so tests can check it', async () => {
    const storage = new MemoryFileStorage();
    const a = newStorageKey();
    const b = newStorageKey();
    await storage.put(a, bytes(1), 'image/png');
    await storage.put(b, bytes(1), 'application/octet-stream', { ttlSeconds: 691200 });
    expect(storage.files.get(a)!.ttlSeconds).toBeUndefined();
    expect(storage.files.get(b)!.ttlSeconds).toBe(691200);
  });

  it('the local-folder store accepts the option and ignores it', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-uploads-'));
    try {
      const storage = new LocalFileStorage(dir);
      const key = newStorageKey();
      await storage.put(key, bytes(5), 'application/octet-stream', { ttlSeconds: 60 });
      expect([...(await storage.get(key))!]).toEqual([5]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
