import { SHARE_ID_RE } from '@casecapture/shared';

/**
 * The follow stash: "Follow this case" tapped by someone who is not signed in. The link (its id and its key) and the case's plain title are kept for up to a day on
 * THIS browser while the visitor signs up or logs in, the way the team invite keeps its key (features/team/stash.ts). A file of its own on purpose: the signed-in app reads it at
 * start, so it carries nothing else. Nothing here is ever sent to a server; once the dentist is signed in the follow is made and the key moves to the device's own storage.
 */

/** Where the stash lives: localStorage, so it survives sign-up, an e-mail verification opened in a new tab, and a reload. */
export const FOLLOW_STASH_KEY = 'cc.share.follow';
/** The stash is forgotten after a day. */
export const FOLLOW_STASH_MAX_AGE_MS = 24 * 3_600_000;

export interface FollowStash {
  shareId: string;
  /** The link key (43 characters of base64url). */
  key: string;
  /** The case's plain title and the doctor's name, as the decrypted page told this browser (kept to name the case in the list). */
  title: string;
  doctor: string;
  /** ms epoch the stash was written. */
  at: number;
}

const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Remember the link while the visitor signs up or logs in. False when the link is not well-formed or the browser refused to store it. */
export function stashFollow(shareId: string, key: string, title: string, doctor: string, now: number = Date.now()): boolean {
  if (!SHARE_ID_RE.test(shareId) || !KEY_RE.test(key)) return false;
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(FOLLOW_STASH_KEY, JSON.stringify({ shareId, key, title: title.slice(0, 80), doctor: doctor.slice(0, 80), at: now } satisfies FollowStash));
    return true;
  } catch {
    return false;
  }
}

/** The stash, or null when there is none, it is older than a day, or it is damaged (an expired or damaged one is removed). */
export function readFollowStash(now: number = Date.now()): FollowStash | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(FOLLOW_STASH_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<FollowStash> | null;
    if (v && typeof v.shareId === 'string' && SHARE_ID_RE.test(v.shareId) && typeof v.key === 'string' && KEY_RE.test(v.key) && typeof v.at === 'number' && Number.isFinite(v.at) && now - v.at >= 0 && now - v.at <= FOLLOW_STASH_MAX_AGE_MS) {
      return { shareId: v.shareId, key: v.key, title: typeof v.title === 'string' ? v.title.slice(0, 80) : '', doctor: typeof v.doctor === 'string' ? v.doctor.slice(0, 80) : '', at: v.at };
    }
    s.removeItem(FOLLOW_STASH_KEY);
    return null;
  } catch {
    try {
      s.removeItem(FOLLOW_STASH_KEY);
    } catch {
      /* nothing more to do */
    }
    return null;
  }
}

export function clearFollowStash(): void {
  try {
    storage()?.removeItem(FOLLOW_STASH_KEY);
  } catch {
    /* nothing more to do */
  }
}
