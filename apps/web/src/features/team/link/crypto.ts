import { TEAM_LINK_PIN_RE, TEAM_LINK_PIN_ROUNDS, TEAM_LINK_PIN_SALT, TEAM_LINK_TOKEN_RE } from '@casecapture/shared';
import { fromBase64Url, toBase64Url } from '@/features/share/crypto';
import { isTeamKeyText } from '../model';

/**
 * The secrets of the LINK FOR ANOTHER APP, made and checked on the device (see packages/shared/src/teamLink.ts). The edit token and the case key live only in the link's `#fragment`
 * (and, locked for the dentist's account, in the link's box); the server gets the token's SHA-256 and the PIN's proof, never the token, the key or the PIN. Nothing here logs.
 */

const enc = new TextEncoder();

const randomText = (bytes: number): string => toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));

/** A link id: 12 random bytes as 16 URL-safe characters. */
export const newLinkId = (): string => randomText(12);
/** The edit token: 32 random bytes as 43 URL-safe characters. */
export const newEditToken = (): string => randomText(32);

/** SHA-256 of the token, base64url: what the server keeps of it. */
export async function tokenHash(token: string): Promise<string> {
  return toBase64Url(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', enc.encode(token))));
}

/**
 * The PIN's proof: PBKDF2-SHA256 over `token:PIN`, the link id as part of the salt, 100,000 rounds, 32 bytes. Made in the browser so the slow part never runs on our server; the server
 * keeps only an HMAC of it. A wrong PIN is a different proof; the proof is what the browser remembers after the PIN was accepted (never the PIN).
 */
export async function pinProof(token: string, pin: string, linkId: string): Promise<string> {
  if (!TEAM_LINK_PIN_RE.test(pin)) throw new Error('team_link_pin_shape');
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', enc.encode(`${token}:${pin}`), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`${TEAM_LINK_PIN_SALT}${linkId}`), iterations: TEAM_LINK_PIN_ROUNDS }, base, 256);
  return toBase64Url(new Uint8Array(bits));
}

/** A random 4-digit PIN (leading zeros kept). */
export function newPin(): string {
  const n = globalThis.crypto.getRandomValues(new Uint32Array(1))[0]! % 10_000;
  return String(n).padStart(4, '0');
}

/** The address of the link: the id in the path, the case key and the edit token after the `#` (a browser never sends a fragment to a server). */
export const linkAddress = (origin: string, linkId: string, caseKey: string, token: string): string => `${origin.replace(/\/+$/, '')}/e/${linkId}#${caseKey}.${token}`;

/** Read `#<caseKey>.<token>` from a location's hash; null when it is not exactly that. */
export function parseLinkFragment(hash: string): { caseKey: string; token: string } | null {
  const m = /^#([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(hash);
  if (!m || !isTeamKeyText(m[1]) || !TEAM_LINK_TOKEN_RE.test(m[2]!)) return null;
  return { caseKey: m[1]!, token: m[2]! };
}

/**
 * What the account box holds, as 68 bytes: the case key (32), the edit token (32) and the PIN (4 digits as text). The dentist's own devices show the link and the PIN again from it; the server
 * cannot open it.
 */
export function secretsBytes(caseKey: string, token: string, pin: string): Uint8Array {
  const out = new Uint8Array(68);
  out.set(fromBase64Url(caseKey), 0);
  out.set(fromBase64Url(token), 32);
  out.set(enc.encode(pin), 64);
  return out;
}
export function parseSecretsBytes(bytes: Uint8Array): { caseKey: string; token: string; pin: string } | null {
  if (bytes.length !== 68) return null;
  const caseKey = toBase64Url(bytes.slice(0, 32));
  const token = toBase64Url(bytes.slice(32, 64));
  const pin = new TextDecoder().decode(bytes.slice(64));
  return isTeamKeyText(caseKey) && TEAM_LINK_TOKEN_RE.test(token) && TEAM_LINK_PIN_RE.test(pin) ? { caseKey, token, pin } : null;
}

export { fromBase64Url, toBase64Url };
