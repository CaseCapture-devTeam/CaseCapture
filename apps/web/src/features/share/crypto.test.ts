// jsdom has no crypto.subtle and mixes up the byte-array classes Web Crypto checks; this file talks to Node's own Web Crypto.
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import {
  SHARE_KEY_CHARS,
  ShareDecryptError,
  ShareFormatError,
  ShareKeyError,
  decryptBytes,
  decryptHtml,
  encryptBytes,
  encryptHtml,
  fromBase64Url,
  generateKey,
  hasWebCrypto,
  importKey,
  toBase64Url,
  type ShareCrypto,
} from './crypto';

const c = webcrypto as unknown as ShareCrypto;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));

describe('hasWebCrypto', () => {
  it('is true for a full Web Crypto and false when subtle is missing (old browser, page that is not secure)', () => {
    expect(hasWebCrypto(c)).toBe(true);
    expect(hasWebCrypto({ getRandomValues: c.getRandomValues.bind(c) })).toBe(false);
    expect(hasWebCrypto(null)).toBe(false);
  });
  it('encrypting without Web Crypto fails with a plain error, not a crash inside the browser', async () => {
    await expect(generateKey({} as ShareCrypto)).rejects.toThrow('web_crypto_missing');
  });
});

describe('base64url', () => {
  it('round-trips and uses no padding or +/', () => {
    const bytes = new Uint8Array([251, 255, 254, 0, 1, 2, 3]);
    const text = toBase64Url(bytes);
    expect(text).toBe('-__-AAECAw');
    expect(Array.from(fromBase64Url(text))).toEqual(Array.from(bytes));
  });
  it('refuses characters outside the alphabet and impossible lengths', () => {
    expect(() => fromBase64Url('ab+d')).toThrow();
    expect(() => fromBase64Url('abcde')).toThrow();
    expect(() => fromBase64Url('ab=d')).toThrow();
  });
});

describe('keys', () => {
  it('makes a 256-bit key written as exactly 43 url-safe characters, different every time', async () => {
    const a = await generateKey(c);
    const b = await generateKey(c);
    expect(a.keyB64).toHaveLength(SHARE_KEY_CHARS);
    expect(a.keyB64).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fromBase64Url(a.keyB64)).toHaveLength(32);
    expect(a.keyB64).not.toBe(b.keyB64);
    expect((a.key.algorithm as AesKeyAlgorithm).length).toBe(256);
  });

  it('imports the text of a key it made', async () => {
    const { key, keyB64 } = await generateKey(c);
    const again = await importKey(keyB64, c);
    const bytes = await encryptHtml('<p>x</p>', key, c);
    expect(await decryptHtml(bytes, again, c)).toBe('<p>x</p>');
  });

  it('refuses a key of the wrong length or with wrong characters', async () => {
    const { keyB64 } = await generateKey(c);
    for (const bad of ['', keyB64.slice(1), keyB64 + 'A', `${keyB64.slice(0, 42)}+`, `${keyB64.slice(0, 42)}=`, ' '.repeat(43), 'é'.repeat(43)]) {
      await expect(importKey(bad, c)).rejects.toBeInstanceOf(ShareKeyError);
    }
  });

  it('refuses a 43-character text whose spare bits are not zero (not a key we made)', async () => {
    const { keyB64 } = await generateKey(c);
    // the last character carries 4 data bits and 2 spare ones; flip a spare bit
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const last = alphabet.indexOf(keyB64[42]!);
    const flipped = alphabet[last ^ 1]!;
    await expect(importKey(keyB64.slice(0, 42) + flipped, c)).rejects.toBeInstanceOf(ShareKeyError);
  });
});

describe('encryptHtml / decryptHtml', () => {
  it('lays the bytes out as "CCS1" + 12-byte iv + ciphertext with its 16-byte tag', async () => {
    const { key } = await generateKey(c);
    const bytes = await encryptHtml('hello', key, c);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('CCS1');
    expect(bytes).toHaveLength(4 + 12 + 5 + 16);
  });

  it('uses a new random iv each time', async () => {
    const { key } = await generateKey(c);
    const a = await encryptHtml('same', key, c);
    const b = await encryptHtml('same', key, c);
    expect(hex(a.subarray(4, 16))).not.toBe(hex(b.subarray(4, 16)));
  });

  it('round-trips English and Arabic text', async () => {
    const { key } = await generateKey(c);
    for (const text of ['<h1>Mona Hassan</h1>', '<h1 dir="rtl">منى حسن علي — تقويم الأسنان</h1>', '', `${'a'.repeat(1000)}ü€مرحبا`]) {
      expect(await decryptHtml(await encryptHtml(text, key, c), key, c)).toBe(text);
    }
  });

  it('round-trips a 3 MB page', async () => {
    const { key } = await generateKey(c);
    const big = `<img src="data:image/jpeg;base64,${'QUJD'.repeat(1000)}">مرحبا\n`.repeat(800);
    expect(big.length).toBeGreaterThan(3 * 1024 * 1024);
    const bytes = await encryptHtml(big, key, c);
    expect(await decryptHtml(bytes, key, c)).toBe(big);
  });

  it('fails with the wrong key', async () => {
    const a = await generateKey(c);
    const b = await generateKey(c);
    const bytes = await encryptHtml('secret', a.key, c);
    await expect(decryptHtml(bytes, b.key, c)).rejects.toBeInstanceOf(ShareDecryptError);
  });

  it('fails when any single byte of the iv, the ciphertext or the tag was changed', async () => {
    const { key } = await generateKey(c);
    const bytes = await encryptHtml('secret case', key, c);
    for (const at of [4, 15, 16, bytes.length - 17, bytes.length - 1]) {
      const bad = bytes.slice();
      bad[at] = bad[at]! ^ 0x01;
      await expect(decryptHtml(bad, key, c)).rejects.toBeInstanceOf(ShareDecryptError);
    }
  });

  it('fails when the bytes were cut short', async () => {
    const { key } = await generateKey(c);
    const bytes = await encryptHtml('secret case', key, c);
    await expect(decryptHtml(bytes.subarray(0, bytes.length - 1), key, c)).rejects.toBeInstanceOf(ShareDecryptError);
  });

  it('refuses bytes that do not start with CCS1, and bytes that are too short, as a format error', async () => {
    const { key } = await generateKey(c);
    const bytes = await encryptHtml('secret', key, c);
    const bad = bytes.slice();
    bad[3] = 0x32; // "CCS2"
    await expect(decryptHtml(bad, key, c)).rejects.toBeInstanceOf(ShareFormatError);
    await expect(decryptHtml(new TextEncoder().encode('<html>not encrypted at all, but long enough</html>'), key, c)).rejects.toBeInstanceOf(ShareFormatError);
    await expect(decryptHtml(bytes.subarray(0, 20), key, c)).rejects.toBeInstanceOf(ShareFormatError);
    await expect(decryptHtml(new Uint8Array(0), key, c)).rejects.toBeInstanceOf(ShareFormatError);
  });

  it('refuses an iv of the wrong size', async () => {
    const { key } = await generateKey(c);
    await expect(encryptHtml('x', key, c, new Uint8Array(8))).rejects.toThrow('share_iv_length');
  });

  // Pinned once (key = bytes 0..31, iv = 0xA0..0xAB), so the byte layout can never change by accident: the viewer page depends on it.
  it('matches the pinned vector', async () => {
    const keyB64 = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    const iv = unhex('a0a1a2a3a4a5a6a7a8a9aaab');
    const key = await importKey(keyB64, c);
    const html = '<p>Case ✓ مرحبا</p>';
    const bytes = await encryptHtml(html, key, c, iv);
    expect(hex(bytes)).toBe('43435331a0a1a2a3a4a5a6a7a8a9aaabda68426e24b8679f80f914f3deff186fa80181b84a107e43ec308930a065e5b6891d6f8eda3db02f6bae');
    expect(await decryptHtml(unhex(hex(bytes)), key, c)).toBe(html);
  });
});

describe('encryptBytes / decryptBytes (the same wire format, for any bytes)', () => {
  const keyB64 = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
  const iv = unhex('a0a1a2a3a4a5a6a7a8a9aaab');
  const PINNED = '43435331a0a1a2a3a4a5a6a7a8a9aaabda68426e24b8679f80f914f3deff186fa80181b84a107e43ec308930a065e5b6891d6f8eda3db02f6bae';

  it('makes exactly the bytes encryptHtml makes (pinned vector), for the text as bytes', async () => {
    const key = await importKey(keyB64, c);
    const bytes = await encryptBytes(new TextEncoder().encode('<p>Case ✓ مرحبا</p>'), key, c, iv);
    expect(hex(bytes)).toBe(PINNED);
  });

  it('a text sealed by the old function opens with the new one, and the other way round', async () => {
    const key = await importKey(keyB64, c);
    const old = await encryptHtml('hello ✓', key, c);
    expect(new TextDecoder().decode(await decryptBytes(old, key, c))).toBe('hello ✓');
    const fresh = await encryptBytes(new TextEncoder().encode('hello ✓'), key, c);
    expect(await decryptHtml(fresh, key, c)).toBe('hello ✓');
  });

  it('round-trips arbitrary binary data (every byte value) and never repeats an iv', async () => {
    const { key } = await generateKey(c);
    const data = Uint8Array.from({ length: 256 }, (_, i) => i);
    const a = await encryptBytes(data, key, c);
    const b = await encryptBytes(data, key, c);
    expect(hex(a)).not.toBe(hex(b));
    expect(Array.from(await decryptBytes(a, key, c))).toEqual(Array.from(data));
  });

  it('refuses a wrong key and a foreign frame with the same errors', async () => {
    const { key } = await generateKey(c);
    const { key: other } = await generateKey(c);
    const bytes = await encryptBytes(new Uint8Array([1, 2, 3]), key, c);
    await expect(decryptBytes(bytes, other, c)).rejects.toBeInstanceOf(ShareDecryptError);
    await expect(decryptBytes(new Uint8Array(40), key, c)).rejects.toBeInstanceOf(ShareFormatError);
  });
});
