import {
  TEAM_BYTES_CONTENT_TYPE,
  TEAM_CASE_ID_RE,
  TEAM_DEVICE_HEADER,
  TEAM_DEVICE_ID_RE,
  TEAM_ERROR,
  TEAM_IF_MATCH_HEADER,
  teamAccountResponseSchema,
  teamDevicePublicSchema,
  type PutTeamAccountBody,
  type TeamAccountLock,
  type AcceptTeamInviteResponse,
  type AddTeamBlobResponse,
  type AddTeamMemberBody,
  type AddTeamMemberResponse,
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
  type PutTeamBoxesBody,
  type PutTeamBoxesResponse,
  type PutTeamDeviceBody,
  type TeamBoxIn,
  type TeamEmailInviteBody,
  type TeamEmailInviteResponse,
  type TeamSuggestionBody,
  type TeamSuggestionResponse,
  type TeamTurnBody,
  type TeamTurnResponse,
  type TeamCaseDto,
  type TeamDevicePublic,
  type TeamInviteDto,
  type TeamMemberDto,
} from '@casecapture/shared';
import { ApiError, authedCall, authedFile, authedResponse, isApiError, toApiError } from '@/features/auth/api';
import { currentDeviceId, loadDeviceLock } from './device';
import { db } from '@/storage/db';

/**
 * The team-case calls of the server (`/v1/team-cases...`, `/v1/team-invites/...`, `/v1/public/team-invite/:id`), one function per route of the design.
 *
 * Only CIPHERTEXT goes through here: bodies and photos as raw bytes, journal entries, teasers and stage grants as base64url text. No function takes a key,
 * a name, a title or any other readable word about a case or a patient (the shape of this interface is itself the proof: there is nowhere to put one).
 *
 * A device that has a lock names itself in the `X-Team-Device` header of every team-case request (an id the device made for itself, never a secret), so the
 * answer can carry the case key locked for it. The device calls (`putDevice`, `deleteDevice`, `dentistDevices`) carry only public keys and ids; `addMember` and
 * `putBoxes` carry boxes (the case key locked for one device: ciphertext only the target device can open).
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
  /** Device 1: register (or refresh) this device's lock: its id and PUBLIC key. */
  putDevice(body: PutTeamDeviceBody): Promise<void>;
  /** Device 2: forget one of my devices (its boxes go too). Idempotent. */
  deleteDevice(deviceId: string): Promise<void>;
  /** Device 3: the locks (public keys) of a dentist who can be added to a case: none for an unknown or inactive dentist. */
  dentistDevices(userId: string): Promise<TeamDevicePublic[]>;
  /** Route 18 (lead): add a dentist picked by name, at once, with the case key locked for each of their devices. */
  addMember(id: string, body: AddTeamMemberBody): Promise<TeamMemberDto>;
  /** Route 19 (lead, or a member for their OWN devices): store boxes for devices that still wait for one. Resolves how many were stored. */
  putBoxes(id: string, boxes: TeamBoxIn[]): Promise<number>;
  /** Account 1: the account lock of the signed-in dentist (their locked private half and their public half), or null when none was made yet. */
  getAccountLock(): Promise<TeamAccountLock | null>;
  /** Account 2: store (or replace) the account lock. A different public half drops the account's old boxes on the server. Resolves the lock the server now holds. */
  putAccountLock(lock: PutTeamAccountBody): Promise<TeamAccountLock>;
  /**
   * Account 3: is this the signed-in dentist's password? Resolves when it is; 401 `invalid_credentials` when it is not; 429 when tried too often. Together with the
   * sign-in and sign-up calls the only call that carries the password (in the body, never in an address or a header).
   */
  checkPassword(password: string): Promise<void>;
  /** Round 7 (an active member or the lead): "it is their turn" for these colleagues. Resolves how many were notified (the ones told lately are not counted). */
  turn(id: string, userIds: string[]): Promise<number>;
  /** Round 7 (a member, not the lead): suggest a colleague, by account or by e-mail. Resolves the suggestion's id. 409 `team_suggestion_exists`, 429 `team_suggestions_full`. */
  suggest(id: string, target: TeamSuggestionBody): Promise<string>;
  /** Round 7 (lead): decline a colleague's suggestion. Idempotent. */
  declineSuggestion(id: string, suggestionId: string): Promise<void>;
  /** Round 7 (lead): invite a dentist by e-mail. The answer is ALWAYS "sent" (nobody learns whether the address has an account). 429 `team_email_invites_full` / `team_email_invite_daily`. */
  inviteByEmail(id: string, body: TeamEmailInviteBody): Promise<void>;
  /** Round 7 (lead): cancel an invitation by e-mail. Idempotent. */
  revokeEmailInvite(id: string, inviteId: string): Promise<void>;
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
/** A suggestion or an e-mail invitation is named by a UUID; anything else never reaches a path. */
const uuid = (id: string): string => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw gone();
  return id;
};
const member = (userId: string): string => {
  if (userId !== 'me' && !/^[A-Za-z0-9_-]{1,64}$/.test(userId)) throw gone();
  return userId;
};

/** The header that names this device (nothing when the device has no lock yet). */
const deviceHeader = (): Record<string, string> => {
  const id = currentDeviceId();
  return id ? { [TEAM_DEVICE_HEADER]: id } : {};
};
const withDevice = (extra: Record<string, string> = {}): Record<string, string> | undefined => {
  const all = { ...extra, ...deviceHeader() };
  return Object.keys(all).length ? all : undefined;
};
/** A JSON team call: the device header goes along only when there is one (the call is otherwise exactly as before). */
const call = <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const h = deviceHeader();
  return Object.keys(h).length ? authedCall<T>(method, path, body, h) : authedCall<T>(method, path, body);
};

const deviceId = (id: string): string => {
  if (!TEAM_DEVICE_ID_RE.test(id)) throw new ApiError(422, 'validation_failed');
  return id;
};
const dentist = (userId: string): string => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) throw new ApiError(404, TEAM_ERROR.memberNotDentist);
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

/** The longest the first list of a session waits for this device's id (a broken crypto or storage must never hold the list back). */
export const DEVICE_WAIT_MS = 1_500;
let waited = new WeakSet<object>();
/** Tests only: forget which databases already waited. */
export const resetDeviceWaitForTests = (): void => {
  waited = new WeakSet();
};

/**
 * The FIRST list of a session (one per open database) reads this device's lock out of storage first, so the request names the device and the answer already
 * carries the box locked for it: a colleague whose case key is waiting never sees "Almost ready" flash before it opens. A short limit, never an error.
 */
async function deviceKnown(): Promise<void> {
  if (waited.has(db) || currentDeviceId()) return;
  waited.add(db);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([loadDeviceLock().catch(() => null), new Promise<void>((resolve) => (timer = setTimeout(resolve, DEVICE_WAIT_MS)))]);
  } finally {
    clearTimeout(timer);
  }
}

export const teamApi: TeamApi = {
  list: async () => {
    await deviceKnown();
    return call<ListTeamCasesResponse>('GET', '/team-cases');
  },

  create: async (body) => (await call<CreateTeamCaseResponse>('POST', '/team-cases', body)).case,

  open: (id, after) => call<OpenTeamCaseResponse>('GET', `/team-cases/${caseId(id)}${after > 0 ? `?after=${Math.floor(after)}` : ''}`),

  async getBody(id, haveRev) {
    const headers = withDevice(haveRev ? { 'If-None-Match': etag(haveRev) } : {});
    const res = await authedResponse('GET', `/team-cases/${caseId(id)}/body`, { accept: '*/*', ...(headers ? { headers } : {}) });
    if (res.status === 304) return { status: 'not_modified' };
    if (!res.ok) throw await toApiError(res);
    return { status: 'ok', bytes: await bytesOf(res), rev: parseEtag(res.headers.get('ETag')) };
  },

  putBody: (id, bytes, ifMatchRev) => authedFile<PutTeamBodyResponse>('PUT', `/team-cases/${caseId(id)}/body`, asBlob(bytes), TEAM_BYTES_CONTENT_TYPE, withDevice({ [TEAM_IF_MATCH_HEADER]: etag(ifMatchRev) })),

  patch: async (id, body) => (await call<PatchTeamCaseResponse>('PATCH', `/team-cases/${caseId(id)}`, body)).case,

  async remove(id) {
    await call<unknown>('DELETE', `/team-cases/${caseId(id)}`);
  },

  addBlob: (id, bytes) => authedFile<AddTeamBlobResponse>('POST', `/team-cases/${caseId(id)}/blobs`, asBlob(bytes), TEAM_BYTES_CONTENT_TYPE, withDevice()),

  async getBlob(id, blobId) {
    const headers = withDevice();
    const res = await authedResponse('GET', `/team-cases/${caseId(id)}/blobs/${caseId(blobId)}`, { accept: '*/*', ...(headers ? { headers } : {}) });
    if (!res.ok) throw await toApiError(res);
    return bytesOf(res);
  },

  async deleteBlobs(id, ids) {
    const body: DeleteTeamBlobsBody = { ids };
    return (await call<DeleteTeamBlobsResponse>('POST', `/team-cases/${caseId(id)}/blobs/delete`, body)).deleted;
  },

  appendEntry: (id, body) => call<AppendTeamEntryResponse>('POST', `/team-cases/${caseId(id)}/entries`, body),

  createInvite: async (id, body) => (await call<CreateTeamInviteResponse>('POST', `/team-cases/${caseId(id)}/invites`, body)).invite,

  async revokeInvite(id, invite) {
    await call<unknown>('DELETE', `/team-cases/${caseId(id)}/invites/${inviteId(invite)}`);
  },

  acceptInvite: (invite) => call<AcceptTeamInviteResponse>('POST', `/team-invites/${inviteId(invite)}/accept`),

  patchMember: async (id, userId, body) => (await call<PatchTeamMemberResponse>('PATCH', `/team-cases/${caseId(id)}/members/${member(userId)}`, body)).member,

  async removeMember(id, userId) {
    await call<unknown>('DELETE', `/team-cases/${caseId(id)}/members/${member(userId)}`);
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

  async putDevice(body) {
    deviceId(body.deviceId);
    await authedCall<unknown>('PUT', '/me/team-device', body);
  },

  async deleteDevice(id) {
    await authedCall<unknown>('DELETE', `/me/team-device/${deviceId(id)}`);
  },

  async dentistDevices(userId) {
    const raw = await authedCall<{ devices?: unknown }>('GET', `/dentists/${dentist(userId)}/team-devices`);
    // What the server says about another dentist is read as untrusted input: anything that is not a device is left out.
    const list = Array.isArray(raw?.devices) ? raw.devices : [];
    return list.flatMap((d) => {
      const ok = teamDevicePublicSchema.safeParse(d);
      return ok.success ? [ok.data] : [];
    });
  },

  async addMember(id, body) {
    return (await call<AddTeamMemberResponse>('POST', `/team-cases/${caseId(id)}/members`, body)).member;
  },

  async putBoxes(id, boxes) {
    const body: PutTeamBoxesBody = { boxes };
    return (await call<PutTeamBoxesResponse>('PUT', `/team-cases/${caseId(id)}/boxes`, body)).stored;
  },

  async getAccountLock() {
    return accountAnswer(await authedCall<unknown>('GET', '/me/team-account'));
  },

  async putAccountLock(lock) {
    const lockNow = accountAnswer(await authedCall<unknown>('PUT', '/me/team-account', lock));
    if (!lockNow) throw new ApiError(502, 'invalid_response');
    return lockNow;
  },

  async checkPassword(password) {
    await authedCall<unknown>('POST', '/me/password-check', { password });
  },

  async turn(id, userIds) {
    const body: TeamTurnBody = { userIds };
    const res = await call<TeamTurnResponse>('POST', `/team-cases/${caseId(id)}/turn`, body);
    return typeof res?.notified === 'number' ? res.notified : 0;
  },

  async suggest(id, target) {
    const res = await call<TeamSuggestionResponse>('POST', `/team-cases/${caseId(id)}/suggestions`, target);
    if (typeof res?.id !== 'string') throw new ApiError(502, 'invalid_response');
    return res.id;
  },

  async declineSuggestion(id, suggestionId) {
    await call<unknown>('POST', `/team-cases/${caseId(id)}/suggestions/${uuid(suggestionId)}/decline`);
  },

  async inviteByEmail(id, body) {
    await call<TeamEmailInviteResponse>('POST', `/team-cases/${caseId(id)}/email-invites`, body);
  },

  async revokeEmailInvite(id, inviteId) {
    await call<unknown>('DELETE', `/team-cases/${caseId(id)}/email-invites/${uuid(inviteId)}`);
  },
};

/** What the server says about the account lock is read as untrusted input: anything that is not `{ lock: lock | null }` is a failed call, not "no lock". */
function accountAnswer(raw: unknown): TeamAccountLock | null {
  const ok = teamAccountResponseSchema.safeParse(raw);
  if (!ok.success) throw new ApiError(502, 'invalid_response');
  return ok.data.lock;
}

/** A refusal that means "this case is not (or no longer) yours to see": not a member, removed, expired, stopped. */
export const isGone = (e: unknown): boolean => isApiError(e) && e.status === 404 && (e.code === TEAM_ERROR.caseGone || e.code === TEAM_ERROR.inviteGone);

/** The network could not be reached (or the server is down): the work waits for a better moment. */
export const isOffline = (e: unknown): boolean => isApiError(e) && (e.status === 0 || e.code === 'offline' || e.status >= 500);

