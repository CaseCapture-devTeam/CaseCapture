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

/** The shared case's id from the address's `?c=`, or null. */
export function teamCaseFromSearch(search: string): string | null {
  const v = new URLSearchParams(search).get('c');
  return v && TEAM_CASE_ID_RE.test(v) ? v : null;
}

/**
 * Read `#<caseKey>` from a location's hash; null when it is not that. A link made by version 1 (`#<caseKey>.<token>`) still opens: the token is ignored (nothing needs it any more).
 */
export function parseLinkFragment(hash: string): { caseKey: string } | null {
  const m = /^#([A-Za-z0-9_-]{43})(?:\.[A-Za-z0-9_-]{43})?$/.exec(hash);
  if (!m || !isTeamKeyText(m[1])) return null;
  return { caseKey: m[1]! };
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
