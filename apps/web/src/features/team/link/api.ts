import {
  TEAM_BYTES_CONTENT_TYPE,
  TEAM_CASE_ID_RE,
  TEAM_ERROR,
  TEAM_LINK_ID_RE,
  teamLinkResponseSchema,
  type CreateTeamLinkBody,
  type OpenTeamCaseResponse,
  type TeamLinkDto,
} from '@casecapture/shared';
import { ApiError, authedCall, authedFile, authedResponse, toApiError } from '@/features/auth/api';
import { fileLimitMs } from '@/lib/timeLimit';
import type { TeamApi, TeamBodyAnswer } from '../api';

/**
 * The calls of the LINK FOR ANOTHER APP (see packages/shared/src/teamLink.ts).
 *
 * The dentist's side (`linkLeadApi`) makes, reads and stops the link. The link's own side (`createLinkApi`) is the same signed-in account at work (VERSION 2: the normal access pass, no PIN,
 * no edit token; a device or account that is not the link owner's gets a 404): it stands in for `TeamApi` for the few calls the case page needs (open, the sealed body, a sealed picture,
 * add a picture, add an entry).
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

/** The calls the case page needs, signed in as the link's owner. */
export type LinkApi = Pick<TeamApi, 'open' | 'getBody' | 'getBlob' | 'addBlob' | 'appendEntry'>;

const linkIdOf = (id: string): string => {
  if (!TEAM_LINK_ID_RE.test(id)) throw new ApiError(404, 'team_link_gone');
  return id;
};
const idOf = (id: string): string => {
  if (!TEAM_CASE_ID_RE.test(id)) throw new ApiError(404, TEAM_ERROR.caseGone);
  return id;
};
const parseEtag = (v: string | null): number => {
  const n = Number((v ?? '').replace(/^W\//, '').replace(/"/g, ''));
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

/** The link `linkId`'s calls. Every call goes through the normal signed-in transport (one silent refresh and one retry on a 401). */
export function createLinkApi(linkId: string): LinkApi {
  const base = (): string => `/team-link/${linkIdOf(linkId)}`;
  return {
    // The case id is part of the link, not of the address: `id` is only checked to be a plausible id (the page passes the one the link opened).
    async open(id, after) {
      idOf(id);
      return authedCall<OpenTeamCaseResponse>('GET', `${base()}${after > 0 ? `?after=${Math.floor(after)}` : ''}`);
    },
    async getBody(id, haveRev) {
      idOf(id);
      const res = await authedResponse('GET', `${base()}/body`, { accept: '*/*', ...(haveRev ? { headers: { 'If-None-Match': `"${haveRev}"` } } : {}) });
      if (res.status === 304) return { status: 'not_modified' } satisfies TeamBodyAnswer;
      if (!res.ok) throw await toApiError(res);
      return { status: 'ok', bytes: new Uint8Array(await res.arrayBuffer()), rev: parseEtag(res.headers.get('ETag')) } satisfies TeamBodyAnswer;
    },
    async getBlob(id, blobId) {
      idOf(id);
      const res = await authedResponse('GET', `${base()}/blobs/${idOf(blobId)}`, { accept: '*/*', limitMs: fileLimitMs() });
      if (!res.ok) throw await toApiError(res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async addBlob(id, data) {
      idOf(id);
      return authedFile<{ id: string }>('POST', `${base()}/blobs`, new Blob([data as BlobPart], { type: TEAM_BYTES_CONTENT_TYPE }), TEAM_BYTES_CONTENT_TYPE);
    },
    async appendEntry(id, body) {
      idOf(id);
      return authedCall<{ seq: number; duplicate?: true }>('POST', `${base()}/entries`, body);
    },
  };
}
