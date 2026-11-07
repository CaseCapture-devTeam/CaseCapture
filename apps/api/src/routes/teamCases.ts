import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ZodType } from 'zod';
import {
  TEAM_BYTES_CONTENT_TYPE,
  TEAM_CASE_ID_RE,
  TEAM_DEVICE_HEADER,
  TEAM_DEVICE_ID_RE,
  TEAM_ACCOUNT_DEVICE_ID,
  TEAM_ERROR,
  addTeamMemberBodySchema,
  appendTeamEntryBodySchema,
  createTeamCaseBodySchema,
  createTeamInviteBodySchema,
  deleteTeamBlobsBodySchema,
  openTeamCaseQuerySchema,
  patchTeamCaseBodySchema,
  patchTeamMemberBodySchema,
  putTeamAccountBodySchema,
  putTeamBoxesBodySchema,
  putTeamDeviceBodySchema,
  teamEmailInviteBodySchema,
  teamSuggestionBodySchema,
  teamTurnBodySchema,
  type AcceptTeamInviteResponse,
  type AddTeamBlobResponse,
  type AddTeamMemberResponse,
  type AppendTeamEntryResponse,
  type CreateTeamCaseResponse,
  type CreateTeamInviteResponse,
  type DeclineTeamSuggestionResponse,
  type DeleteTeamBlobsResponse,
  type DeleteTeamCaseResponse,
  type ListTeamCasesResponse,
  type OpenTeamCaseResponse,
  type PatchTeamCaseResponse,
  type PatchTeamMemberResponse,
  type PutTeamBodyResponse,
  type PutTeamBoxesResponse,
  type PutTeamDeviceResponse,
  type RemoveTeamMemberResponse,
  type RevokeTeamEmailInviteResponse,
  type TeamAccountResponse,
  type TeamEmailInviteResponse,
  type TeamSuggestionResponse,
  type TeamTurnResponse,
  type RevokeTeamInviteResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { UUID_RE } from '../lib/cursor.js';
import { ApiError, sendError } from '../lib/errors.js';
import { createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import {
  TEAM_TRASH_DRAIN_LIST,
  acceptTeamInvite,
  addTeamBlob,
  addTeamMember,
  appendTeamEntry,
  createTeamCase,
  createTeamInvite,
  deleteTeamBlobs,
  deleteTeamDevice,
  drainTeamTrash,
  listTeamCases,
  openTeamCase,
  patchTeamCase,
  patchTeamMember,
  publishTeamBody,
  putTeamAccount,
  putTeamBoxes,
  putTeamDevice,
  readTeamAccount,
  readTeamBlob,
  readTeamBody,
  removeTeamMember,
  revokeTeamInvite,
  stopTeamCase,
} from '../services/teamCases.js';
import { createTeamEmailInvite, createTeamSuggestion, declineTeamSuggestion, revokeTeamEmailInvite, turnTeamCase } from '../services/teamNetwork.js';
import { sendTeamMails } from '../services/teamMail.js';
import { createPushDispatcher } from '../services/pushNotify.js';
import { parseQuery } from './adminHelpers.js';

/**
 * Parse and validate a JSON body like every other route does, with one difference: the answer never repeats anything the client sent. Zod's own message for an
 * unknown key quotes the key, so that one issue is answered with a fixed code instead (the other messages are the contract's own codes).
 */
async function parseTeamJson<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code === 'unrecognized_keys' ? 'unrecognized_keys' : issue.message }));
    throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', fields);
  }
  return result.data;
}

/**
 * Team cases (see services/teamCases.ts and packages/shared/src/teamCase.ts): a case shared end-to-end encrypted with colleagues. The bodies and photos are
 * raw `application/octet-stream` ciphertext the server never parses; entries are JSON with a ciphertext `data`. Every answer, errors included, is
 * `private, no-store`. Every "no" about a case is the same 404 `team_case_gone` (about an invite: `team_invite_gone`), whatever the reason.
 *
 * Lead-only routes (publish, patch, stop, delete photos, invites, add or change a member) answer that 404 to everybody who is not the lead, members included.
 *
 * Device locks (an in-app invite without a link): `PUT|DELETE /me/team-device` registers or forgets one of MY devices (id + PUBLIC key); `POST /team-cases/:id/members`
 * adds a colleague with the case key locked for each of their devices; `PUT /team-cases/:id/boxes` stores more boxes later. The list and open answers carry the box
 * locked for the asking device (the `X-Team-Device` header). A box is ciphertext the server cannot open.
 *
 * The team as a network (round 7, services/teamNetwork.ts): `POST /team-cases/:id/turn` ("it is your turn": bell + at most one e-mail per case per day), `POST|decline /suggestions` (a colleague
 * suggests, the lead decides), `POST|DELETE /email-invites` (invite a dentist by e-mail, with or without an account; always the same answer). E-mails are sent AFTER the batch and never fail the request.
 *
 * The account lock (one key pair per account, its private half locked with the dentist's password): `GET|PUT /me/team-account`. Its public half is also the
 * `team_devices` row of the reserved id `TEAM_ACCOUNT_DEVICE_ID`, which the device routes therefore refuse (422), and a box for it is the `accountBox` of a case.
 */
export function createTeamCaseRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage, mailer } = deps;
  const d = { db, storage };
  // Phone notifications: every route that writes a team notice hands the push rows its batch read to this, and the sends run AFTER the answer (see services/pushNotify.ts).
  const push = createPushDispatcher(deps);
  // Courtesy limits only (they live in one isolate): every real cap is a SQL condition inside the write batch.
  const readLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 600 });
  const writeLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 300 });
  const entryLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 600 });
  const uploadLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 150 });
  const accountLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 10 });
  // "It is your turn" and a suggestion are small, human-paced actions; the real caps (one unread notice per colleague per hour, one e-mail per case per day, ten open suggestions) are SQL.
  const turnLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const suggestLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 30 });
  const byUser = (name: string) => (c: Context) => `${name}:${getAuth(c).userId}`;
  const reads = rateLimitMiddleware(readLimiter, now, byUser('team-read'));
  const writes = rateLimitMiddleware(writeLimiter, now, byUser('team-write'));
  const accountWrites = rateLimitMiddleware(accountLimiter, now, byUser('team-account'));
  const turns = rateLimitMiddleware(turnLimiter, now, byUser('team-turn'));
  const suggests = rateLimitMiddleware(suggestLimiter, now, byUser('team-suggest'));

  // The app's general error handler logs the whole error, and a database error quotes the statement WITH its values (a ciphertext, a teaser). Nothing
  // of a team request may reach a log, so these routes answer their own errors and log only the kind of failure.
  app.onError((err, c) => {
    if (err instanceof ApiError) return sendError(c, err.status, err.code, err.message, err.fields);
    if (err instanceof HTTPException && err.status === 413) return sendError(c, 413, 'payload_too_large', 'The request body is too large.');
    console.error('[team] a request failed:', err instanceof Error ? err.name : 'unknown error');
    return sendError(c, 500, 'internal_error', 'Something went wrong.');
  });

  const noStore = (c: Context, next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };
  for (const path of ['/team-cases', '/team-cases/*', '/team-invites/*', '/me/team-device', '/me/team-device/*', '/me/team-account']) {
    app.use(path, noStore);
    app.use(path, requireAuth(config));
  }

  const isOctetStream = (contentType: string | undefined): boolean => (contentType ?? '').split(';')[0]!.trim().toLowerCase() === TEAM_BYTES_CONTENT_TYPE;
  const wrongType = () => new ApiError(415, 'unsupported_media_type', 'The bytes must be sent as application/octet-stream.');
  const gone = () => new ApiError(404, TEAM_ERROR.caseGone, 'This shared case is no longer available.');
  const idOf = (c: Context, name = 'id'): string => {
    const id = c.req.param(name);
    if (!id || !TEAM_CASE_ID_RE.test(id)) throw gone();
    return id;
  };
  /** `:userId` is `me` or an account id; anything else cannot be a member. */
  const memberOf = (c: Context, me: string): string => {
    const raw = c.req.param('userId') ?? '';
    if (raw === 'me') return me;
    if (!UUID_RE.test(raw)) throw gone();
    return raw;
  };
  /** The caller's device from the `X-Team-Device` header; anything that is not a device id (the reserved account-lock id included) is ignored. */
  const deviceOf = (c: Context): string | null => {
    const value = c.req.header(TEAM_DEVICE_HEADER);
    return value !== undefined && TEAM_DEVICE_ID_RE.test(value) && value !== TEAM_ACCOUNT_DEVICE_ID ? value : null;
  };
  /** The reserved account-lock id is not a device: the device routes answer it like any other device id of the wrong shape. */
  const reservedDevice = () => new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'deviceId', code: TEAM_ERROR.deviceInvalid }]);
  const bytesOf = async (c: Context): Promise<Uint8Array> => new Uint8Array(await c.req.arrayBuffer());
  /** `"3"`, `W/"3"` or `3` -> 3; a list (`"3", "4"`) -> every number in it. */
  const revisionsOf = (header: string | undefined): number[] =>
    (header ?? '')
      .split(',')
      .map((part) => /^\s*(?:W\/)?"?(\d{1,9})"?\s*$/.exec(part))
      .flatMap((m) => (m ? [Number(m[1])] : []));
  const bytesResponse = (bytes: Uint8Array, extra: Record<string, string> = {}) =>
    new Response(bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': TEAM_BYTES_CONTENT_TYPE,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        ...extra,
      },
    });

  // 1. my cases. Also purges MY expired led cases; when the batch saw queued file keys a few are removed (the one route that may make a second call).
  app.get('/team-cases', reads, async (c) => {
    const found = await listTeamCases(db, getAuth(c).userId, now(), deviceOf(c));
    push(c, found.push);
    if (found.hasTrash) await drainTeamTrash(d, TEAM_TRASH_DRAIN_LIST, now());
    const body: ListTeamCasesResponse = { led: found.led, joined: found.joined };
    return c.json(body);
  });

  // 2. share a case: `chargeFor` must already hold a `team_case` charge (402), a second device finds the existing case (409 + its id).
  app.post('/team-cases', writes, async (c) => {
    const body = await parseTeamJson(c, createTeamCaseBodySchema);
    const created: CreateTeamCaseResponse = { case: await createTeamCase(d, getAuth(c).userId, body, now()) };
    return c.json(created, 201);
  });

  // 3. open: the case, the roster, one page of entries after `after`; the lead also gets the photos and invites.
  app.get('/team-cases/:id', reads, async (c) => {
    const id = idOf(c);
    const { after } = parseQuery(c, openTeamCaseQuerySchema);
    const body: OpenTeamCaseResponse = await openTeamCase(db, getAuth(c).userId, id, after ?? 0, now(), deviceOf(c));
    return c.json(body);
  });

  // 4. the encrypted body, with its revision as the ETag (304 on If-None-Match).
  app.get('/team-cases/:id/body', reads, async (c) => {
    const id = idOf(c);
    const found = await readTeamBody(d, getAuth(c).userId, id, now(), revisionsOf(c.req.header('if-none-match')));
    const etag = `"${found.rev}"`;
    if (found.notModified || !found.bytes) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'private, no-store' } });
    return bytesResponse(found.bytes, { ETag: etag });
  });

  // 5. publish a new body (lead). `If-Match: "<rev>"` is required (428); a stale one is a 412 that names the current revision.
  app.put('/team-cases/:id/body', rateLimitMiddleware(uploadLimiter, now, byUser('team-upload')), async (c) => {
    const id = idOf(c);
    if (!isOctetStream(c.req.header('content-type'))) throw wrongType();
    const revs = revisionsOf(c.req.header('if-match'));
    if (revs.length !== 1) throw new ApiError(428, TEAM_ERROR.bodyPrecondition, 'Send the revision you are replacing in the If-Match header.');
    const out: PutTeamBodyResponse = await publishTeamBody(d, getAuth(c).userId, id, await bytesOf(c), revs[0]!, now());
    return c.json(out);
  });

  // 6. options and teaser (lead).
  app.patch('/team-cases/:id', writes, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, patchTeamCaseBodySchema);
    const out: PatchTeamCaseResponse = { case: await patchTeamCase(db, getAuth(c).userId, id, body, now()) };
    return c.json(out);
  });

  // 7. stop sharing (lead). Idempotent.
  app.delete('/team-cases/:id', writes, async (c) => {
    const id = c.req.param('id');
    // An id that cannot be a case answers like any case that is not there: 200 (nothing to stop), so a retry is always safe.
    if (TEAM_CASE_ID_RE.test(id)) push(c, (await stopTeamCase(d, getAuth(c).userId, id, now())).push);
    const out: DeleteTeamCaseResponse = { ok: true };
    return c.json(out);
  });

  // 8. one encrypted photo (lead, contributor).
  app.post('/team-cases/:id/blobs', rateLimitMiddleware(uploadLimiter, now, byUser('team-upload')), async (c) => {
    const id = idOf(c);
    if (!isOctetStream(c.req.header('content-type'))) throw wrongType();
    const out: AddTeamBlobResponse = await addTeamBlob(d, getAuth(c).userId, id, await bytesOf(c), now());
    return c.json(out, 201);
  });

  // 10. delete photos (lead). Registered before the `:blobId` route so "delete" is never taken for a photo id.
  app.post('/team-cases/:id/blobs/delete', writes, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, deleteTeamBlobsBodySchema);
    const out: DeleteTeamBlobsResponse = await deleteTeamBlobs(db, getAuth(c).userId, id, body.ids, now());
    return c.json(out);
  });

  // 9. one encrypted photo (any member).
  app.get('/team-cases/:id/blobs/:blobId', reads, async (c) => {
    const id = idOf(c);
    const blobId = idOf(c, 'blobId');
    return bytesResponse(await readTeamBlob(d, getAuth(c).userId, id, blobId, now()));
  });

  // 11. one journal entry (lead, contributor). A retry of the same entry id is answered 200 `duplicate`, not written twice.
  app.post('/team-cases/:id/entries', rateLimitMiddleware(entryLimiter, now, byUser('team-entry')), async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, appendTeamEntryBodySchema);
    const out = await appendTeamEntry(db, getAuth(c).userId, id, body, now());
    push(c, out.push);
    const answer: AppendTeamEntryResponse = out.duplicate ? { seq: out.seq, duplicate: true } : { seq: out.seq };
    return c.json(answer, out.duplicate ? 200 : 201);
  });

  // 12. an invite (lead). The link with the key in its fragment is made on the lead's device.
  app.post('/team-cases/:id/invites', writes, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, createTeamInviteBodySchema);
    const made = await createTeamInvite(db, getAuth(c).userId, id, body, now());
    push(c, made.push);
    const out: CreateTeamInviteResponse = { invite: made.invite };
    return c.json(out, 201);
  });

  // 13. revoke an invite (lead). Idempotent.
  app.delete('/team-cases/:id/invites/:inviteId', writes, async (c) => {
    const id = idOf(c);
    const inviteId = c.req.param('inviteId');
    if (TEAM_CASE_ID_RE.test(inviteId)) await revokeTeamInvite(db, getAuth(c).userId, id, inviteId, now());
    const out: RevokeTeamInviteResponse = { ok: true };
    return c.json(out);
  });

  // 15. a member's role and stage grant (lead).
  app.patch('/team-cases/:id/members/:userId', writes, async (c) => {
    const me = getAuth(c).userId;
    const id = idOf(c);
    const target = memberOf(c, me);
    const body = await parseTeamJson(c, patchTeamMemberBodySchema);
    const out: PatchTeamMemberResponse = { member: await patchTeamMember(db, me, id, target, body, now()) };
    return c.json(out);
  });

  // 16. remove a member (lead), or leave (`me`). Idempotent.
  app.delete('/team-cases/:id/members/:userId', writes, async (c) => {
    const me = getAuth(c).userId;
    const id = idOf(c);
    const target = memberOf(c, me);
    push(c, (await removeTeamMember(db, me, id, target, now())).push);
    const out: RemoveTeamMemberResponse = { ok: true };
    return c.json(out);
  });

  // 17. add a colleague picked by name, with no link (lead). `boxes` carry the case key locked for each of their devices.
  app.post('/team-cases/:id/members', writes, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, addTeamMemberBodySchema);
    const added = await addTeamMember(db, getAuth(c).userId, id, body, now());
    push(c, added.push);
    const out: AddTeamMemberResponse = { member: added.member };
    return c.json(out, 201);
  });

  // 18. store boxes (lead, or a member for their own devices only).
  app.put('/team-cases/:id/boxes', writes, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, putTeamBoxesBodySchema);
    const out: PutTeamBoxesResponse = await putTeamBoxes(db, getAuth(c).userId, id, body.boxes, now());
    return c.json(out);
  });

  // 19. register (or refresh) one of MY devices: its id and its public key. A ninth device replaces the one unused the longest.
  app.put('/me/team-device', writes, async (c) => {
    const body = await parseTeamJson(c, putTeamDeviceBodySchema);
    if (body.deviceId === TEAM_ACCOUNT_DEVICE_ID) throw reservedDevice();
    const out: PutTeamDeviceResponse = await putTeamDevice(db, getAuth(c).userId, body, now());
    return c.json(out);
  });

  // 20. forget one of my devices and its boxes (sign-out). Idempotent.
  app.delete('/me/team-device/:deviceId', writes, async (c) => {
    const deviceId = c.req.param('deviceId');
    if (!TEAM_DEVICE_ID_RE.test(deviceId) || deviceId === TEAM_ACCOUNT_DEVICE_ID) throw reservedDevice();
    await deleteTeamDevice(db, getAuth(c).userId, deviceId);
    return c.body(null, 204);
  });

  // 21. my account lock (null while there is none).
  app.get('/me/team-account', reads, async (c) => {
    const out: TeamAccountResponse = { lock: await readTeamAccount(db, getAuth(c).userId) };
    return c.json(out);
  });

  // 22. store or replace my account lock. A different public key drops the account's old boxes and tells the others' devices (see putTeamAccount). 10 an hour.
  app.put('/me/team-account', writes, accountWrites, async (c) => {
    const body = await parseTeamJson(c, putTeamAccountBodySchema);
    const out: TeamAccountResponse = { lock: await putTeamAccount(db, getAuth(c).userId, body, now()) };
    return c.json(out);
  });

  // 23. "it is their turn" (any active member or the lead): a bell notice per colleague (one unread per case per hour) and at most one e-mail per case per day.
  app.post('/team-cases/:id/turn', turns, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, teamTurnBodySchema);
    const out = await turnTeamCase(db, getAuth(c).userId, id, body.userIds, now());
    push(c, out.push);
    await sendTeamMails(mailer, config.APP_URL, out.mails);
    const answer: TeamTurnResponse = { notified: out.notified };
    return c.json(answer);
  });

  // 24. suggest a colleague (an active member who is not the lead): the lead decides.
  app.post('/team-cases/:id/suggestions', suggests, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, teamSuggestionBodySchema);
    const made = await createTeamSuggestion(db, getAuth(c).userId, id, body, now());
    push(c, made.push);
    const out: TeamSuggestionResponse = { id: made.id };
    return c.json(out, 201);
  });

  // 25. decline a suggestion (lead). Idempotent. (Approving is not a route: the lead adds the colleague with `suggestionId`.)
  app.post('/team-cases/:id/suggestions/:sid/decline', writes, async (c) => {
    const id = idOf(c);
    const sid = c.req.param('sid');
    if (UUID_RE.test(sid)) await declineTeamSuggestion(db, getAuth(c).userId, id, sid, now());
    const out: DeclineTeamSuggestionResponse = { ok: true };
    return c.json(out);
  });

  // 26. invite a dentist by e-mail (lead). ALWAYS `{ sent: true }` for a valid request: the answer never says whether the address has an account.
  app.post('/team-cases/:id/email-invites', writes, async (c) => {
    const id = idOf(c);
    const body = await parseTeamJson(c, teamEmailInviteBodySchema);
    const out = await createTeamEmailInvite(db, getAuth(c).userId, id, body, now());
    push(c, out.push);
    await sendTeamMails(mailer, config.APP_URL, out.mails);
    const answer: TeamEmailInviteResponse = { sent: true };
    return c.json(answer);
  });

  // 27. revoke an invitation sent by e-mail (lead). Idempotent.
  app.delete('/team-cases/:id/email-invites/:iid', writes, async (c) => {
    const id = idOf(c);
    const iid = c.req.param('iid');
    if (UUID_RE.test(iid)) await revokeTeamEmailInvite(db, getAuth(c).userId, id, iid, now());
    const out: RevokeTeamEmailInviteResponse = { ok: true };
    return c.json(out);
  });

  // 14. accept an invite (any signed-in dentist).
  app.post('/team-invites/:inviteId/accept', writes, async (c) => {
    const inviteId = c.req.param('inviteId');
    if (!TEAM_CASE_ID_RE.test(inviteId)) throw new ApiError(404, TEAM_ERROR.inviteGone, 'This invitation is no longer available.');
    const accepted = await acceptTeamInvite(db, getAuth(c).userId, inviteId, now());
    push(c, accepted.push);
    const out: AcceptTeamInviteResponse = accepted.response;
    return c.json(out);
  });

  return app;
}
