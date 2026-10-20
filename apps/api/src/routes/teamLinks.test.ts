import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_ENTRIES_PER_DAY, openTeamCaseResponseSchema, teamLinkDtoSchema } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { signAccessToken } from '../lib/tokens.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { DAY, accept, addMember, boxOf, call, ct, ctBytes, entryId, invite, makeLead, rows, seedEntries, startCase, type SharedCase } from '../test/teamHelpers.js';

/**
 * The link for another app, version 2: the dentist (lead) makes it, and ONLY a device signed in to the same account reads the case through it and writes ticks, comments, plan edits and
 * pictures as a colleague who owns every stage. Another account, or no sign-in, gets nothing. Nothing here is a real ciphertext: the server never opens one.
 */
const meter: D1Meter = { calls: 0 };
let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

const b64 = (n: number) => randomBytes(n).toString('base64url');

interface Link {
  id: string;
  box: string;
}
const newLink = (): Link => ({ id: b64(12).padEnd(16, 'A').slice(0, 16), box: boxOf() });
const lead = (c: SharedCase, path: string, method: string, body?: unknown, user: TestUser | null = c.lead) => call(ctx, user?.token ?? null, method, `/v1/team-cases/${c.id}/app-link${path}`, body);
const make = (c: SharedCase, l: Link = newLink(), box: string | null = l.box) => lead(c, '', 'POST', { linkId: l.id, ...(box ? { linkBox: box } : {}) });
/** A call on the link's own side, signed in as `user` (default: the case's dentist when given a case; pass null for no sign-in at all). */
const via = (l: Link, path = '', method = 'GET', body?: unknown, user: TestUser | null = owner, extra: Record<string, string> = {}) =>
  call(ctx, user?.token ?? null, method, `/v1/team-link/${l.id}${path}`, body, extra);
const errorOf = async (res: Response) => (await json(res)).error as { code: string; fields?: { path: string; code: string }[] };
const linkRows = () => rows<Record<string, unknown>>(ctx, sql`select * from team_links order by created_at, id`);
/** The dentist who made the link in `started()`. */
let owner: TestUser;

async function started(): Promise<{ c: SharedCase; l: Link }> {
  const c = await startCase(ctx);
  owner = c.lead;
  const l = newLink();
  expect((await make(c, l)).status).toBe(201);
  return { c, l };
}

describe('the lead makes, reads and stops the link', () => {
  it('makes it (201), stores only hashes and the locked box, and reads it back with the box', async () => {
    const c = await startCase(ctx);
    const l = newLink();
    const res = await make(c, l);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { link } = await json(res);
    expect(teamLinkDtoSchema.parse(link)).toEqual({ id: l.id, createdAt: ctx.now(), lastUsedAt: null, linkBox: l.box });
    const [row] = await linkRows();
    // Version 2 keeps no token and no PIN: the two old columns stay empty.
    expect(row).toMatchObject({ id: l.id, team_case_id: c.id, lead_id: c.lead.id, token_hash: '', pin_hash: '', link_box: l.box, wrong_pins: 0, revoked_at: null });
    const got = await lead(c, '', 'GET');
    expect((await json(got)).link).toEqual(link);
  });

  it('a new link stops the old one at once (one alive link per case), and Stop kills the current one', async () => {
    const { c, l } = await started();
    expect((await via(l)).status).toBe(200);
    const next = newLink();
    expect((await make(c, next)).status).toBe(201);
    expect((await via(l)).status).toBe(404);
    expect((await errorOf(await via(l))).code).toBe('team_link_gone');
    expect((await via(next)).status).toBe(200);
    expect((await linkRows()).filter((r) => r.revoked_at === null)).toHaveLength(1);
    expect((await json(await lead(c, '', 'GET'))).link.id).toBe(next.id);
    expect((await lead(c, '', 'DELETE')).status).toBe(200);
    expect((await via(next)).status).toBe(404);
    expect((await json(await lead(c, '', 'GET'))).link).toBeNull();
    // Idempotent
    expect((await lead(c, '', 'DELETE')).status).toBe(200);
  });

  it('is for the lead of a live case only, and wants the exact contract', async () => {
    const c = await startCase(ctx);
    owner = c.lead;
    const member = await addMember(ctx, c);
    const stranger = await makeUser(ctx);
    const l = newLink();
    expect((await make(c, l)).status).toBe(201);
    for (const who of [member, stranger]) {
      expect((await lead(c, '', 'POST', { linkId: newLink().id }, who)).status).toBe(404);
      expect((await lead(c, '', 'GET', undefined, who)).status).toBe(200);
      expect((await json(await lead(c, '', 'GET', undefined, who))).link).toBeNull();
      await lead(c, '', 'DELETE', undefined, who);
    }
    expect((await via(l)).status).toBe(200); // a colleague's DELETE changed nothing
    expect((await lead(c, '', 'POST', undefined, null)).status).toBe(401);
    // (the PIN and the token of version 1 are no longer part of the contract: sending them is a mistake)
    const bad = [{}, { linkId: 'short' }, { linkId: newLink().id, extra: 1 }, { linkId: newLink().id, tokenHash: b64(32), pinProof: b64(32) }, { linkId: newLink().id, linkBox: 'nope' }];
    for (const body of bad) expect((await lead(c, '', 'POST', body)).status).toBe(422);
    expect((await call(ctx, c.lead.token, 'POST', '/v1/team-cases/not-an-id/app-link', {})).status).toBe(404);
    expect((await linkRows())).toHaveLength(1);
    // a taken link id is a 409 and the alive link stays
    const again = newLink();
    expect((await make(c, { ...again, id: l.id })).status).toBe(409);
    expect((await via(l)).status).toBe(200);
  });

  it('dies with its case (stopped sharing, or expired)', async () => {
    const { c, l } = await started();
    expect((await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`)).status).toBe(200);
    expect((await via(l)).status).toBe(404);
    expect(await linkRows()).toHaveLength(0);
    const second = await started();
    ctx.advance(181 * DAY);
    expect((await via(second.l)).status).toBe(404);
  });
});

describe('the link opens the case', () => {
  it('answers like a contributor: the case, the roster and the entries - and none of the lead-only parts or boxes', async () => {
    const { c, l } = await started();
    await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind: 'comment', data: ct() });
    const res = await via(l);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = openTeamCaseResponseSchema.parse(await json(res));
    expect(body.role).toBe('contributor');
    expect(body.case).toMatchObject({ id: c.id, role: 'contributor', leadId: c.lead.id });
    expect(body.case.box).toBeUndefined();
    expect(body.case.accountBox).toBeUndefined();
    expect(body.entries).toHaveLength(1);
    expect(body.members[0]).toMatchObject({ userId: c.lead.id, role: 'lead' });
    for (const lone of ['blobs', 'invites', 'suggestions', 'emailInvites', 'needsBoxes', 'mySuggestions']) expect(body).not.toHaveProperty(lone);
    // after= works
    const after = await json(await via(l, `?after=${body.entries[0]!.seq}`));
    expect(after.entries).toEqual([]);
  });

  it('serves the sealed body (304 when unchanged) and a sealed picture', async () => {
    const { c, l } = await started();
    const res = await via(l, '/body');
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).toBe(`"${c.rev}"`);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const again = await via(l, '/body', 'GET', undefined, owner, { 'If-None-Match': `"${c.rev}"` });
    expect(again.status).toBe(304);
    const blob = ctBytes(120);
    const up = await call(ctx, owner.token, 'POST', `/v1/team-link/${l.id}/blobs`, blob);
    expect(up.status).toBe(201);
    const blobId = (await json(up)).id as string;
    const down = await via(l, `/blobs/${blobId}`);
    expect(down.status).toBe(200);
    expect([...new Uint8Array(await down.arrayBuffer())]).toEqual([...blob]);
    expect((await via(l, '/blobs/not-an-id')).status).toBe(404);
    expect((await call(ctx, owner.token, 'POST', `/v1/team-link/${l.id}/blobs`, { not: 'bytes' })).status).toBe(415);
  });

  it('costs two database calls (the check, then the read)', async () => {
    const { l } = await started();
    meter.calls = 0;
    expect((await via(l)).status).toBe(200);
    expect(meter.calls).toBe(2);
  });
});

describe('the link writes', () => {
  it('writes ticks, comments, plan edits and pictures under the lead (a colleague sees them as the lead\'s rows); never a decision or a tooth chart', async () => {
    const { c, l } = await started();
    const member = await addMember(ctx, c);
    for (const kind of ['step', 'comment', 'proposal', 'photo']) {
      const res = await via(l, '/entries', 'POST', { id: entryId(), kind, data: ct() });
      expect(res.status).toBe(201);
    }
    for (const kind of ['decision', 'chart']) {
      const res = await via(l, '/entries', 'POST', { id: entryId(), kind, data: ct() });
      expect(res.status).toBe(403);
      expect((await errorOf(res)).code).toBe('team_kind_forbidden');
    }
    expect((await via(l, '/entries', 'POST', { id: entryId(), kind: 'nonsense', data: ct() })).status).toBe(422);
    const stored = await rows<{ author_id: string; kind: string }>(ctx, sql`select author_id, kind from team_entries order by seq`);
    expect(stored.map((r) => r.kind)).toEqual(['step', 'comment', 'proposal', 'photo']);
    expect(new Set(stored.map((r) => r.author_id))).toEqual(new Set([c.lead.id]));
    // a colleague reads them in the case
    const seen = await json(await call(ctx, member.token, 'GET', `/v1/team-cases/${c.id}`));
    expect(seen.entries).toHaveLength(4);
    // a retry of the same entry id is answered, not written twice; mentions are ignored
    const id = entryId();
    const first = await via(l, '/entries', 'POST', { id, kind: 'comment', data: ct(), mentions: [member.id] });
    expect(first.status).toBe(201);
    const retry = await via(l, '/entries', 'POST', { id, kind: 'comment', data: ct() });
    expect(retry.status).toBe(200);
    expect((await json(retry)).duplicate).toBe(true);
    const notices = await rows<{ type: string }>(ctx, sql`select type from notifications where user_id = ${member.id} and type = 'shared_mention'`);
    expect(notices).toHaveLength(0);
  });

  it('is limited by the lead\'s own caps (300 entries in a rolling day)', async () => {
    const { c, l } = await started();
    await seedEntries(ctx, c.id, c.lead.id, TEAM_ENTRIES_PER_DAY, ctx.now());
    const res = await via(l, '/entries', 'POST', { id: entryId(), kind: 'comment', data: ct() });
    expect(res.status).toBe(429);
    expect((await errorOf(res)).code).toBe('team_entry_limit');
  });
});


describe('only the dentist who made the link, signed in', () => {
  it('without a sign-in every route of the link answers 401 and nothing is read or written', async () => {
    const { l } = await started();
    for (const [path, method, body] of [
      ['', 'GET', undefined],
      ['/body', 'GET', undefined],
      ['/blobs/abcdefghijklmnop', 'GET', undefined],
      ['/blobs', 'POST', ctBytes(50)],
      ['/entries', 'POST', { id: entryId(), kind: 'comment', data: ct() }],
    ] as const) {
      const res = await via(l, path, method, body, null);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    expect(await rows(ctx, sql`select * from team_entries`)).toHaveLength(0);
    // a bad token is as good as none
    const bad = await call(ctx, 'not.a.token', 'GET', `/v1/team-link/${l.id}`);
    expect(bad.status).toBe(401);
  });

  it('another account - a colleague on the case, or a stranger - gets the same 404 as for a link that never was, on every route', async () => {
    const { c, l } = await started();
    const member = await addMember(ctx, c);
    const stranger = await makeUser(ctx);
    for (const who of [member, stranger]) {
      for (const [path, method, body] of [
        ['', 'GET', undefined],
        ['/body', 'GET', undefined],
        ['/blobs/abcdefghijklmnop', 'GET', undefined],
        ['/blobs', 'POST', ctBytes(50)],
        ['/entries', 'POST', { id: entryId(), kind: 'comment', data: ct() }],
      ] as const) {
        const res = await via(l, path, method, body, who);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect((await errorOf(res)).code).toBe('team_link_gone');
      }
    }
    // the same answer for an id that does not exist
    const nobody = await via(newLink(), '', 'GET', undefined, stranger);
    expect(nobody.status).toBe(404);
    expect((await errorOf(nobody)).code).toBe('team_link_gone');
    expect(await rows(ctx, sql`select * from team_entries`)).toHaveLength(0);
    expect(Number((await linkRows())[0]!.last_used_at ?? 0)).toBe(0);
    // the owner is unaffected, and an id that is not a link id is a 404 too
    expect((await via(l)).status).toBe(200);
    expect((await call(ctx, owner.token, 'GET', '/v1/team-link/short')).status).toBe(404);
  });

  it('works on every device of the owner: any access token of the same account opens it, and no token, PIN or key of the link exists', async () => {
    const { l } = await started();
    // a second device signs in on its own and holds its own access token
    const token2 = await signAccessToken(ctx.config, { sub: owner.id, role: 'user' }, Date.now() + 1000);
    expect(token2).not.toBe(owner.token);
    expect((await call(ctx, token2, 'GET', `/v1/team-link/${l.id}`)).status).toBe(200);
    expect(await linkRows()).toMatchObject([{ token_hash: '', pin_hash: '' }]);
  });

  it('a suspended account loses the link at once', async () => {
    const { l } = await started();
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${owner.id}`);
    expect((await via(l)).status).toBe(404);
  });

  it('a stopped link, or a new link, kills the old one for its owner too', async () => {
    const { c, l } = await started();
    expect((await via(l)).status).toBe(200);
    expect((await lead(c, '', 'DELETE')).status).toBe(200);
    expect((await via(l)).status).toBe(404);
  });

  it('a link that is used keeps its case alive (the 180 quiet days start again, once a day)', async () => {
    const { c, l } = await started();
    const activeAt = async () => Number((await rows<{ active_at: number }>(ctx, sql`select active_at from team_cases where id = ${c.id}`))[0]!.active_at);
    const first = await activeAt();
    ctx.advance(100 * DAY);
    expect((await via(l, '', 'GET', undefined, null)).status).toBe(401);
    expect(await activeAt()).toBe(first);
    expect((await via(l)).status).toBe(200);
    expect(await activeAt()).toBe(ctx.now());
    // another 100 days: the case is 200 days old, but the link kept it alive
    ctx.advance(100 * DAY);
    expect((await via(l)).status).toBe(200);
    // used twice in the same day: the clock moves once
    const at = await activeAt();
    ctx.advance(60_000);
    expect((await via(l)).status).toBe(200);
    expect(await activeAt()).toBe(at);
  });

  it('refreshes "last used" at most every ten minutes', async () => {
    const { l } = await started();
    await via(l);
    const first = (await linkRows())[0]!.last_used_at;
    expect(first).toBe(ctx.now());
    ctx.advance(5 * 60_000);
    await via(l);
    expect((await linkRows())[0]!.last_used_at).toBe(first);
    ctx.advance(6 * 60_000);
    await via(l);
    expect((await linkRows())[0]!.last_used_at).toBe(ctx.now());
  });

  it('keeps no box or key in any log line or error', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { l } = await started();
    await via(l);
    await via(l, '', 'GET', undefined, null);
    await via(l, '/entries', 'POST', { id: entryId(), kind: 'decision', data: ct() });
    const out = JSON.stringify([...log.mock.calls, ...err.mock.calls]);
    expect(out).toContain('/v1/team-link/');
    expect(out).not.toContain(l.box);
  });
});
