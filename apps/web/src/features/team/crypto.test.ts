// jsdom has no crypto.subtle and mixes up the byte-array classes Web Crypto checks; this file talks to Node's own Web Crypto.
// @vitest-environment node
import { describe, expect, it, vi, beforeAll } from 'vitest';
import { webcrypto } from 'node:crypto';
import { chargeRequestSchema } from '@casecapture/shared';
import { ShareDecryptError, ShareFormatError, encryptBytes, encryptHtml, generateKey, importKey } from '@/features/share/crypto';
import { exportRefFor, openBytes, openJson, sealBytes, sealJson, sealJsonText } from './crypto';

beforeAll(() => {
  vi.stubGlobal('crypto', webcrypto);
});

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

describe('sealJson / openJson', () => {
  it('round-trips a value as bytes and as base64url text, with the share-link wire format', async () => {
    const { key } = await generateKey();
    const value = { name: 'مرحبا ✓', n: [1, 2, { x: null }] };
    const bytes = await sealJson(value, key);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x43, 0x43, 0x53, 0x31]);
    expect(await openJson(bytes, key)).toEqual(value);
    const text = await sealJsonText(value, key);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(text.length).toBeGreaterThanOrEqual(40);
    expect(await openJson(text, key)).toEqual(value);
  });
  it('a different key, a changed byte and a foreign frame are refused', async () => {
    const { key } = await generateKey();
    const { key: other } = await generateKey();
    const bytes = await sealJson({ a: 1 }, key);
    await expect(openJson(bytes, other)).rejects.toBeInstanceOf(ShareDecryptError);
    const bad = bytes.slice();
    bad[bad.length - 1]! ^= 1;
    await expect(openJson(bad, key)).rejects.toBeInstanceOf(ShareDecryptError);
    await expect(openJson(new Uint8Array(60), key)).rejects.toBeInstanceOf(ShareFormatError);
  });
  it('a share-link page (encryptHtml) opens with openJson and a sealed value opens as text: one format', async () => {
    const key = await importKey('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8');
    const page = await encryptHtml('{"v":1}', key);
    expect(await openJson(page, key)).toEqual({ v: 1 });
    const mine = await sealBytes(new TextEncoder().encode('plain'), key);
    expect(new TextDecoder().decode(await openBytes(mine, key))).toBe('plain');
    expect(hex(await encryptBytes(new Uint8Array(0), key, undefined, new Uint8Array(12))).startsWith('43435331')).toBe(true);
  });
});

describe('exportRefFor', () => {
  it('is deterministic, different per case, shaped as a version-8 UUID and accepted by the real charge schema', () => {
    const a = exportRefFor('AAAAAAAAAAAAAAAA');
    expect(exportRefFor('AAAAAAAAAAAAAAAA')).toBe(a);
    expect(exportRefFor('BBBBBBBBBBBBBBBB')).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    for (const id of ['AAAAAAAAAAAAAAAA', 'zz_-zz_-zz_-zz_-', '0123456789abcdef', 'Q'.repeat(16)]) {
      const parsed = chargeRequestSchema.safeParse({ caseRef: exportRefFor(id), cycle: 1, reason: 'first' });
      expect(parsed.success, id).toBe(true);
    }
  });
  it('is pinned (the same case id must give the same reference on every device and version)', () => {
    expect(exportRefFor('AAAAAAAAAAAAAAAA')).toBe('991204fb-a2b6-816d-8762-82d375ab88d2');
    expect(exportRefFor('AAAAAAAAAAAAAAAA')).toMatch(/^[0-9a-f-]{36}$/);
  });
});
