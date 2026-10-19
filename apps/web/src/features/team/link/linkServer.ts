import { vi } from 'vitest';
import { TEAM_LINK_ERROR, TEAM_LINK_MAX_WRONG_PINS, type TeamLinkDto } from '@casecapture/shared';
import type { FakeTeamServer } from '../fakeServer';
import { tokenHash } from './crypto';

/**
 * A stand-in for the routes of the link for another app on top of the in-memory team server, for the screen tests (never imported by the app):
 *   - the dentist's side `/v1/team-cases/:id/app-link` (make, read, stop: one alive link per case, a new one stops the old);
 *   - the link's own side `/v1/public/team-link/:linkId...`, which checks the edit token and the PIN's proof from the headers the way the real routes do - the same answers (404 gone,
 *     401 with the tries left, 423 after five wrong proofs) - and then does what the link may do on the case.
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
  tokenHash: string;
  pinProof: string;
  linkBox: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  wrong: number;
  lockedAt: number | null;
  revoked: boolean;
}

export function emulateLinks(o: { server: FakeTeamServer; leadId: string }) {
  const seen: SeenRequest[] = [];
  const links: LinkRow[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fail = (status: number, code: string, fields?: Array<{ path: string; code: string }>) => json({ error: { code, message: code, ...(fields ? { fields } : {}) } }, status);
  const dto = (l: LinkRow): TeamLinkDto => ({ id: l.id, createdAt: l.createdAt, lastUsedAt: l.lastUsedAt, lockedAt: l.lockedAt, wrongPins: l.wrong, linkBox: l.linkBox });

  /** The dentist's side. */
  async function lead(url: URL, method: string, init: RequestInit): Promise<Response | null> {
    const m = /^\/v1\/team-cases\/([^/]+)\/app-link$/.exec(url.pathname);
    if (!m) return null;
    const teamId = m[1]!;
    const alive = () => links.find((l) => l.teamId === teamId && !l.revoked);
    if (method === 'POST') {
      const b = JSON.parse(String(init.body)) as { linkId: string; tokenHash: string; pinProof: string; linkBox?: string };
      if (links.some((l) => l.id === b.linkId)) return fail(409, TEAM_LINK_ERROR.idTaken);
      for (const l of links) if (l.teamId === teamId) l.revoked = true;
      const row: LinkRow = { id: b.linkId, teamId, tokenHash: b.tokenHash, pinProof: b.pinProof, linkBox: b.linkBox ?? null, createdAt: o.server.clock, lastUsedAt: null, wrong: 0, lockedAt: null, revoked: false };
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
    const m = /^\/v1\/public\/team-link\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (!m) return null;
    const row = links.find((l) => l.id === m[1] && !l.revoked);
    if (!row || !headers['x-link-token'] || (await tokenHash(headers['x-link-token'])) !== row.tokenHash) return fail(404, TEAM_LINK_ERROR.gone);
    if (row.lockedAt !== null) return fail(423, TEAM_LINK_ERROR.locked);
    if (headers['x-link-pin'] !== row.pinProof) {
      row.wrong += 1;
      if (row.wrong >= TEAM_LINK_MAX_WRONG_PINS) {
        row.lockedAt = o.server.clock;
        return fail(423, TEAM_LINK_ERROR.locked);
      }
      return fail(401, TEAM_LINK_ERROR.pin, [{ path: 'triesLeft', code: String(TEAM_LINK_MAX_WRONG_PINS - row.wrong) }]);
    }
    row.wrong = 0;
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
    return (await lead(url, method, init)) ?? (await viaLink(url, method, headers, init)) ?? fail(404, 'not_found');
  };
  const fetchStub = vi.fn(handler);
  return {
    fetch: fetchStub,
    seen,
    links,
    /** Put a link on the server directly (what the dentist's device would have sent). */
    seedLink: async (l: { teamId: string; linkId: string; token: string; proof: string }) =>
      void links.push({ id: l.linkId, teamId: l.teamId, tokenHash: await tokenHash(l.token), pinProof: l.proof, linkBox: null, createdAt: o.server.clock, lastUsedAt: null, wrong: 0, lockedAt: null, revoked: false }),
    stop: (linkId: string) => {
      const l = links.find((x) => x.id === linkId);
      if (l) l.revoked = true;
    },
  };
}
