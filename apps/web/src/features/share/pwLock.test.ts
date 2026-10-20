// jsdom has no crypto.subtle; this file talks to Node's own Web Crypto.
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { SHARE_PW_BOX_RE, SHARE_PW_ITERATIONS_MIN, sharePwRoundsOk } from '@casecapture/shared';
import { encryptHtml, generateKey, importKey, decryptHtml, type ShareCrypto } from './crypto';
import { unwrapKeyWithPassword, wrapKeyWithPassword } from './pwLock';

const c = webcrypto as unknown as ShareCrypto;

describe('a password for a share link', () => {
  it('seals the page key so that only the password opens it, in the one shape the server accepts', async () => {
    const { keyB64 } = await generateKey(c);
    const box = await wrapKeyWithPassword(keyB64, 'correct horse', c, SHARE_PW_ITERATIONS_MIN);
    expect(SHARE_PW_BOX_RE.test(box)).toBe(true);
    expect(sharePwRoundsOk(box)).toBe(true);
    expect(box).not.toContain(keyB64); // the key itself is nowhere in what the server keeps
    expect(await unwrapKeyWithPassword(box, 'correct horse', c)).toBe(keyB64);
    expect(await unwrapKeyWithPassword(box, 'wrong horse', c)).toBeNull();
    expect(await unwrapKeyWithPassword(box, '', c)).toBeNull();
  });

  it('the opened key opens the page; the same password gives a different box every time (a random salt)', async () => {
    const { key, keyB64 } = await generateKey(c);
    const page = await encryptHtml('<h1>Case</h1>', key, c);
    const a = await wrapKeyWithPassword(keyB64, 'abc123', c, SHARE_PW_ITERATIONS_MIN);
    const b = await wrapKeyWithPassword(keyB64, 'abc123', c, SHARE_PW_ITERATIONS_MIN);
    expect(a).not.toBe(b);
    const opened = await unwrapKeyWithPassword(b, 'abc123', c);
    expect(opened).toBe(keyB64);
    expect(await decryptHtml(page, await importKey(opened!, c), c)).toBe('<h1>Case</h1>');
  });

  it('works with Arabic and long passwords, and never throws on a box that is not ours or on too few or too many rounds', async () => {
    const { keyB64 } = await generateKey(c);
    const box = await wrapKeyWithPassword(keyB64, 'كلمة السر ١٢٣٤٥٦', c, SHARE_PW_ITERATIONS_MIN);
    expect(await unwrapKeyWithPassword(box, 'كلمة السر ١٢٣٤٥٦', c)).toBe(keyB64);
    for (const bad of ['', 'hello', 'v1.1000.' + 'a'.repeat(22) + '.' + 'b'.repeat(86), box.replace(/^v1\.\d+/, 'v1.9999999'), box.slice(0, -3) + 'AAA']) {
      expect(await unwrapKeyWithPassword(bad, 'abc123', c), bad.slice(0, 20)).toBeNull();
    }
    expect(await unwrapKeyWithPassword(box, 'abc123', {} as ShareCrypto)).toBeNull();
  });

  it('refuses to lock without Web Crypto or with a key that is not a link key', async () => {
    await expect(wrapKeyWithPassword('x'.repeat(43), 'abc123', {} as ShareCrypto)).rejects.toThrow('web_crypto_missing');
    await expect(wrapKeyWithPassword('short', 'abc123', c)).rejects.toThrow('share_key_invalid');
  });
});
