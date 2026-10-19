import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_ENTRIES_PER_DAY, TEAM_LINK_MAX_WRONG_PINS, openTeamCaseResponseSchema, teamLinkDtoSchema } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { DAY, accept, addMember, boxOf, call, ct, ctBytes, entryId, invite, makeLead, rows, seedEntries, startCase, type SharedCase } from '../test/teamHelpers.js';

/**
 * The link for another app: the dentist (lead) makes it, and a browser with the link and the PIN reads the case and writes ticks, comments, plan edits and pictures as a colleague who
 * owns every stage. Nothing here is a real ciphertext: the server never opens one.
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
const sha = (text: string) => createHash('sha256').update(text).digest('base64url');

interface Link {
  id: string;
  token: string;
  proof: string;
  box: string;
}
const newLink = (): Link => ({ id: b64(12).padEnd(16, 'A').slice(0, 16), token: b64(32), proof: b64(32), box: boxOf() });
const lead = (c: SharedCase, path: string, method: string, body?: unknown, user: TestUser | null = c.lead) => call(ctx, user?.token ?? null, method, `/v1/team-cases/${c.id}/app-link${path}`, body);
const make = (c: SharedCase, l: Link = newLink(), box: string | null = l.box) =>
  lead(c, '', 'POST', { linkId: l.id, tokenHash: sha(l.token), pinProof: l.proof, ...(box ? { linkBox: box } : {}) });
const headers = (l: Link, over: { token?: string | null; proof?: string | null } = {}): Record<string, string> => ({
  ...(over.token === null ? {} : { 'X-Link-Token': over.token ?? l.token }),
  ...(over.proof === null ? {} : { 'X-Link-Pin': over.proof ?? l.proof }),
});
const via = (l: Link, path = '', method = 'GET', body?: unknown, over: { token?: string | null; proof?: string | null } = {}) =>
  call(ctx, null, method, `/v1/public/team-link/${l.id}${path}`, body, headers(l, over));
const errorOf = async (res: Response) => (await json(res)).error as { code: string; fields?: { path: string; code: string }[] };
const linkRows = () => rows<Record<string, unknown>>(ctx, sql`select * from team_links order by created_at, id`);

async function started(): Promise<{ c: SharedCase; l: Link }> {
  const c = await startCase(ctx);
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
    expect(teamLinkDtoSchema.parse(link)).toEqual({ id: l.id, createdAt: ctx.now(), lastUsedAt: null, lockedAt: null, wrongPins: 0, linkBox: l.box });
    const [row] = await linkRows();
    expect(row).toMatchObject({ id: l.id, team_case_id: c.id, lead_id: c.lead.id, token_hash: sha(l.token), link_box: l.box, wrong_pins: 0, revoked_at: null });
    // The proof is stored only keyed (not the proof itself), and the token and the PIN's proof are in no column.
    expect(row!.pin_hash).not.toBe(l.proof);
    expect(String(row!.pin_hash)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const everything = JSON.stringify(await linkRows());
    expect(everything).not.toContain(l.token);
    expect(everything).not.toContain(l.proof);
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
    const member = await addMember(ctx, c);
    const stranger = await makeUser(ctx);
    const l = newLink();
    expect((await make(c, l)).status).toBe(201);
    for (const who of [member, stranger]) {
      expect((await lead(c, '', 'POST', { linkId: newLink().id, tokenHash: sha('x'), pinProof: b64(32) }, who)).status).toBe(404);
      expect((await lead(c, '', 'GET', undefined, who)).status).toBe(200);
      expect((await json(await lead(c, '', 'GET', undefined, who))).link).toBeNull();
      await lead(c, '', 'DELETE', undefined, who);
    }
    expect((await via(l)).status).toBe(200); // a colleague's DELETE changed nothing
    expect((await lead(c, '', 'POST', undefined, null)).status).toBe(401);
    const bad = [{}, { linkId: 'short', tokenHash: sha('t'), pinProof: b64(32) }, { linkId: newLink().id, tokenHash: 'x', pinProof: b64(32) }, { linkId: newLink().id, tokenHash: sha('t'), pinProof: b64(32), extra: 1 }, { linkId: newLink().id, tokenHash: sha('t'), pinProof: b64(32), linkBox: 'nope' }];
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
    const again = await call(ctx, null, 'GET', `/v1/public/team-link/${l.id}/body`, undefined, { ...headers(l), 'If-None-Match': `"${c.rev}"` });
    expect(again.status).toBe(304);
    const blob = ctBytes(120);
    const up = await call(ctx, null, 'POST', `/v1/public/team-link/${l.id}/blobs`, blob, headers(l));
    expect(up.status).toBe(201);
    const blobId = (await json(up)).id as string;
    const down = await via(l, `/blobs/${blobId}`);
    expect(down.status).toBe(200);
    expect([...new Uint8Array(await down.arrayBuffer())]).toEqual([...blob]);
    expect((await via(l, '/blobs/not-an-id')).status).toBe(404);
    expect((await call(ctx, null, 'POST', `/v1/public/team-link/${l.id}/blobs`, { not: 'bytes' }, headers(l))).status).toBe(415);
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

describe('the token and the PIN', () => {
  it('without the token or the PIN\'s proof, or with a wrong token, it is the same 404 or a counted wrong PIN', async () => {
    const { l } = await started();
    expect((await errorOf(await via(l, '', 'GET', undefined, { token: null }))).code).toBe('team_link_gone');
    expect((await errorOf(await via(l, '', 'GET', undefined, { token: b64(32) }))).code).toBe('team_link_gone');
    expect((await errorOf(await via(l, '', 'GET', undefined, { token: 'short' }))).code).toBe('team_link_gone');
    // a wrong token never counts against the real link
    expect(Number((await linkRows())[0]!.wrong_pins)).toBe(0);
    // a missing proof counts as a wrong one
    const missing = await via(l, '', 'GET', undefined, { proof: null });
    expect(missing.status).toBe(401);
    expect(Number((await linkRows())[0]!.wrong_pins)).toBe(1);
    // unknown link id
    expect((await call(ctx, null, 'GET', `/v1/public/team-link/${newLink().id}`, undefined, headers(l))).status).toBe(404);
    expect((await call(ctx, null, 'GET', '/v1/public/team-link/short', undefined, headers(l))).status).toBe(404);
  });

  it('a wrong PIN counts, says how many tries are left, and five wrong ones lock the link for good - even for the right PIN', async () => {
    const { c, l } = await started();
    const left: string[] = [];
    for (let i = 1; i < TEAM_LINK_MAX_WRONG_PINS; i++) {
      const res = await via(l, '', 'GET', undefined, { proof: b64(32) });
      expect(res.status).toBe(401);
      const e = await errorOf(res);
      expect(e.code).toBe('team_link_pin');
      left.push(e.fields![0]!.code);
    }
    expect(left).toEqual(['4', '3', '2', '1']);
    const fifth = await via(l, '', 'GET', undefined, { proof: b64(32) });
    expect(fifth.status).toBe(423);
    expect((await errorOf(fifth)).code).toBe('team_link_locked');
    expect((await via(l)).status).toBe(423);
    expect((await via(l, '/body')).status).toBe(423);
    expect((await via(l, '/entries', 'POST', { id: entryId(), kind: 'comment', data: ct() })).status).toBe(423);
    const [row] = await linkRows();
    expect(row).toMatchObject({ wrong_pins: 5, locked_at: ctx.now() });
    // the lead sees it is locked, and a NEW link works while the old one stays dead
    const dto = (await json(await lead(c, '', 'GET'))).link;
    expect(dto).toMatchObject({ id: l.id, wrongPins: 5, lockedAt: ctx.now() });
    const next = newLink();
    expect((await make(c, next)).status).toBe(201);
    expect((await via(next)).status).toBe(200);
    expect((await via(l)).status).toBe(404);
  });

  it('a right PIN clears the count, so a few typos over time never lock the link', async () => {
    const { l } = await started();
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 3; i++) expect((await via(l, '', 'GET', undefined, { proof: b64(32) })).status).toBe(401);
      expect((await via(l)).status).toBe(200);
      expect(Number((await linkRows())[0]!.wrong_pins)).toBe(0);
    }
  });

  it('many guesses at once cannot get past the fifth wrong one', async () => {
    const { l } = await started();
    const guesses = await Promise.all(Array.from({ length: 25 }, () => via(l, '', 'GET', undefined, { proof: b64(32) })));
    expect(guesses.filter((r) => r.status === 401)).toHaveLength(4);
    expect(guesses.filter((r) => r.status === 423).length).toBe(21);
    expect((await via(l)).status).toBe(423);
  });

  it('a link that is used keeps its case alive (the 180 quiet days start again, once a day), a wrong PIN does not', async () => {
    const { c, l } = await started();
    const activeAt = async () => Number((await rows<{ active_at: number }>(ctx, sql`select active_at from team_cases where id = ${c.id}`))[0]!.active_at);
    const first = await activeAt();
    ctx.advance(100 * DAY);
    expect((await via(l, '', 'GET', undefined, { proof: b64(32) })).status).toBe(401);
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

  it('keeps no token, PIN proof or box in any log line or error', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { l } = await started();
    await via(l);
    await via(l, '', 'GET', undefined, { proof: b64(32) });
    await via(l, '/entries', 'POST', { id: entryId(), kind: 'decision', data: ct() });
    const out = JSON.stringify([...log.mock.calls, ...err.mock.calls]);
    expect(out).toContain('/v1/public/team-link/');
    expect(out).not.toContain(l.token);
    expect(out).not.toContain(l.proof);
    expect(out).not.toContain(l.box);
  });

  it('is not reachable with a colleague\'s sign-in instead (the link\'s side ignores logins) and a colleague\'s invite does not open a link', async () => {
    const { c, l } = await started();
    const member = await addMember(ctx, c);
    const res = await call(ctx, member.token, 'GET', `/v1/public/team-link/${l.id}`);
    expect(res.status).toBe(404);
    const other = await makeLead(ctx);
    expect((await accept(ctx, other.user, await invite(ctx, c))).status).toBe(200);
  });
});
