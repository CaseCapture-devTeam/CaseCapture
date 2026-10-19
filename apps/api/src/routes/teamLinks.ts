import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  TEAM_BYTES_CONTENT_TYPE,
  TEAM_CASE_ID_RE,
  TEAM_ERROR,
  TEAM_LINK_PIN_HEADER,
  TEAM_LINK_TOKEN_HEADER,
  appendTeamEntryBodySchema,
  createTeamLinkBodySchema,
  openTeamCaseQuerySchema,
  type AddTeamBlobResponse,
  type AppendTeamEntryResponse,
  type OpenTeamCaseResponse,
  type TeamLinkResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { getAuth, requireAuth } from '../lib/authMiddleware.js';
import { ApiError, sendError } from '../lib/errors.js';
import { clientIp, createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { createPushDispatcher } from '../services/pushNotify.js';
import { addBlobViaLink, appendViaLink, authenticateLink, createTeamLink, linkGone, openViaLink, readBlobViaLink, readBodyViaLink, readTeamLink, revokeTeamLink, type LinkSession } from '../services/teamLinks.js';
import { parseQuery } from './adminHelpers.js';

/**
 * The "link for another app" (see services/teamLinks.ts and packages/shared/src/teamLink.ts).
 *
 * The dentist's side (signed in, lead only): `POST|GET|DELETE /team-cases/:id/app-link` make, read and stop the case's link.
 * The link's own side (NO sign-in, no cookies): `/public/team-link/:linkId` opens the case, `/body` the sealed copy, `/blobs/:blobId` a sealed picture, `POST /blobs` adds one and
 * `POST /entries` writes one sealed entry. Every one of them carries the edit token and the PIN's proof in the `X-Link-Token` and `X-Link-Pin` HEADERS (never an address, never a body),
 * and every answer, errors included, is `private, no-store`. Nothing of a request may reach a log: these routes answer their own errors and log only the kind of failure.
 */
export function createTeamLinkRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, config, now, storage } = deps;
  const d = { db, storage };
  const push = createPushDispatcher(deps);
  const ipLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 900 });
  const writeLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 240 });
  const uploadLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const leadLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60 });
  const byIp = (name: string) => (c: Context) => `${name}:${clientIp(c)}`;
  const byUser = (name: string) => (c: Context) => `${name}:${getAuth(c).userId}`;

  app.onError((err, c) => {
    if (err instanceof ApiError) return sendError(c, err.status, err.code, err.message, err.fields);
    if (err instanceof HTTPException && err.status === 413) return sendError(c, 413, 'payload_too_large', 'The request body is too large.');
    console.error('[team-link] a request failed:', err instanceof Error ? err.name : 'unknown error');
    return sendError(c, 500, 'internal_error', 'Something went wrong.');
  });
  const noStore = (c: Context, next: () => Promise<void>) => {
    c.header('Cache-Control', 'private, no-store');
    return next();
  };

  // ---------------------------------------------------------------- the dentist's side

  const caseOf = (c: Context): string => {
    const id = c.req.param('id') ?? '';
    if (!TEAM_CASE_ID_RE.test(id)) throw new ApiError(404, TEAM_ERROR.caseGone, 'This shared case is no longer available.');
    return id;
  };
  app.use('/team-cases/:id/app-link', noStore);
  app.use('/team-cases/:id/app-link', requireAuth(config));

  async function parseJson<T>(c: Context, schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; code: string; message: string }> } } }): Promise<T> {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
    }
    const result = schema.safeParse(raw);
    if (!result.success) {
      const fields = result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code === 'unrecognized_keys' ? 'unrecognized_keys' : i.message }));
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', fields);
    }
    return result.data;
  }

  // Make the case's link (lead). The case's older links stop in the same step.
  app.post('/team-cases/:id/app-link', rateLimitMiddleware(leadLimiter, now, byUser('team-link-lead')), async (c) => {
    const id = caseOf(c);
    const body = await parseJson(c, createTeamLinkBodySchema);
    const link = await createTeamLink(d, config, getAuth(c).userId, id, body, now());
    const out: TeamLinkResponse = { link };
    return c.json(out, 201);
  });

  // The case's alive link (lead): null when there is none.
  app.get('/team-cases/:id/app-link', rateLimitMiddleware(leadLimiter, now, byUser('team-link-lead')), async (c) => {
    const out: TeamLinkResponse = { link: await readTeamLink(db, getAuth(c).userId, caseOf(c), now()) };
    return c.json(out);
  });

  // Stop the link (lead). Idempotent.
  app.delete('/team-cases/:id/app-link', rateLimitMiddleware(leadLimiter, now, byUser('team-link-lead')), async (c) => {
    await revokeTeamLink(db, getAuth(c).userId, caseOf(c), now());
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- the link's own side

  app.use('/public/team-link/*', noStore);
  app.use('/public/team-link/*', rateLimitMiddleware(ipLimiter, now, byIp('team-link-ip')));

  const sessionOf = (c: Context): Promise<LinkSession> =>
    authenticateLink(db, config, c.req.param('linkId') ?? '', c.req.header(TEAM_LINK_TOKEN_HEADER), c.req.header(TEAM_LINK_PIN_HEADER), now());
  const isOctetStream = (contentType: string | undefined): boolean => (contentType ?? '').split(';')[0]!.trim().toLowerCase() === TEAM_BYTES_CONTENT_TYPE;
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

  // "Is this link and PIN good?" and the case in one: the case, the roster and one page of entries after `after`.
  app.get('/public/team-link/:linkId', async (c) => {
    const s = await sessionOf(c);
    const { after } = parseQuery(c, openTeamCaseQuerySchema);
    const body: OpenTeamCaseResponse = await openViaLink(db, s, after ?? 0, now());
    return c.json(body);
  });

  app.get('/public/team-link/:linkId/body', async (c) => {
    const s = await sessionOf(c);
    const found = await readBodyViaLink(d, s, now(), revisionsOf(c.req.header('if-none-match')));
    const etag = `"${found.rev}"`;
    if (found.notModified || !found.bytes) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'private, no-store' } });
    return bytesResponse(found.bytes, { ETag: etag });
  });

  app.get('/public/team-link/:linkId/blobs/:blobId', async (c) => {
    const s = await sessionOf(c);
    const blobId = c.req.param('blobId') ?? '';
    if (!TEAM_CASE_ID_RE.test(blobId)) throw linkGone();
    return bytesResponse(await readBlobViaLink(d, s, blobId, now()));
  });

  app.post('/public/team-link/:linkId/blobs', rateLimitMiddleware(uploadLimiter, now, byIp('team-link-upload')), async (c) => {
    const s = await sessionOf(c);
    if (!isOctetStream(c.req.header('content-type'))) throw new ApiError(415, 'unsupported_media_type', 'The bytes must be sent as application/octet-stream.');
    const out: AddTeamBlobResponse = await addBlobViaLink(d, s, new Uint8Array(await c.req.arrayBuffer()), now());
    return c.json(out, 201);
  });

  app.post('/public/team-link/:linkId/entries', rateLimitMiddleware(writeLimiter, now, byIp('team-link-entry')), async (c) => {
    const s = await sessionOf(c);
    const body = await parseJson(c, appendTeamEntryBodySchema);
    const out = await appendViaLink(db, s, body, now());
    push(c, out.push);
    const answer: AppendTeamEntryResponse = out.duplicate ? { seq: out.seq, duplicate: true } : { seq: out.seq };
    return c.json(answer, out.duplicate ? 200 : 201);
  });

  return app;
}
