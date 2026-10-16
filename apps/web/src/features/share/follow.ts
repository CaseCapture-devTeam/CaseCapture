import { SHARE_ID_RE, type ShareFollowDto } from '@casecapture/shared';
import { db } from '@/storage/db';
import { isApiError } from '@/features/auth/api';
import { SHARE_KEY_CHARS } from './crypto';
import { ShareFollowError, followShareLink, unfollowShareLink, type ShareFollowFailure } from './api';
import { FOLLOW_PREFIX } from './store';

/**
 * The cases this dentist FOLLOWS, kept per case in the per-user `kv` table under `share.follow.<shareId>`.
 *
 * The KEY of the link is kept here and nowhere else (the server only knows who follows which link). The "share." start is on purpose: `isDeviceOnlyKey` (storage/backup.ts) keeps
 * these rows out of every backup file and out of the Google Drive library, and they are thrown away at sign-out (`dropAllShares`). The title and the doctor's name were read
 * from the decrypted page on this device; they never went to a server.
 */

export interface FollowLocal {
  shareId: string;
  /** The link key, 43 characters of base64url. Device only. */
  key: string;
  /** The case's plain title ("Orthodontics · Crowding") and the doctor's name, as the decrypted page told this device. */
  title: string;
  doctor: string;
  followedAt: number;
  /** The copy number the dentist last opened (the server's `rev`); a higher one on the server means "Updated". -1 = not known yet (the first look at the list sets it, so a case followed after earlier updates does not show as updated). */
  seenRev: number;
}

const KEY_RE = /^[A-Za-z0-9_-]+$/;
export const isFollowKey = (k: unknown): k is string => typeof k === 'string' && k.length === SHARE_KEY_CHARS && KEY_RE.test(k);
const rowKey = (shareId: string): string => FOLLOW_PREFIX + shareId;

function valid(x: unknown): x is FollowLocal {
  if (!x || typeof x !== 'object') return false;
  const f = x as Partial<FollowLocal>;
  return typeof f.shareId === 'string' && SHARE_ID_RE.test(f.shareId) && isFollowKey(f.key) && typeof f.title === 'string' && typeof f.doctor === 'string' && typeof f.followedAt === 'number' && typeof f.seenRev === 'number';
}

/** Remember a follow (keeps the copy number already seen when the case is followed again). Throws when the device cannot store it. */
export async function rememberFollow(input: { shareId: string; key: string; title: string; doctor: string; followedAt?: number }): Promise<void> {
  const before = (await db.kv.get(rowKey(input.shareId)))?.value;
  const seenRev = valid(before) ? before.seenRev : -1;
  const followedAt = valid(before) ? before.followedAt : (input.followedAt ?? Date.now());
  const title = input.title || (valid(before) ? before.title : '');
  const doctor = input.doctor || (valid(before) ? before.doctor : '');
  await db.kv.put({ key: rowKey(input.shareId), value: { shareId: input.shareId, key: input.key, title, doctor, followedAt, seenRev } satisfies FollowLocal });
}

/** The follow this device holds for a link, or null. Never throws. */
export async function loadFollow(shareId: string): Promise<FollowLocal | null> {
  try {
    const v = (await db.kv.get(rowKey(shareId)))?.value;
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}

/** Every follow this device holds, newest first. Never throws. */
export async function loadFollows(): Promise<FollowLocal[]> {
  try {
    const rows = await db.kv.where('key').startsWith(FOLLOW_PREFIX).toArray();
    return rows.map((r) => r.value).filter(valid).sort((a, b) => b.followedAt - a.followedAt);
  } catch {
    return [];
  }
}

export async function forgetFollow(shareId: string): Promise<void> {
  try {
    await db.kv.delete(rowKey(shareId));
  } catch {
    /* nothing to forget */
  }
}

/** The dentist opened the case: this copy number is now "seen". */
export async function markSeen(shareId: string, rev: number): Promise<void> {
  try {
    const v = await loadFollow(shareId);
    if (v && rev > v.seenRev) await db.kv.put({ key: rowKey(shareId), value: { ...v, seenRev: rev } satisfies FollowLocal });
  } catch {
    /* only a badge */
  }
}

export type FollowResult = { kind: 'followed'; saved: boolean } | { kind: 'failed'; reason: ShareFollowFailure | 'error' };

/** Follow a case: tell the server (who follows which link, nothing else), then keep the key on this device. `saved` false = the server has the follow but this device could not keep the key. */
export async function followCase(input: { shareId: string; key: string; title: string; doctor: string }): Promise<FollowResult> {
  try {
    await followShareLink(input.shareId);
  } catch (e) {
    if (e instanceof ShareFollowError) return { kind: 'failed', reason: e.reason };
    return { kind: 'failed', reason: 'error' };
  }
  try {
    await rememberFollow(input);
    return { kind: 'followed', saved: true };
  } catch {
    return { kind: 'followed', saved: false };
  }
}

/** Stop following: the server first (so the dentist is not told again), then this device forgets the key. Throws when the server could not be reached; a link the server no longer knows is fine. */
export async function unfollowCase(shareId: string): Promise<void> {
  try {
    await unfollowShareLink(shareId);
  } catch (e) {
    if (!(isApiError(e) && e.status === 404)) throw e;
  }
  await forgetFollow(shareId);
}

/* ------------------------------ the list ------------------------------ */

export type FollowState = 'live' | 'gone' | 'unknown';
export interface FollowRow {
  shareId: string;
  /** What this device holds (null = followed on another device: the key is not here). */
  local: FollowLocal | null;
  server: ShareFollowDto | null;
  /** `unknown` = the server could not be asked. */
  state: FollowState;
  /** A newer copy than the one the dentist last opened. */
  updated: boolean;
}

/**
 * The follows of this dentist as one list. `server` null = the server could not be asked (the rows of this device are shown as they are). Otherwise a follow the server does not list any more
 * (its link was purged) or lists as not alive is "no longer shared". Updated cases first, then the newest follow.
 */
export function mergeFollows(local: FollowLocal[], server: ShareFollowDto[] | null): FollowRow[] {
  const byServer = new Map((server ?? []).map((s) => [s.shareId, s]));
  const byLocal = new Map(local.map((l) => [l.shareId, l]));
  const ids = [...new Set([...local.map((l) => l.shareId), ...(server ?? []).map((s) => s.shareId)])];
  const rows = ids.map((shareId): FollowRow => {
    const l = byLocal.get(shareId) ?? null;
    const s = byServer.get(shareId) ?? null;
    const state: FollowState = server === null ? 'unknown' : s?.alive ? 'live' : 'gone';
    const updated = state === 'live' && !!l && !!s && l.seenRev >= 0 && s.rev > l.seenRev;
    return { shareId, local: l, server: s, state, updated };
  });
  const at = (r: FollowRow) => r.local?.followedAt ?? r.server?.followedAt ?? 0;
  return rows.sort((a, b) => Number(b.updated) - Number(a.updated) || at(b) - at(a));
}
