import type { Config } from '../config.js';

/**
 * THE UNSUBSCRIBE LINK
 * ====================
 * Every marketing email carries a link that lets the dentist stop receiving them in one click, without signing in. The link holds a
 * token: `<user id>.<signature>`. The signature is an HMAC-SHA256 over `purpose:user id`, made with a key DERIVED (HKDF) from the
 * server's existing secret (`ACCESS_TOKEN_SECRET`), so there is no new setting to configure and the key is never the same bytes as the
 * one that signs sign-in tokens.
 *
 *   - Stateless: nothing is stored, nothing to clean up. The server only recomputes the signature.
 *   - No expiry on purpose: an old email must still unsubscribe (the law and the mail providers expect that).
 *   - The purpose ('unsub') is part of what is signed, so a signature made for any other purpose can never unsubscribe anyone.
 *   - The user id inside is not secret (it is a random UUID), and the token proves only "this link was made by us for this id".
 *
 * Uses Web Crypto (HKDF + HMAC), which exists in Node and in Cloudflare Workers.
 */

export const UNSUBSCRIBE_PURPOSE = 'unsub';

const enc = new TextEncoder();
type SigningKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
const keyCache = new Map<string, Promise<SigningKey>>();

/** The signing key for one purpose, derived from the server secret with HKDF-SHA256 (cached per secret and purpose). */
function deriveKey(config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, purpose: string): Promise<SigningKey> {
  const cacheKey = `${purpose}\u0000${config.ACCESS_TOKEN_SECRET}`;
  let key = keyCache.get(cacheKey);
  if (!key) {
    key = (async () => {
      const material = await crypto.subtle.importKey('raw', enc.encode(config.ACCESS_TOKEN_SECRET), 'HKDF', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('casecapture/link-signing/v1'), info: enc.encode(`hmac:${purpose}`) }, material, 256);
      return crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    })();
    keyCache.set(cacheKey, key);
  }
  return key;
}

const toBase64Url = (bytes: ArrayBuffer): string => {
  let binary = '';
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A token for `userId` and `purpose` (`unsub` for the unsubscribe link). */
export async function signLinkToken(config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, purpose: string, userId: string): Promise<string> {
  const key = await deriveKey(config, purpose);
  const signature = await crypto.subtle.sign('HMAC', key, enc.encode(`${purpose}:${userId}`));
  return `${userId}.${toBase64Url(signature)}`;
}

/** The user id inside a valid token for `purpose`, or null for anything else (wrong shape, wrong purpose, tampered, other secret). */
export async function verifyLinkToken(config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, purpose: string, token: string): Promise<string | null> {
  if (token.length > 200) return null;
  const dot = token.indexOf('.');
  if (dot < 0) return null;
  const userId = token.slice(0, dot);
  if (!UUID.test(userId)) return null;
  const signature = fromBase64Url(token.slice(dot + 1));
  if (!signature) return null;
  const key = await deriveKey(config, purpose);
  // `verify` compares in constant time.
  const ok = await crypto.subtle.verify('HMAC', key, signature, enc.encode(`${purpose}:${userId}`));
  return ok ? userId : null;
}

export const signUnsubscribeToken = (config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, userId: string): Promise<string> => signLinkToken(config, UNSUBSCRIBE_PURPOSE, userId);
export const verifyUnsubscribeToken = (config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, token: string): Promise<string | null> => verifyLinkToken(config, UNSUBSCRIBE_PURPOSE, token);
