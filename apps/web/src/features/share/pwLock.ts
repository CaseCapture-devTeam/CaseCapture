import { SHARE_PW_BOX_RE, SHARE_PW_ITERATIONS, SHARE_PW_ITERATIONS_MAX, SHARE_PW_ITERATIONS_MIN, sharePwRoundsOk } from '@casecapture/shared';
import { SHARE_KEY_BYTES, SHARE_KEY_CHARS, decryptBytes, encryptBytes, fromBase64Url, hasWebCrypto, toBase64Url, type ShareCrypto } from './crypto';

/**
 * A PASSWORD FOR A SHARE LINK (Pro). The link's page key is wrapped by a key made from the password, here on the dentist's device: PBKDF2-SHA256 (310,000 rounds, a random 16-byte salt) makes an AES-256-GCM key
 * that seals the 32-byte page key. What the server keeps (`share_links.pw_box`) is `v1.<rounds>.<salt>.<sealed key>`: it can open nothing, and neither can anybody who only has the address. A viewer types the
 * password, the browser makes the same key and opens the page key. The password itself is never stored and never sent anywhere. (A password that is easy to guess can be guessed offline by somebody who holds the
 * box: the dialog asks for at least six characters and says so.)
 */

const enc = new TextEncoder();

async function keyOf(password: string, salt: Uint8Array, iterations: number, c: Partial<ShareCrypto>): Promise<CryptoKey> {
  const subtle = (c as ShareCrypto).subtle;
  const base = await subtle.importKey('raw', enc.encode(password) as BufferSource, 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** The password-locked form of a page key (see above). `iterations` is for tests only. */
export async function wrapKeyWithPassword(keyB64: string, password: string, c: Partial<ShareCrypto> = globalThis.crypto, iterations = SHARE_PW_ITERATIONS): Promise<string> {
  if (!hasWebCrypto(c)) throw new Error('web_crypto_missing');
  if (keyB64.length !== SHARE_KEY_CHARS) throw new Error('share_key_invalid');
  const salt = new Uint8Array(16);
  (c as ShareCrypto).getRandomValues(salt as Uint8Array<ArrayBuffer>);
  const sealed = await encryptBytes(fromBase64Url(keyB64), await keyOf(password, salt, iterations, c), c as ShareCrypto);
  return `v1.${iterations}.${toBase64Url(salt)}.${toBase64Url(sealed)}`;
}

/** The page key (43 characters) a password opens, or null for a wrong password or a box that is not ours. Never throws. */
export async function unwrapKeyWithPassword(pwBox: string, password: string, c: Partial<ShareCrypto> = globalThis.crypto): Promise<string | null> {
  try {
    if (!hasWebCrypto(c) || !SHARE_PW_BOX_RE.test(pwBox)) return null;
    const [, rounds, salt, sealed] = pwBox.split('.') as [string, string, string, string];
    const iterations = Number(rounds);
    // A viewer's phone must never be asked for an absurd number of rounds by a damaged box.
    if (!Number.isInteger(iterations) || iterations < SHARE_PW_ITERATIONS_MIN || iterations > SHARE_PW_ITERATIONS_MAX || !sharePwRoundsOk(pwBox)) return null;
    const raw = await decryptBytes(fromBase64Url(sealed), await keyOf(password, fromBase64Url(salt), iterations, c), c as ShareCrypto);
    return raw.length === SHARE_KEY_BYTES ? toBase64Url(raw) : null;
  } catch {
    return null;
  }
}
