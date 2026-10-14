import { TEAM_CASE_ID_RE } from '@casecapture/shared';
import { isTeamKeyText } from './model';

/**
 * The invite stash: the invitation and its key, kept for up to a day while the visitor signs up or signs in. A file of its own on purpose: the signed-in app
 * reads it at start, so it carries nothing else (no database, no crypto). `keys.ts` re-exports it.
 */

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
  forgetTabKey();
}

/** Where the tab keeps the key of the link it was opened with, so a reload of the teaser (the address no longer holds it) still has it. This tab only. */
export const INVITE_TAB_KEY = 'cc.team.invite.tab';

function tabStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function rememberTabKey(inviteId: string, key: string): void {
  try {
    tabStorage()?.setItem(INVITE_TAB_KEY, JSON.stringify({ inviteId, key }));
  } catch {
    /* the memory copy still holds for this page */
  }
}

function readTabKey(inviteId: string): string | null {
  try {
    const raw = tabStorage()?.getItem(INVITE_TAB_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { inviteId?: unknown; key?: unknown } | null;
    return v && v.inviteId === inviteId && typeof v.key === 'string' && isTeamKeyText(v.key) ? v.key : null;
  } catch {
    return null;
  }
}

function forgetTabKey(): void {
  try {
    tabStorage()?.removeItem(INVITE_TAB_KEY);
  } catch {
    /* nothing more to do */
  }
}

/** The key in a `#k=<key>` fragment, or null. */
export function keyFromHash(hash: string): string | null {
  const m = /^#k=([A-Za-z0-9_-]+)$/.exec(hash);
  return m && isTeamKeyText(m[1]) ? m[1] : null;
}

/** The key of the invitation this tab was opened with: in memory, and in this tab's own session storage (see `INVITE_TAB_KEY`); never sent anywhere, gone with the tab. */
let taken: { inviteId: string; key: string } | null = null;

/**
 * Read the key of an invite link ONCE and take it out of the address bar. React may draw a page more than once (and throw a drawing away), and the
 * address no longer holds the key after the first reading, so the answer is remembered here for the life of the tab. It is also kept in the tab's
 * session storage, so a reload of the page (an update, a pull to refresh) still has it. It never leaves this device: no request, no address, no log.
 */
export function takeInviteKey(
  inviteId: string,
  loc: Pick<Location, 'hash' | 'pathname' | 'search'> = window.location,
  hist: Pick<History, 'replaceState' | 'state'> = window.history,
): string | null {
  if (loc.hash) {
    const key = keyFromHash(loc.hash);
    if (key) {
      taken = { inviteId, key };
      rememberTabKey(inviteId, key);
    }
    try {
      hist.replaceState(hist.state, '', `${loc.pathname}${loc.search}`);
    } catch {
      /* an address that cannot be rewritten stays as it is */
    }
  }
  if (taken && taken.inviteId === inviteId) return taken.key;
  const kept = readTabKey(inviteId);
  if (kept) taken = { inviteId, key: kept };
  return kept;
}

/** Tests only. */
export function forgetTakenInviteKey(): void {
  taken = null;
  forgetTabKey();
}


/** Tests only: what a reload does (memory is gone, the tab's session storage stays). */
export function forgetTakenInviteKeyInMemory(): void {
  taken = null;
}
