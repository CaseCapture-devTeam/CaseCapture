import {
  TEAM_BYTES_CONTENT_TYPE,
  TEAM_CASE_ID_RE,
  TEAM_ERROR,
  TEAM_LINK_ID_RE,
  TEAM_LINK_PIN_HEADER,
  TEAM_LINK_TOKEN_HEADER,
  teamLinkResponseSchema,
  type CreateTeamLinkBody,
  type OpenTeamCaseResponse,
  type TeamLinkDto,
} from '@casecapture/shared';
import { ApiError, authedCall, toApiError } from '@/features/auth/api';
import { SMALL_CALL_MS, SyncTimeoutError, fetchLimited, fileLimitMs } from '@/lib/timeLimit';
import type { TeamApi, TeamBodyAnswer } from '../api';

/**
 * The calls of the LINK FOR ANOTHER APP (see packages/shared/src/teamLink.ts).
 *
 * The dentist's side (`linkLeadApi`) is signed in. The link's own side (`createLinkApi`) is NOT: it sends no cookie and no pass, only the edit token and the PIN's proof in headers (never in
 * an address or a body), asks for nothing to be cached, and stands in for `TeamApi` for the few calls the case page needs (open, the sealed body, a sealed picture, add a picture, add an entry).
 */

/** The dentist's side. */
export const linkLeadApi = {
  async make(teamCaseId: string, body: CreateTeamLinkBody): Promise<TeamLinkDto> {
    const res = teamLinkResponseSchema.safeParse(await authedCall<unknown>('POST', `/team-cases/${caseId(teamCaseId)}/app-link`, body));
    if (!res.success || !res.data.link) throw new ApiError(502, 'invalid_response');
    return res.data.link;
  },
  async read(teamCaseId: string): Promise<TeamLinkDto | null> {
    const res = teamLinkResponseSchema.safeParse(await authedCall<unknown>('GET', `/team-cases/${caseId(teamCaseId)}/app-link`));
    if (!res.success) throw new ApiError(502, 'invalid_response');
    return res.data.link;
  },
  async stop(teamCaseId: string): Promise<void> {
    await authedCall<unknown>('DELETE', `/team-cases/${caseId(teamCaseId)}/app-link`);
  },
};
export type LinkLeadApi = typeof linkLeadApi;

function caseId(id: string): string {
  if (!TEAM_CASE_ID_RE.test(id)) throw new ApiError(404, TEAM_ERROR.caseGone);
  return id;
}

/** What a link's request carries. `proof` is the PIN's proof (null before a PIN was typed: the request then counts as a wrong PIN, so it is never sent without one). */
export interface LinkCredentials {
  linkId: string;
  token: string;
  proof: string | null;
}

/** The calls the case page needs, on the link's credentials. */
export type LinkApi = Pick<TeamApi, 'open' | 'getBody' | 'getBlob' | 'addBlob' | 'appendEntry'>;

export function createLinkApi(credentials: () => LinkCredentials): LinkApi {
  async function go(path: string, init: { method: string; headers?: Record<string, string>; body?: BodyInit; json?: boolean; limitMs?: number }): Promise<Response> {
    const cred = credentials();
    if (!TEAM_LINK_ID_RE.test(cred.linkId)) throw new ApiError(404, 'team_link_gone');
    const headers: Record<string, string> = {
      Accept: init.json === false ? '*/*' : 'application/json',
      [TEAM_LINK_TOKEN_HEADER]: cred.token,
      ...(cred.proof ? { [TEAM_LINK_PIN_HEADER]: cred.proof } : {}),
      ...init.headers,
    };
    try {
      const res = await fetchLimited((...a) => fetch(...a), `/v1/public/team-link/${cred.linkId}${path}`, { method: init.method, headers, cache: 'no-store', credentials: 'omit', ...(init.body !== undefined ? { body: init.body } : {}) }, init.limitMs ?? SMALL_CALL_MS);
      if (!res.ok && res.status !== 304) throw await toApiError(res);
      return res;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const err = new ApiError(0, 'offline', e instanceof SyncTimeoutError ? 'Timed out' : 'Network unavailable');
      if (e instanceof SyncTimeoutError) err.reason = 'timeout';
      throw err;
    }
  }
  const idOf = (id: string): string => {
    if (!TEAM_CASE_ID_RE.test(id)) throw new ApiError(404, TEAM_ERROR.caseGone);
    return id;
  };
  const bytes = async (res: Response) => new Uint8Array(await res.arrayBuffer());
  return {
    // The case id is part of the link, not of the address: `id` is only checked to be a case id (the page passes the one the link opened).
    async open(id, after) {
      idOf(id);
      const res = await go(after > 0 ? `?after=${Math.floor(after)}` : '', { method: 'GET' });
      return (await res.json()) as OpenTeamCaseResponse;
    },
    async getBody(id, haveRev) {
      idOf(id);
      const res = await go('/body', { method: 'GET', json: false, ...(haveRev ? { headers: { 'If-None-Match': `"${haveRev}"` } } : {}) });
      if (res.status === 304) return { status: 'not_modified' } satisfies TeamBodyAnswer;
      const n = Number((res.headers.get('ETag') ?? '').replace(/^W\//, '').replace(/"/g, ''));
      return { status: 'ok', bytes: await bytes(res), rev: Number.isInteger(n) && n >= 0 ? n : 0 } satisfies TeamBodyAnswer;
    },
    async getBlob(id, blobId) {
      idOf(id);
      return bytes(await go(`/blobs/${idOf(blobId)}`, { method: 'GET', json: false, limitMs: fileLimitMs() }));
    },
    async addBlob(id, data) {
      idOf(id);
      const res = await go('/blobs', { method: 'POST', json: true, headers: { 'Content-Type': TEAM_BYTES_CONTENT_TYPE }, body: new Blob([data as BlobPart], { type: TEAM_BYTES_CONTENT_TYPE }), limitMs: fileLimitMs(data.length) });
      return (await res.json()) as { id: string };
    },
    async appendEntry(id, body) {
      idOf(id);
      const res = await go('/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return (await res.json()) as { seq: number; duplicate?: true };
    },
  };
}
