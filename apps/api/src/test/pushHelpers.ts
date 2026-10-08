import { webcrypto } from 'node:crypto';
import { b64urlDecode, b64urlEncode } from '../services/webPush.js';

/**
 * Helpers for the phone-notification tests: a "phone" (the subscriber's key pair and auth secret, so a test can decrypt what the server sent) and a fake
 * push service (a `fetch` that records every request and answers with a status chosen per endpoint).
 */

const subtle = webcrypto.subtle;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const enc = new TextEncoder();

async function hkdf(secret: Uint8Array, salt: Uint8Array, info: Uint8Array, bits: number): Promise<Uint8Array> {
  const key = await subtle.importKey('raw', secret as Uint8Array<ArrayBuffer>, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, info: info as Uint8Array<ArrayBuffer> }, key, bits));
}

/** The receiving side of RFC 8291, for tests: returns the plaintext of a body the server produced. */
export async function decryptPush(body: Uint8Array, privateKey: webcrypto.CryptoKey, uaPublic: Uint8Array, authSecret: Uint8Array): Promise<Uint8Array> {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(16, false);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const record = body.slice(21 + idlen);
  if (rs < record.length) throw new Error('more than one record');
  const asKey = await subtle.importKey('raw', asPublic as Uint8Array<ArrayBuffer>, ECDH, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, privateKey, 256));
  const ikm = await hkdf(ecdh, authSecret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 256);
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 96);
  const aes = await subtle.importKey('raw', cek as Uint8Array<ArrayBuffer>, 'AES-GCM', false, ['decrypt']);
  const padded = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce as Uint8Array<ArrayBuffer> }, aes, record as Uint8Array<ArrayBuffer>));
  let end = padded.length;
  while (end > 0 && padded[end - 1] === 0) end--;
  if (padded[end - 1] !== 2) throw new Error('last record delimiter missing');
  return padded.slice(0, end - 1);
}

export interface Phone {
  endpoint: string;
  /** What `PushSubscription.toJSON().keys` holds. */
  keys: { p256dh: string; auth: string };
  /** The `PUT /v1/me/push` body. */
  body: { endpoint: string; keys: { p256dh: string; auth: string }; lang: 'en' | 'ar' };
  decrypt: (body: Uint8Array) => Promise<Record<string, unknown>>;
}

let counter = 0;

/** A device: a fresh key pair and auth secret, and an endpoint on a (fake) push service. */
export async function makePhone(lang: 'en' | 'ar' = 'en', endpoint = `https://push.example.net/send/${Date.now().toString(36)}${(counter++).toString(36)}`): Promise<Phone> {
  const pair = (await subtle.generateKey(ECDH, true, ['deriveBits'])) as webcrypto.CryptoKeyPair;
  const uaPublic = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const authSecret = webcrypto.getRandomValues(new Uint8Array(16));
  const keys = { p256dh: b64urlEncode(uaPublic), auth: b64urlEncode(authSecret) };
  return {
    endpoint,
    keys,
    body: { endpoint, keys, lang },
    decrypt: async (body) => JSON.parse(new TextDecoder().decode(await decryptPush(body, pair.privateKey, uaPublic, authSecret))) as Record<string, unknown>,
  };
}

export interface SentPush {
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

/**
 * A fake push service. Records every POST to a push endpoint (anything else goes to `others`, default: a 404). `answer` picks the status per endpoint
 * (default 201, what real push services answer); a function may also throw to act as a network failure.
 */
export function fakePushService(answer: (url: string) => number | Error = () => 201): { fetch: typeof fetch; sent: SentPush[]; clear: () => void } {
  const sent: SentPush[] = [];
  const fetcher = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const raw = init?.body;
    const body = raw instanceof Uint8Array ? new Uint8Array(raw) : new Uint8Array(0);
    sent.push({ url, headers, body });
    const result = answer(url);
    if (result instanceof Error) throw result;
    return new Response(null, { status: result });
  }) as typeof fetch;
  return { fetch: fetcher, sent, clear: () => (sent.length = 0) };
}

export { b64urlDecode, b64urlEncode };
