import {
  TEAM_BYTES_CONTENT_TYPE,
  TEAM_CASE_ID_RE,
  TEAM_ERROR,
  TEAM_IF_MATCH_HEADER,
  type AcceptTeamInviteResponse,
  type AddTeamBlobResponse,
  type AppendTeamEntryBody,
  type AppendTeamEntryResponse,
  type CreateTeamCaseBody,
  type CreateTeamCaseResponse,
  type CreateTeamInviteBody,
  type CreateTeamInviteResponse,
  type DeleteTeamBlobsBody,
  type DeleteTeamBlobsResponse,
  type ListTeamCasesResponse,
  type OpenTeamCaseResponse,
  type PatchTeamCaseBody,
  type PatchTeamCaseResponse,
  type PatchTeamMemberBody,
  type PatchTeamMemberResponse,
  type PublicTeamInviteResponse,
  type PutTeamBodyResponse,
  type TeamCaseDto,
  type TeamInviteDto,
  type TeamMemberDto,
} from '@casecapture/shared';
import { ApiError, authedCall, authedFile, authedResponse, isApiError, toApiError } from '@/features/auth/api';

/**
 * The team-case calls of the server (`/v1/team-cases...`, `/v1/team-invites/...`, `/v1/public/team-invite/:id`), one function per route of the design.
 *
 * Only CIPHERTEXT goes through here: bodies and photos as raw bytes, journal entries, teasers and stage grants as base64url text. No function takes a key,
 * a name, a title or any other readable word about a case or a patient (the shape of this interface is itself the proof: there is nowhere to put one).
 *
 * `TeamApi` is an interface so the tests can swap in `FakeTeamServer` (`fakeServer.ts`), which enforces the same rules. Failures are the usual `ApiError`
 * (`status`, `code`, `fields`); `0` / `offline` means the network could not be reached.
 */

/** The answer of the body download: the bytes with the revision they belong to, or "unchanged since the revision you hold". */
export type TeamBodyAnswer = { status: 'ok'; bytes: Uint8Array; rev: number } | { status: 'not_modified' };

export interface TeamApi {
  /** Route 1: every case I lead and every case I belong to. */
  list(): Promise<ListTeamCasesResponse>;
  /** Route 2: make the team case (needs a `team_case` charge for `chargeFor`). 409 `team_case_exists` carries `fields.existingId`. */
  create(body: CreateTeamCaseBody): Promise<TeamCaseDto>;
  /** Route 3: the case, the roster and the entries after `after` (one page; `more` says there is another). */
  open(id: string, after: number): Promise<OpenTeamCaseResponse>;
  /** Route 4: the sealed body; `haveRev` makes the server answer "not modified" when nothing changed. */
  getBody(id: string, haveRev?: number): Promise<TeamBodyAnswer>;
  /** Route 5 (lead): publish a sealed body, `ifMatchRev` = the revision this publish builds on. 412 `team_body_conflict` carries `fields.rev`. */
  putBody(id: string, bytes: Uint8Array, ifMatchRev: number): Promise<PutTeamBodyResponse>;
  /** Route 6 (lead). */
  patch(id: string, body: PatchTeamCaseBody): Promise<TeamCaseDto>;
  /** Route 7 (lead): stop sharing. Idempotent. */
  remove(id: string): Promise<void>;
  /** Route 8 (lead, contributor): upload one sealed picture; the server makes its id. */
  addBlob(id: string, bytes: Uint8Array): Promise<AddTeamBlobResponse>;
  /** Route 9 (member). */
  getBlob(id: string, blobId: string): Promise<Uint8Array>;
  /** Route 10 (lead). */
  deleteBlobs(id: string, ids: string[]): Promise<number>;
  /** Route 11 (lead, contributor): one sealed journal entry. A repeat of the same entry id is answered, not written twice. */
  appendEntry(id: string, body: AppendTeamEntryBody): Promise<AppendTeamEntryResponse>;
  /** Route 12 (lead). */
  createInvite(id: string, body: CreateTeamInviteBody): Promise<TeamInviteDto>;
  /** Route 13 (lead). Idempotent. */
  revokeInvite(id: string, inviteId: string): Promise<void>;
  /** Route 14: join. */
  acceptInvite(inviteId: string): Promise<AcceptTeamInviteResponse>;
  /** Route 15 (lead). */
  patchMember(id: string, userId: string, body: PatchTeamMemberBody): Promise<TeamMemberDto>;
  /** Route 16 (lead, or `'me'`): take a member off the case. Idempotent. */
  removeMember(id: string, userId: string | 'me'): Promise<void>;
  /** Route 17 (public, no sign-in): what an invitee may see before signing up, or null for an unknown / dead invite. */
  publicInvite(inviteId: string): Promise<PublicTeamInviteResponse | null>;
}

const gone = (): ApiError => new ApiError(404, TEAM_ERROR.caseGone);
const goneInvite = (): ApiError => new ApiError(404, TEAM_ERROR.inviteGone);

/** An id that is not 16 URL-safe characters is refused here: it can never reach a path (and no request is made for it). */
const caseId = (id: string): string => {
  if (!TEAM_CASE_ID_RE.test(id)) throw gone();
  return id;
};
const inviteId = (id: string): string => {
  if (!TEAM_CASE_ID_RE.test(id)) throw goneInvite();
  return id;
};
const member = (userId: string): string => {
  if (userId !== 'me' && !/^[A-Za-z0-9_-]{1,64}$/.test(userId)) throw gone();
  return userId;
};

const asBlob = (bytes: Uint8Array): Blob => new Blob([bytes as BlobPart], { type: TEAM_BYTES_CONTENT_TYPE });
const etag = (rev: number): string => `"${rev}"`;
const parseEtag = (v: string | null): number => {
  const n = Number((v ?? '').replace(/^W\//, '').replace(/"/g, ''));
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

/** A download of bytes: the whole response (so a header or a 304 can be read), with the usual error for any other non-2xx. */
async function bytesOf(res: Response): Promise<Uint8Array> {
  return new Uint8Array(await res.arrayBuffer());
}

export const teamApi: TeamApi = {
  list: () => authedCall<ListTeamCasesResponse>('GET', '/team-cases'),

  create: async (body) => (await authedCall<CreateTeamCaseResponse>('POST', '/team-cases', body)).case,

  open: (id, after) => authedCall<OpenTeamCaseResponse>('GET', `/team-cases/${caseId(id)}${after > 0 ? `?after=${Math.floor(after)}` : ''}`),

  async getBody(id, haveRev) {
    const res = await authedResponse('GET', `/team-cases/${caseId(id)}/body`, { accept: '*/*', ...(haveRev ? { headers: { 'If-None-Match': etag(haveRev) } } : {}) });
    if (res.status === 304) return { status: 'not_modified' };
    if (!res.ok) throw await toApiError(res);
    return { status: 'ok', bytes: await bytesOf(res), rev: parseEtag(res.headers.get('ETag')) };
  },

  putBody: (id, bytes, ifMatchRev) => authedFile<PutTeamBodyResponse>('PUT', `/team-cases/${caseId(id)}/body`, asBlob(bytes), TEAM_BYTES_CONTENT_TYPE, { [TEAM_IF_MATCH_HEADER]: etag(ifMatchRev) }),

  patch: async (id, body) => (await authedCall<PatchTeamCaseResponse>('PATCH', `/team-cases/${caseId(id)}`, body)).case,

  async remove(id) {
    await authedCall<unknown>('DELETE', `/team-cases/${caseId(id)}`);
  },

  addBlob: (id, bytes) => authedFile<AddTeamBlobResponse>('POST', `/team-cases/${caseId(id)}/blobs`, asBlob(bytes), TEAM_BYTES_CONTENT_TYPE),

  async getBlob(id, blobId) {
    const res = await authedResponse('GET', `/team-cases/${caseId(id)}/blobs/${caseId(blobId)}`, { accept: '*/*' });
    if (!res.ok) throw await toApiError(res);
    return bytesOf(res);
  },

  async deleteBlobs(id, ids) {
    const body: DeleteTeamBlobsBody = { ids };
    return (await authedCall<DeleteTeamBlobsResponse>('POST', `/team-cases/${caseId(id)}/blobs/delete`, body)).deleted;
  },

  appendEntry: (id, body) => authedCall<AppendTeamEntryResponse>('POST', `/team-cases/${caseId(id)}/entries`, body),

  createInvite: async (id, body) => (await authedCall<CreateTeamInviteResponse>('POST', `/team-cases/${caseId(id)}/invites`, body)).invite,

  async revokeInvite(id, invite) {
    await authedCall<unknown>('DELETE', `/team-cases/${caseId(id)}/invites/${inviteId(invite)}`);
  },

  acceptInvite: (invite) => authedCall<AcceptTeamInviteResponse>('POST', `/team-invites/${inviteId(invite)}/accept`),

  patchMember: async (id, userId, body) => (await authedCall<PatchTeamMemberResponse>('PATCH', `/team-cases/${caseId(id)}/members/${member(userId)}`, body)).member,

  async removeMember(id, userId) {
    await authedCall<unknown>('DELETE', `/team-cases/${caseId(id)}/members/${member(userId)}`);
  },

  async publicInvite(invite) {
    if (!TEAM_CASE_ID_RE.test(invite)) return null;
    // No sign-in, no cookies, nothing cached: the answer (is the link used? is it still alive?) must be today's.
    let res: Response;
    try {
      res = await fetch(`/v1/public/team-invite/${invite}`, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' } });
    } catch {
      throw new ApiError(0, 'offline', 'Network unavailable');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw await toApiError(res);
    return (await res.json()) as PublicTeamInviteResponse;
  },
};

/** A refusal that means "this case is not (or no longer) yours to see": not a member, removed, expired, stopped. */
export const isGone = (e: unknown): boolean => isApiError(e) && e.status === 404 && (e.code === TEAM_ERROR.caseGone || e.code === TEAM_ERROR.inviteGone);

/** The network could not be reached (or the server is down): the work waits for a better moment. */
export const isOffline = (e: unknown): boolean => isApiError(e) && (e.status === 0 || e.code === 'offline' || e.status >= 500);

