import { TEAM_CASE_ID_RE } from '@casecapture/shared';
import { fromBase64Url, toBase64Url } from '@/features/share/crypto';
import { isTeamKeyText } from '../model';

/**
 * The secrets of the LINK FOR ANOTHER APP, made and checked on the device (see packages/shared/src/teamLink.ts). VERSION 2: the link opens only on devices signed in to the dentist's own
 * account, so there is no PIN and no edit token. The case key lives only in the link's `#fragment` (and, locked for the dentist's account, in the link's box); the server never gets it.
 * Nothing here logs.
 */

const randomText = (bytes: number): string => toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));

/** A link id: 12 random bytes as 16 URL-safe characters. */
export const newLinkId = (): string => randomText(12);

/**
 * The address of the link: the id in the path, the case key after the `#` (a browser never sends a fragment to a server). `?c=` names the shared case (a server id, not a secret): it only lets
 * the page send a device that cannot show the case inside a frame to the case in the app itself.
 */
export const linkAddress = (origin: string, linkId: string, caseKey: string, teamCaseId?: string): string =>
  `${origin.replace(/\/+$/, '')}/e/${linkId}${teamCaseId && TEAM_CASE_ID_RE.test(teamCaseId) ? `?c=${teamCaseId}` : ''}#${caseKey}`;

/** The first 43 URL-safe characters after any `#` and spaces: a case key. */
const KEY_AFTER_HASH = /^[#\s]*([A-Za-z0-9_-]{43})/;
/** Exactly 16 URL-safe characters that are not followed by more: a link id or a case id (whatever a system glued on after them is ignored). */
const ID_16 = /^([A-Za-z0-9_-]{16})(?![A-Za-z0-9_-])/;

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * The key out of whatever an address kept after its `#`. Another company's system may store or show the link a little differently from how it was made: it may add a `&…` or `?…`, a trailing slash or
 * space, write the `#` as `%23`, or glue something on. So this does not demand the exact shape: it takes the first 43 key characters that follow the `#` (or `%23`) and ignores everything after them.
 * A link made by version 1 (`#<caseKey>.<token>`) still opens: the token is ignored too. Returns null when no key-shaped text is there.
 */
function keyAfterHash(text: string): string | null {
  const m = KEY_AFTER_HASH.exec(decoded(text));
  return m && isTeamKeyText(m[1]) ? m[1]! : null;
}

/** The key that follows a `#` (or `%23`) somewhere inside a piece of address that is not the fragment itself (the path or the query, when a system folded the whole link into one piece). */
function keyInside(text: string): string | null {
  const at = text.search(/#|%23/i);
  if (at < 0) return null;
  return keyAfterHash(text.slice(at).replace(/^%23/i, '#'));
}

/**
 * Read `#<caseKey>` from a location's hash; null when no key is there. Forgiving about what follows the key (see {@link keyAfterHash}).
 */
export function parseLinkFragment(hash: string): { caseKey: string } | null {
  const caseKey = keyAfterHash(hash);
  return caseKey ? { caseKey } : null;
}

/** What an address of the link for another app says. `caseKey` is null when the key did not arrive (the fragment was dropped or damaged beyond reading). */
export interface LinkAddress {
  /** The link's id (16 characters), or null when the address has none. */
  linkId: string | null;
  caseKey: string | null;
  /** The shared case's id from `?c=`, or null. */
  teamCaseId: string | null;
}

/**
 * Read the address `/e/<linkId>?c=<caseId>#<caseKey>` as it may arrive: the router's `id` (which may carry a `%23<key>` folded into the path), the query string, and the fragment. The key is looked for
 * in the fragment first, then after a `#` / `%23` in the path piece, then in the query. Nothing here logs or sends anything.
 */
export function readLinkAddress(idParam: string, search: string, hash: string): LinkAddress {
  const idm = ID_16.exec(decoded(idParam).trim());
  const caseKey = keyAfterHash(hash) ?? keyInside(idParam) ?? keyInside(search);
  return { linkId: idm ? idm[1]! : null, caseKey, teamCaseId: teamCaseFromSearch(search) };
}

/** The shared case's id from the address's `?c=` (the first 16 characters of it; whatever a system glued on after them is ignored), or null. */
export function teamCaseFromSearch(search: string): string | null {
  let v: string | null = null;
  try {
    v = new URLSearchParams(search).get('c');
  } catch {
    v = null;
  }
  const m = v ? ID_16.exec(v.trim()) : null;
  return m && TEAM_CASE_ID_RE.test(m[1]!) ? m[1]! : null;
}

/** What the account box holds: the case key (32 bytes). */
export function secretsBytes(caseKey: string): Uint8Array {
  return fromBase64Url(caseKey);
}
/** The case key from a box of version 2 (32 bytes) or of version 1 (68 bytes: the key, then a token and a PIN that are no longer used). */
export function parseSecretsBytes(bytes: Uint8Array): { caseKey: string } | null {
  if (bytes.length !== 32 && bytes.length !== 68) return null;
  const caseKey = toBase64Url(bytes.slice(0, 32));
  return isTeamKeyText(caseKey) ? { caseKey } : null;
}

export { fromBase64Url, toBase64Url };
