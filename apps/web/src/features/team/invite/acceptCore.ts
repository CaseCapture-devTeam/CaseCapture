import { TEAM_ERROR } from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import { trackFeature } from '@/features/sync/caseEvents';
import { teamApi, type TeamApi } from '../api';
import { nudgeTeam } from '../cache';
import { clearInviteStash, readInviteStash, saveTeamKey } from '../keys';

/**
 * Joining a team case after the invitation page: the invite and the key were stashed by the teaser page before the visitor signed up or signed in
 * (`stashInvite`), and a signed-in app accepts it here. The key goes from the stash into this device's kv; it is never sent anywhere.
 */

export type AcceptOutcome =
  /** Nothing was waiting. */
  | { kind: 'none' }
  /** Joined (`already`: the dentist was a member before; the link only unlocked the case on this device). */
  | { kind: 'joined'; teamCaseId: string; role: 'contributor' | 'viewer'; already: boolean }
  /** The invitation cannot be used: `gone` (used, revoked, expired, for somebody else, or the case ended), `full` (no room), `offline` (try again later: the stash stays), `error`. */
  | { kind: 'failed'; why: 'gone' | 'full' | 'offline' | 'error' };

export interface AcceptDeps {
  api?: TeamApi;
  now?: () => number;
}

/** Accept the stashed invitation, if there is one and it is under a day old. The stash is cleared on every outcome except "offline" and "error" (those keep it for a retry). */
export async function acceptStashedInvite(deps: AcceptDeps = {}): Promise<AcceptOutcome> {
  const stash = readInviteStash(deps.now?.());
  if (!stash) return { kind: 'none' };
  const api = deps.api ?? teamApi;
  try {
    const res = await api.acceptInvite(stash.inviteId);
    await saveTeamKey(res.teamCaseId, stash.key);
    clearInviteStash();
    if (!res.already) void trackFeature('team_join');
    nudgeTeam();
    return { kind: 'joined', teamCaseId: res.teamCaseId, role: res.role, already: res.already };
  } catch (e) {
    if (isApiError(e)) {
      if (e.status === 404 && (e.code === TEAM_ERROR.inviteGone || e.code === TEAM_ERROR.caseGone)) {
        clearInviteStash();
        return { kind: 'failed', why: 'gone' };
      }
      if (e.status === 409 && e.code === TEAM_ERROR.full) {
        clearInviteStash();
        return { kind: 'failed', why: 'full' };
      }
      if (e.status === 0 || e.code === 'offline') return { kind: 'failed', why: 'offline' };
    }
    return { kind: 'failed', why: 'error' };
  }
}
