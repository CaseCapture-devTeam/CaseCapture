import type { webcrypto } from 'node:crypto';
import { PUSH_TTL_SECONDS } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { appSettings } from '../db/schema.js';
import { getSetting } from './settings.js';

/**
 * WEB PUSH, with no third-party service and no new dependency: the standards (RFC 8030 push, RFC 8291 message encryption, RFC 8292 VAPID) on top of
 * WebCrypto, which both Node 20+ and the Workers runtime have. This file knows nothing about routes, teams or notices: keys, encryption, one `fetch`.
 *
 *  - `ensureVapid`: the server's ONE signing key pair (made the first time it is needed, kept in `app_settings` under `push_vapid`).
 *  - `vapidHeader`: the `Authorization: vapid t=<JWT>, k=<public key>` header that tells the push service which server is sending.
 *  - `encryptPayload`: `aes128gcm` content coding of RFC 8291, so only the device (which holds the other half of the subscription keys) can read a push.
 *  - `sendPush`: the one POST; `'sent' | 'gone' | 'failed'`.
 *
 * The private half of the VAPID key never leaves this file's callers: no route returns it, nothing logs it.
 */

/** The Node typings of the standard WebCrypto types (the project has no DOM library; at run time these are the platform's own on Node and on Workers). */
type JsonWebKey = webcrypto.JsonWebKey;
type CryptoKeyPair = webcrypto.CryptoKeyPair;

const enc = new TextEncoder();

// ---------------------------------------------------------------- small helpers

/** URL-safe base64 without padding. */
export function b64urlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** WebCrypto wants an ArrayBuffer-backed view; every array made here is one, this only narrows the type. */
const buf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => bytes as Uint8Array<ArrayBuffer>;

// ---------------------------------------------------------------- the server's VAPID key pair

export interface Vapid {
  /** The uncompressed P-256 point (65 bytes), base64url: what `GET /v1/push/key` hands out. */
  publicKey: string;
  /** The private half as a JWK. Never returned by a route, never logged. */
  privateJwk: JsonWebKey;
}

/** The `app_settings` key that holds the pair. */
export const PUSH_VAPID_KEY = 'push_vapid';

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;

function parseVapid(raw: unknown): Vapid | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as { publicKey?: unknown; privateJwk?: unknown };
  if (typeof v.publicKey !== 'string' || typeof v.privateJwk !== 'object' || v.privateJwk === null) return null;
  if (b64urlDecode(v.publicKey).length !== 65) return null;
  return { publicKey: v.publicKey, privateJwk: v.privateJwk as JsonWebKey };
}

async function makeVapid(): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publicKey = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey, privateJwk };
}

/** One answer per database object (one per Worker isolate / test), so the key is read once and never rebuilt by a second request. */
const vapidCache = new WeakMap<object, Promise<Vapid>>();

/**
 * The server's signing key pair. Made ONCE: the pair is inserted with "do nothing if it exists" and then READ BACK, so when two requests (or two Worker
 * isolates) race, the one row that won is what both use. Cached in memory per database object afterwards.
 */
export function ensureVapid(db: Db, now: number): Promise<Vapid> {
  const cached = vapidCache.get(db);
  if (cached) return cached;
  const task = (async () => {
    const existing = parseVapid(await getSetting(db, PUSH_VAPID_KEY));
    if (existing) return existing;
    const fresh = await makeVapid();
    await db.insert(appSettings).values({ key: PUSH_VAPID_KEY, value: fresh, updatedAt: new Date(now) }).onConflictDoNothing({ target: appSettings.key });
    const winner = parseVapid(await getSetting(db, PUSH_VAPID_KEY));
    if (!winner) throw new Error('push_vapid could not be stored');
    return winner;
  })();
  vapidCache.set(db, task);
  // A failure must not stay cached for ever.
  task.catch(() => {
    if (vapidCache.get(db) === task) vapidCache.delete(db);
  });
  return task;
}

// ---------------------------------------------------------------- RFC 8292: VAPID

/** The `mailto:` contact the push services get: the owner's address when configured, else the address inside MAIL_FROM ("Name <a@b.c>"). */
export function vapidSubject(config: { ADMIN_EMAIL?: string | undefined; MAIL_FROM: string }): string {
  const admin = config.ADMIN_EMAIL?.trim();
  if (admin && /^[^\s@<>]+@[^\s@<>]+$/.test(admin)) return `mailto:${admin}`;
  const inside = /<([^<>\s]+@[^<>\s]+)>/.exec(config.MAIL_FROM)?.[1] ?? (/^[^\s@<>]+@[^\s@<>]+$/.test(config.MAIL_FROM.trim()) ? config.MAIL_FROM.trim() : null);
  return `mailto:${inside ?? 'no-reply@casecapture.app'}`;
}

/** `Authorization` header value: a 12-hour ES256 JWT for the origin of `endpoint`, and the public key. `now` is ms. */
export async function vapidHeader(endpoint: string, vapid: Vapid, subject: string, now: number): Promise<string> {
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', vapid.privateJwk, ECDSA, false, ['sign']);
  // WebCrypto's ECDSA signature is already the raw r|s (64 bytes) a JWT wants.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64urlEncode(signature)}, k=${vapid.publicKey}`;
}

// ---------------------------------------------------------------- RFC 8291: message encryption (aes128gcm)

export interface PushSubscriptionKeys {
  /** The device's public key (65-byte uncompressed point, base64url). */
  p256dh: string;
  /** The device's 16-byte authentication secret (base64url). */
  auth: string;
}

/** For tests only: the ephemeral key pair and salt, so the RFC's example can be reproduced exactly. */
export interface EncryptOverrides {
  ephemeral?: CryptoKeyPair;
  salt?: Uint8Array;
}

/** One record of 4096 bytes holds up to 4096 - 16 (tag) - 1 (delimiter) bytes of message; a push this library sends is a few hundred. */
const RECORD_SIZE = 4096;
export const PUSH_MAX_PLAINTEXT = RECORD_SIZE - 16 - 1;

async function hkdf(secret: Uint8Array, salt: Uint8Array, info: Uint8Array, bits: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(secret), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, bits));
}

/** The whole request body: `salt(16) | rs(4, big-endian) | idlen(1) | keyid(65) | ciphertext+tag`. */
export async function encryptPayload(subscription: PushSubscriptionKeys, plaintext: Uint8Array, overrides: EncryptOverrides = {}): Promise<Uint8Array> {
  if (plaintext.length > PUSH_MAX_PLAINTEXT) throw new Error('push payload too large');
  const uaPublic = b64urlDecode(subscription.p256dh);
  const authSecret = b64urlDecode(subscription.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('push subscription key invalid');
  const ephemeral = overrides.ephemeral ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const salt = overrides.salt ?? crypto.getRandomValues(new Uint8Array(16));

  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256));

  // IKM = HKDF(salt = auth_secret, ikm = ecdh_secret, info = "WebPush: info" 0x00 | ua_public | as_public, 32)
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 256);
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 96);

  // A single record: the message, then the 0x02 "last record" delimiter (no extra padding).
  const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, aes, buf(concat(plaintext, new Uint8Array([2])))));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, sealed);
}

// ---------------------------------------------------------------- the endpoint guard (the address comes from a user: no way into our own network)

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^192\.0\.0\./, /^198\.1[89]\./, /^(22[4-9]|2[3-5]\d)\./];

/**
 * True for an address a push service really has: `https:` on the default port, a real host name (with a dot, no credentials) and nothing that points at this
 * machine or a private network (names such as `localhost`, `*.local`, `*.internal`, and IP addresses in private, loopback or link-local ranges).
 * `allowPrivate` is for tests that talk to a fake push service.
 */
export function isPushEndpointAllowed(endpoint: string, allowPrivate = false): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (allowPrivate) return true;
  if (url.username || url.password) return false;
  if (url.port !== '' && url.port !== '443') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return false;
  if (host.startsWith('[')) return false; // an IPv6 address is never a push service's name
  if (/^\d+(\.\d+){3}$/.test(host)) return !PRIVATE_V4.some((re) => re.test(host));
  if (!host.includes('.')) return false;
  if (/\.(local|localhost|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host)) return false;
  return true;
}

// ---------------------------------------------------------------- the send

export interface PushTarget extends PushSubscriptionKeys {
  endpoint: string;
}

export interface SendDeps {
  fetch: typeof fetch;
  vapid: Vapid;
  subject: string;
  now: () => number;
  /** Tests only: allow a fake push service on a private name. */
  allowPrivateEndpoints?: boolean;
  /** Give up on a push service that does not answer (ms). Default 8000. */
  timeoutMs?: number;
}

/**
 * A short, stable `Topic`: pushes with the same topic replace each other while the phone is switched off (RFC 8030: at most 32 URL-safe characters). For a team
 * case it is made from the case id; for an account notice (no case) from the notice TYPE, so a phone that was off for a day gets the latest payment notice, not five.
 */
export async function pushTopic(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(key)));
  return b64urlEncode(digest.slice(0, 18));
}

/**
 * POST one encrypted push. `'sent'`: the push service took it (2xx). `'gone'`: it answered 404 or 410, the device forgot this subscription, drop the row.
 * `'failed'`: anything else (a refusal, a 5xx, a timeout, a redirect, a bad key, an endpoint we do not allow). NEVER throws and never logs an address or a key.
 */
export async function sendPush(target: PushTarget, payload: { type: string; teamCaseId?: string | undefined } & Record<string, unknown>, deps: SendDeps, topicKey?: string): Promise<'sent' | 'gone' | 'failed'> {
  if (!isPushEndpointAllowed(target.endpoint, deps.allowPrivateEndpoints)) return 'failed';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 8000);
  try {
    const body = await encryptPayload(target, enc.encode(JSON.stringify(payload)));
    const response = await deps.fetch(target.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        Authorization: await vapidHeader(target.endpoint, deps.vapid, deps.subject, deps.now()),
        TTL: String(PUSH_TTL_SECONDS),
        Urgency: 'high',
        Topic: await pushTopic(topicKey ?? payload.teamCaseId ?? payload.type),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
      },
      body: buf(body),
    });
    // The answer body is never read (it could be anything); drop it so the connection is freed.
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 404 || response.status === 410) return 'gone';
    return response.status >= 200 && response.status < 300 ? 'sent' : 'failed';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}
