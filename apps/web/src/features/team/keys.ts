import { TEAM_CASE_ID_RE } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { importKey } from '@/features/share/crypto';
import { db } from '@/storage/db';
import { SHARED_ROUTE } from './links';
import { isTeamKeyText } from './model';
import { keyFromHash } from './stash';

export { isTeamKeyText };
// The invite stash is a small file of its own (the signed-in app loads it at start; this one only when a case is opened).
export * from './stash';

/**
 * Where the key of a team case lives on a device, and how it travels.
 *
 * - The LEAD's key is in the case itself (`c.team.key`).
 * - A MEMBER's key is in the per-user kv under `team.key.<teamCaseId>`: device only (`storage/backup.ts isDeviceOnlyKey` leaves every `team.` key out of a
 *   backup), dropped when the case leaves the member's list and at sign-out.
 * - It travels ONLY inside an invite link or an "unlock link", after the `#` (a browser never sends a fragment to a server), and in the short-lived invite
 *   stash below. It is never sent to the server, never put in a query string, never logged and never in a usage event.
 */

export const TEAM_KEY_PREFIX = 'team.key.';
export const teamKeyRow = (teamCaseId: string): string => `${TEAM_KEY_PREFIX}${teamCaseId}`;
/** Where this device keeps the secrets of a case's link for another app (the link, its edit token and PIN) so the dentist can show it again: device only (like every `team.` row), gone at sign-out. */
export const TEAM_LINK_PREFIX = 'team.link.';
export const teamLinkRow = (teamCaseId: string): string => `${TEAM_LINK_PREFIX}${teamCaseId}`;

export async function saveTeamKey(teamCaseId: string, key: string): Promise<void> {
  if (!TEAM_CASE_ID_RE.test(teamCaseId) || !isTeamKeyText(key)) throw new Error('team_key_invalid');
  await db.kv.put({ key: teamKeyRow(teamCaseId), value: key });
}

export async function dropTeamKey(teamCaseId: string): Promise<void> {
  await db.kv.delete(teamKeyRow(teamCaseId));
}

/** The case of this device that is the lead's own copy of a team case (it holds the key in `team`), or undefined. */
export async function ledCaseOf(teamCaseId: string): Promise<CaseRecord | undefined> {
  return db.cases.filter((c) => c.team?.id === teamCaseId).first();
}

/** The key text this device holds for a team case (a member's kv row, else the lead's own case), or null when it has none. */
export async function teamKeyText(teamCaseId: string): Promise<string | null> {
  const row = await db.kv.get(teamKeyRow(teamCaseId));
  if (isTeamKeyText(row?.value)) return row!.value as string;
  const led = await ledCaseOf(teamCaseId);
  return led?.team && isTeamKeyText(led.team.key) ? led.team.key : null;
}

const imported = new Map<string, Promise<CryptoKey>>();
/** The key as a `CryptoKey` (kept in memory for the next call; never persisted in this form). */
export function importTeamKey(key: string): Promise<CryptoKey> {
  let p = imported.get(key);
  if (!p) {
    p = importKey(key);
    imported.set(key, p);
    p.catch(() => imported.delete(key));
  }
  return p;
}
/** Forget the imported keys (sign-out, tests). */
export const forgetImportedKeys = (): void => imported.clear();

/** The `CryptoKey` of a team case, or null when this device has none (the invite link was never opened here). */
export async function teamKey(teamCaseId: string): Promise<CryptoKey | null> {
  const text = await teamKeyText(teamCaseId);
  return text ? importTeamKey(text) : null;
}

/** The link that unlocks a case on another device of a member (or opens an invite): the key after the `#`. */
export const unlockLink = (origin: string, teamCaseId: string, key: string): string => `${origin.replace(/\/+$/, '')}${SHARED_ROUTE}/${teamCaseId}#k=${key}`;

/* ------------------------------ the unlock link ------------------------------ */

const SHARED_PATH = new RegExp(`^${SHARED_ROUTE}/([A-Za-z0-9_-]{16})/?$`);

/**
 * The address is `/cases/shared/<id>#k=<key>` (an unlock link): keep the key on this device and take it out of the address bar and the history.
 * The fragment is removed FIRST (whatever happens next), then the key is stored. Returns the case that was unlocked, or null when the address is not an
 * unlock link or its key is not a key (the fragment is removed in that case too).
 */
export async function unlockFromFragment(
  loc: Pick<Location, 'pathname' | 'search' | 'hash'> = window.location,
  hist: Pick<History, 'replaceState' | 'state'> = window.history,
): Promise<{ teamCaseId: string } | null> {
  const path = SHARED_PATH.exec(loc.pathname);
  if (!path || !loc.hash.startsWith('#k=')) return null;
  const key = keyFromHash(loc.hash);
  // The key leaves the address bar before anything else happens.
  hist.replaceState(hist.state, '', `${loc.pathname}${loc.search}`);
  if (!key) return null;
  await saveTeamKey(path[1]!, key);
  return { teamCaseId: path[1]! };
}
