import { TEAM_CASE_ID_RE } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { importKey } from '@/features/share/crypto';
import { db } from '@/storage/db';
import { SHARED_ROUTE } from './links';
import { isTeamKeyText } from './model';

export { isTeamKeyText };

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

/* ------------------------------ the invite stash ------------------------------ */

/** Where the stash lives: localStorage, so it survives sign-up, an e-mail verification opened in a new tab, and a reload. */
export const INVITE_STASH_KEY = 'cc.team.invite';
/** The stash is forgotten after a day. */
export const INVITE_STASH_MAX_AGE_MS = 24 * 3_600_000;

export interface InviteStash {
  inviteId: string;
  key: string;
  /** ms epoch the stash was written. */
  at: number;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Remember the invite while the visitor signs up or signs in. The teaser page calls this BEFORE it sends the visitor to `/register?src=team` or
 * `/login`, and strips the key from the address bar. Returns false when the invite or the key is not well-formed, or the browser refused to store it.
 */
export function stashInvite(inviteId: string, key: string, now: number = Date.now()): boolean {
  if (!TEAM_CASE_ID_RE.test(inviteId) || !isTeamKeyText(key)) return false;
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(INVITE_STASH_KEY, JSON.stringify({ inviteId, key, at: now } satisfies InviteStash));
    return true;
  } catch {
    return false;
  }
}

/** The stash, or null when there is none, it is older than a day, or it is damaged (an expired or damaged one is removed). */
export function readInviteStash(now: number = Date.now()): InviteStash | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(INVITE_STASH_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<InviteStash> | null;
    if (v && typeof v.inviteId === 'string' && TEAM_CASE_ID_RE.test(v.inviteId) && isTeamKeyText(v.key) && typeof v.at === 'number' && Number.isFinite(v.at) && now - v.at >= 0 && now - v.at <= INVITE_STASH_MAX_AGE_MS) {
      return { inviteId: v.inviteId, key: v.key, at: v.at };
    }
    s.removeItem(INVITE_STASH_KEY);
    return null;
  } catch {
    try {
      s.removeItem(INVITE_STASH_KEY);
    } catch {
      /* nothing more to do */
    }
    return null;
  }
}

export function clearInviteStash(): void {
  try {
    storage()?.removeItem(INVITE_STASH_KEY);
  } catch {
    /* nothing more to do */
  }
}

/* ------------------------------ the unlock link ------------------------------ */

const SHARED_PATH = new RegExp(`^${SHARED_ROUTE}/([A-Za-z0-9_-]{16})/?$`);

/** The key in a `#k=<key>` fragment, or null. */
export function keyFromHash(hash: string): string | null {
  const m = /^#k=([A-Za-z0-9_-]+)$/.exec(hash);
  return m && isTeamKeyText(m[1]) ? m[1] : null;
}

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
