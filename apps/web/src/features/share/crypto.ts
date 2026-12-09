/**
 * Share links: the encryption of the case's web page, done entirely on the device.
 *
 * What the server receives is `"CCS1" (4 bytes) + iv (12 random bytes) + AES-GCM-256 ciphertext (which ends with the 16-byte check tag)`.
 * The key is 32 random bytes, written as 43 characters of base64url (no padding), and it lives only in the link's `#fragment`: a browser
 * never sends the fragment to a server, so the server holds bytes nobody can read.
 *
 * Only the browser's own Web Crypto is used (AES-GCM exists in every browser the app supports); there is no fallback library, because a
 * home-made fallback would be worse than asking the viewer to update the browser. Every function takes an optional `ShareCrypto` so tests
 * can hand in Node's `webcrypto` (jsdom has no `crypto.subtle`).
 */

/** The two parts of Web Crypto this file uses. The browser's `crypto` and Node's `webcrypto` both fit. */
export interface ShareCrypto {
  subtle: SubtleCrypto;
  getRandomValues(array: Uint8Array<ArrayBuffer>): unknown;
}

/** The first four bytes of every encrypted page: "CCS1" (CaseCapture Share, format 1). */
export const SHARE_MAGIC: readonly number[] = [0x43, 0x43, 0x53, 0x31];
export const SHARE_IV_BYTES = 12;
export const SHARE_KEY_BYTES = 32;
/** AES-GCM appends a 16-byte check tag to the ciphertext. */
export const SHARE_TAG_BYTES = 16;
/** The key as written in the link: 32 bytes in base64url without padding. */
export const SHARE_KEY_CHARS = 43;

const HEADER_BYTES = SHARE_MAGIC.length + SHARE_IV_BYTES;

/** The key in the link is not a valid key (wrong length or characters). The viewer shows "this link is incomplete". */
export class ShareKeyError extends Error {
  constructor(message = 'share_key_invalid') {
    super(message);
    this.name = 'ShareKeyError';
  }
}
/** The downloaded bytes are not a page we made (wrong first bytes, or too short). */
export class ShareFormatError extends Error {
  constructor(message = 'share_format_invalid') {
    super(message);
    this.name = 'ShareFormatError';
  }
}
/** The bytes are ours, but the key does not open them (wrong key, or someone changed the bytes). */
export class ShareDecryptError extends Error {
  constructor(message = 'share_decrypt_failed') {
    super(message);
    this.name = 'ShareDecryptError';
  }
}

/** Does this browser have what encryption needs? (`crypto.subtle` is missing on an old browser and on a page that is not secure.) */
export function hasWebCrypto(c: Partial<ShareCrypto> | null | undefined = globalThis.crypto): boolean {
  return !!c && !!c.subtle && typeof c.subtle.encrypt === 'function' && typeof c.getRandomValues === 'function';
}

function need(c: Partial<ShareCrypto> | null | undefined): ShareCrypto {
  if (!hasWebCrypto(c)) throw new Error('web_crypto_missing');
  return c as ShareCrypto;
}

/* ------------------------------ base64url ------------------------------ */

const B64URL = /^[A-Za-z0-9_-]*$/;

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Throws a plain Error('base64url_invalid') on a character outside the alphabet or an impossible length. */
export function fromBase64Url(text: string): Uint8Array {
  if (!B64URL.test(text) || text.length % 4 === 1) throw new Error('base64url_invalid');
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ------------------------------ keys ------------------------------ */

/** A fresh random key and its link spelling. The key is extractable only so it can be written into the link. */
export async function generateKey(c: Partial<ShareCrypto> | undefined = globalThis.crypto): Promise<{ key: CryptoKey; keyB64: string }> {
  const { subtle } = need(c);
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const keyB64 = toBase64Url(new Uint8Array(await subtle.exportKey('raw', key)));
  return { key, keyB64 };
}

/** The key from a link's fragment. Anything that is not exactly 43 base64url characters of a 32-byte key is a `ShareKeyError`. */
export async function importKey(keyB64: string, c: Partial<ShareCrypto> | undefined = globalThis.crypto): Promise<CryptoKey> {
  const { subtle } = need(c);
  if (typeof keyB64 !== 'string' || keyB64.length !== SHARE_KEY_CHARS || !B64URL.test(keyB64)) throw new ShareKeyError();
  const raw = fromBase64Url(keyB64);
  // A 43-character text has two spare bits at the end; a link whose spare bits are not zero was not made by us.
  if (raw.length !== SHARE_KEY_BYTES || toBase64Url(raw) !== keyB64) throw new ShareKeyError();
  return subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}


/* ------------------------------ the bytes ------------------------------ */

/**
 * Encrypt bytes (a page, a team case's body, a photo, a journal entry: one wire format for all of them). `iv` is for the pinned test vector only: in real
 * use it is left out and 12 fresh random bytes are made (the iv is new for every encryption: a share link uses its key once, a patient page or a team case
 * keeps one key for all its updates, which is safe because no iv repeats).
 */
export async function encryptBytes(bytes: Uint8Array, key: CryptoKey, c: Partial<ShareCrypto> | undefined = globalThis.crypto, iv?: Uint8Array): Promise<Uint8Array> {
  const crypto = need(c);
  const { subtle } = crypto;
  let nonce = iv;
  if (!nonce) {
    nonce = new Uint8Array(SHARE_IV_BYTES);
    crypto.getRandomValues(nonce as Uint8Array<ArrayBuffer>);
  }
  if (nonce.length !== SHARE_IV_BYTES) throw new Error('share_iv_length');
  const cipher = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, key, bytes as BufferSource));
  const out = new Uint8Array(HEADER_BYTES + cipher.length);
  out.set(SHARE_MAGIC, 0);
  out.set(nonce, SHARE_MAGIC.length);
  out.set(cipher, HEADER_BYTES);
  return out;
}

/** The bytes inside a "CCS1" frame. `ShareFormatError` = not one of ours; `ShareDecryptError` = the key does not open it (or someone changed it). */
export async function decryptBytes(bytes: Uint8Array, key: CryptoKey, c: Partial<ShareCrypto> | undefined = globalThis.crypto): Promise<Uint8Array> {
  const { subtle } = need(c);
  if (bytes.length < HEADER_BYTES + SHARE_TAG_BYTES || SHARE_MAGIC.some((b, i) => bytes[i] !== b)) throw new ShareFormatError();
  const iv = bytes.subarray(SHARE_MAGIC.length, HEADER_BYTES);
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, bytes.subarray(HEADER_BYTES) as BufferSource));
  } catch {
    throw new ShareDecryptError();
  }
}

/* ------------------------------ the page ------------------------------ */

/** Encrypt the page (see `encryptBytes` for `iv`). */
export const encryptHtml = (html: string, key: CryptoKey, c: Partial<ShareCrypto> | undefined = globalThis.crypto, iv?: Uint8Array): Promise<Uint8Array> =>
  encryptBytes(new TextEncoder().encode(html), key, c, iv);

export async function decryptHtml(bytes: Uint8Array, key: CryptoKey, c: Partial<ShareCrypto> | undefined = globalThis.crypto): Promise<string> {
  return new TextDecoder().decode(await decryptBytes(bytes, key, c));
}
