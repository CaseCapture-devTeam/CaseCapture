import { vi } from 'vitest';
import { AUTH_CALL_HEADER, TEAM_LINK_ERROR, type TeamLinkDto } from '@casecapture/shared';
import type { FakeTeamServer } from '../fakeServer';

/**
 * A stand-in for the routes of the link for another app on top of the in-memory team server, for the screen tests (never imported by the app). VERSION 2:
 *   - the dentist's side `/v1/team-cases/:id/app-link` (make, read, stop: one alive link per case, a new one stops the old);
 *   - the link's own side `/v1/team-link/:linkId...`, which wants the normal access pass and answers the way the real routes do: 401 without a pass, the one 404 `team_link_gone` for a pass of
 *     any account but the link's owner (or a stopped link), and for the owner what the link may do on the case;
 *   - the sign-in cookie's route `/v1/auth/refresh`, which wants the header `X-CC-Auth` and answers a pass for whoever `signIn()` last named (or 401 when nobody is signed in on this "browser").
 * Every request it saw is kept (address, headers, credentials mode) so a test can look at what left the browser.
 */

export interface SeenRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  credentials: RequestCredentials | undefined;
  body: string | null;
}

interface LinkRow {
  id: string;
  teamId: string;
  linkBox: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  revoked: boolean;
}

const passOf = (userId: string): string => `pass-of-${userId}`;

export function emulateLinks(o: { server: FakeTeamServer; leadId: string }) {
  const seen: SeenRequest[] = [];
  const links: LinkRow[] = [];
  /** Who is signed in on this browser (the sign-in cookie), or nobody. */
  let signedIn: string | null = null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fail = (status: number, code: string, fields?: Array<{ path: string; code: string }>) => json({ error: { code, message: code, ...(fields ? { fields } : {}) } }, status);
  const dto = (l: LinkRow): TeamLinkDto => ({ id: l.id, createdAt: l.createdAt, lastUsedAt: l.lastUsedAt, linkBox: l.linkBox });

  /** The sign-in cookie's route. */
  function refresh(url: URL, method: string, headers: Record<string, string>): Response | null {
    if (url.pathname !== '/v1/auth/refresh' || method !== 'POST') return null;
    if (headers[AUTH_CALL_HEADER.toLowerCase()] !== '1') return fail(403, 'forbidden_call');
    if (!signedIn) return fail(401, 'invalid_refresh');
    return json({ user: { id: signedIn, name: 'Dr. Someone', email: 'x@example.com' }, accessToken: passOf(signedIn), licence: 'licence' });
  }

  /** The dentist's side. */
  async function lead(url: URL, method: string, init: RequestInit): Promise<Response | null> {
    const m = /^\/v1\/team-cases\/([^/]+)\/app-link$/.exec(url.pathname);
    if (!m) return null;
    const teamId = m[1]!;
    const alive = () => links.find((l) => l.teamId === teamId && !l.revoked);
    if (method === 'POST') {
      const b = JSON.parse(String(init.body)) as { linkId: string; linkBox?: string };
      if (links.some((l) => l.id === b.linkId)) return fail(409, TEAM_LINK_ERROR.idTaken);
      for (const l of links) if (l.teamId === teamId) l.revoked = true;
      const row: LinkRow = { id: b.linkId, teamId, linkBox: b.linkBox ?? null, createdAt: o.server.clock, lastUsedAt: null, revoked: false };
      links.push(row);
      return json({ link: dto(row) }, 201);
    }
    if (method === 'GET') return json({ link: alive() ? dto(alive()!) : null });
    if (method === 'DELETE') {
      for (const l of links) if (l.teamId === teamId) l.revoked = true;
      return json({ ok: true });
    }
    return null;
  }

  /** The link's own side. */
  async function viaLink(url: URL, method: string, headers: Record<string, string>, init: RequestInit): Promise<Response | null> {
    const m = /^\/v1\/team-link\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (!m) return null;
    const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1];
    if (!bearer) return fail(401, 'unauthorized');
    const row = links.find((l) => l.id === m[1] && !l.revoked);
    // the pass names an account; only the account that made the link may use it
    if (!row || bearer !== passOf(o.leadId)) return fail(404, TEAM_LINK_ERROR.gone);
    row.lastUsedAt = o.server.clock;
    const api = o.server.asLink(o.leadId, row.teamId);
    const rest = m[2] ?? '';
    try {
      if (rest === '' && method === 'GET') return json(await api.open('x', Number(url.searchParams.get('after') ?? 0)));
      if (rest === '/body') {
        const ifNone = Number(/\d+/.exec(headers['if-none-match'] ?? '')?.[0] ?? 0);
        const got = await api.getBody('x', ifNone || undefined);
        if (got.status === 'not_modified') return new Response(null, { status: 304, headers: { ETag: `"${ifNone}"` } });
        return new Response(got.bytes.slice().buffer as ArrayBuffer, { status: 200, headers: { 'Content-Type': 'application/octet-stream', ETag: `"${got.rev}"` } });
      }
      if (rest.startsWith('/blobs/')) return new Response((await api.getBlob('x', rest.slice(7))).slice().buffer as ArrayBuffer, { status: 200 });
      if (rest === '/blobs' && method === 'POST') return json(await api.addBlob('x', new Uint8Array(await (init.body as Blob).arrayBuffer())), 201);
      if (rest === '/entries' && method === 'POST') return json(await api.appendEntry('x', JSON.parse(String(init.body))), 201);
    } catch (e) {
      const err = e as { status?: number; code?: string };
      return fail(err.status ?? 500, err.code ?? 'internal_error');
    }
    return fail(404, 'not_found');
  }

  const handler = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input), 'http://localhost');
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
    const method = init.method ?? 'GET';
    seen.push({ url: `${url.pathname}${url.search}`, method, headers, credentials: init.credentials, body: typeof init.body === 'string' ? init.body : null });
    return refresh(url, method, headers) ?? (await lead(url, method, init)) ?? (await viaLink(url, method, headers, init)) ?? fail(404, 'not_found');
  };
  const fetchStub = vi.fn(handler);
  return {
    fetch: fetchStub,
    seen,
    links,
    /** Who is signed in on the browser that opens the link (a user id), or nobody (null). */
    signIn: (userId: string | null) => {
      signedIn = userId;
    },
    stop: (linkId: string) => {
      const l = links.find((x) => x.id === linkId);
      if (l) l.revoked = true;
    },
    /** Put a link on the server directly (what the dentist's device would have sent). */
    seedLink: (l: { teamId: string; linkId: string; linkBox?: string }) => void links.push({ id: l.linkId, teamId: l.teamId, linkBox: l.linkBox ?? null, createdAt: o.server.clock, lastUsedAt: null, revoked: false }),
    /** The access pass of an account in this stand-in. */
    passOf,
  };
}
