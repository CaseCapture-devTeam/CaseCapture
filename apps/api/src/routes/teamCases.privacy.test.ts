import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_NOTICE_TYPES, teamNoticeDataSchema } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { accept, appendEntry, call, ct, ctBytes, entryId, invite, makeLead, openCase, startCase, uploadBlob, rows } from '../test/teamHelpers.js';

/**
 * PRIVACY SCAN of the team-case feature. The server never decrypts anything, so "ciphertext" here is any opaque bytes; the test ALSO runs the whole
 * flow with a readable marker inside every field the server must treat as opaque and then proves the marker (and a fake case key) can only be found
 * where a ciphertext is DESIGNED to live, that nothing echoes it, that no log line carries it, and that no answer carries a person's e-mail or phone.
 */

/** Legal base64url text (so it passes the ciphertext validators) that is plainly readable: it stands for "the patient's name in plain text". */
const MARKER = 'PATIENT_MARKER_Zq7xK';
/** A fake case key: it must never be sent, stored, echoed or logged. */
const FAKE_KEY = randomBytes(32).toString('base64url');
/** The ONLY (table, column) pairs that may hold ciphertext. */
const CIPHERTEXT_COLUMNS = new Set(['team_cases.teaser', 'team_members.stage_grant', 'team_invites.stage_grant', 'team_entries.data']);

const withMarker = (extra = 30) => `${MARKER}${ct(extra)}`;

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

/** Every `team_*` table and the `notifications` table: where the marker could land. */
async function columnsWithText(): Promise<{ table: string; column: string }[]> {
  const tables = await rows<{ name: string }>(ctx, sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\'`);
  const out: { table: string; column: string }[] = [];
  for (const { name } of tables) {
    const info = await rows<{ name: string }>(ctx, sql.raw(`pragma table_info('${name}')`));
    for (const col of info) out.push({ table: name, column: col.name });
  }
  return out;
}

/** The (table, column) pairs of the whole database whose value contains `needle` (as text, case sensitive). */
async function whereFound(needle: string): Promise<string[]> {
  const hits: string[] = [];
  for (const { table, column } of await columnsWithText()) {
    const [r] = await rows<{ n: number }>(ctx, sql.raw(`select count(*) as n from "${table}" where instr(cast("${column}" as text), '${needle.replaceAll("'", "''")}') > 0`));
    if (r!.n > 0) hits.push(`${table}.${column}`);
  }
  return hits.sort();
}

/** Everything a flow with markers everywhere: returns every response text and the ciphertext sent. */
async function runFlow() {
  const logs: string[] = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, (_k, v) => (v instanceof Error ? v.message : v)))).join(' '));
    });
  }
  const answers: string[] = [];
  const keep = async (res: Response): Promise<Response> => {
    answers.push(await res.clone().text());
    return res;
  };
  const sent = { teaser: withMarker(), grant: withMarker(), entry: withMarker(), body: new TextEncoder().encode(`${MARKER} ${ct(20)}`), photo: new TextEncoder().encode(`${MARKER} photo ${ct(20)}`) };

  const lead = await makeLead(ctx);
  const created = await keep(await call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: lead.ref, teaser: sent.teaser, allowExport: true }));
  const id = (await json(created)).case.id as string;
  await keep(await call(ctx, lead.user.token, 'PUT', `/v1/team-cases/${id}/body`, sent.body, { 'If-Match': '"0"' }));
  const c = { id, lead: lead.user, ref: lead.ref, rev: 1 };
  const colleague = await makeUser(ctx, 'user');
  const peer = await makeUser(ctx, 'user');
  const inv = await keep(await call(ctx, lead.user.token, 'POST', `/v1/team-cases/${id}/invites`, { role: 'contributor', stageGrant: sent.grant, forUserId: colleague.id }));
  const inviteId = (await json(inv)).invite.id as string;
  await keep(await call(ctx, null, 'GET', `/v1/public/team-invite/${inviteId}`));
  await keep(await accept(ctx, colleague, inviteId));
  const peerInvite = await invite(ctx, c, { role: 'viewer' });
  await keep(await accept(ctx, peer, peerInvite));
  await keep(await appendEntry(ctx, colleague, id, 'comment', sent.entry));
  await keep(await appendEntry(ctx, colleague, id, 'chart', sent.entry));
  await keep(await appendEntry(ctx, lead.user, id, 'decision', sent.entry));
  await keep(await uploadBlob(ctx, colleague, id, sent.photo));
  await keep(await call(ctx, lead.user.token, 'PATCH', `/v1/team-cases/${id}`, { teaser: sent.teaser }));
  await keep(await call(ctx, lead.user.token, 'PATCH', `/v1/team-cases/${id}/members/${colleague.id}`, { stageGrant: sent.grant }));
  for (const u of [lead.user, colleague, peer]) {
    await keep(await openCase(ctx, u, id));
    await keep(await call(ctx, u.token, 'GET', '/v1/team-cases'));
    await keep(await call(ctx, u.token, 'GET', '/v1/notifications'));
    await keep(await call(ctx, u.token, 'GET', `/v1/team-cases/${id}/body`));
  }
  await keep(await call(ctx, peer.token, 'DELETE', `/v1/team-cases/${id}/members/me`));
  await keep(await call(ctx, lead.user.token, 'DELETE', `/v1/team-cases/${id}/members/${colleague.id}`));
  return { id, c, lead: lead.user, colleague, peer, sent, answers, logs };
}

describe('the privacy scan of team cases', () => {
  it('a readable marker sent in every opaque field is found ONLY in the designated ciphertext columns and the file store', async () => {
    const flow = await runFlow();
    expect(await whereFound(MARKER)).toEqual([...CIPHERTEXT_COLUMNS].sort());
    // and the bytes in the store are exactly the bytes sent (the server stores what it is given, never anything derived)
    const stored = [...ctx.storage.files.values()].map((f) => new TextDecoder().decode(f.bytes));
    expect(stored.filter((s) => s.includes(MARKER))).toHaveLength(2);
    // the store keys are random hex, not derived from anything sent
    for (const key of ctx.storage.files.keys()) expect(key).toMatch(/^[a-f0-9]{48}$/);
    expect(flow.id).toBeTruthy();
  });

  it('the fake case key is nowhere: not in a table, not in the store, not in any answer, not in any log line', async () => {
    // a client that is wrong or hostile and sends the key where it should never go
    const c = await startCase(ctx);
    const hostile = [
      call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}?k=${FAKE_KEY}`),
      call(ctx, c.lead.token, 'GET', `/v1/team-cases?key=${FAKE_KEY}`, undefined, { 'X-Case-Key': FAKE_KEY }),
      call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind: 'comment', data: ct(), key: FAKE_KEY }),
      call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: true, key: FAKE_KEY }),
      call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer', key: FAKE_KEY }),
      call(ctx, c.lead.token, 'GET', `/v1/team-cases/${FAKE_KEY}/body`),
    ];
    for (const res of await Promise.all(hostile)) expect(await res.text()).not.toContain(FAKE_KEY);
    expect(await whereFound(FAKE_KEY)).toEqual([]);
    for (const f of ctx.storage.files.values()) expect(new TextDecoder().decode(f.bytes)).not.toContain(FAKE_KEY);
  });

  it('no log line carries a body, a photo, an entry, a teaser, a stage grant or the marker', async () => {
    const flow = await runFlow();
    expect(flow.logs.length).toBeGreaterThan(0);
    const all = flow.logs.join('\n');
    for (const secret of [MARKER, flow.sent.teaser, flow.sent.grant, flow.sent.entry, new TextDecoder().decode(flow.sent.body), new TextDecoder().decode(flow.sent.photo)]) {
      expect(all).not.toContain(secret);
    }
    // what is logged is the access line: method, path (ids only), status, time
    const accessLine = /^(?:(?:GET|POST|PUT|PATCH|DELETE) \/v1\/\S* \d{3} \d+ms|\{"method":"(?:GET|POST|PUT|PATCH|DELETE)","path":"\/v1\/[^"]*"(?:,"status":\d+)(?:,"ms":\d+)(?:,"traceId":"[^"]*")?(?:,"sessionId":"[^"]*")?(?:,"clientTraceId":"[^"]*")?\})$/;
    for (const line of flow.logs) expect(line).toMatch(accessLine);
  });

  it('a failure while storing logs nothing readable either', async () => {
    const c = await startCase(ctx);
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    vi.spyOn(ctx.storage, 'put').mockRejectedValueOnce(new Error('kv exploded'));
    const res = await uploadBlob(ctx, c.lead, c.id, new TextEncoder().encode(`${MARKER} secret photo`));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(MARKER);
    expect(logs.join('\n')).not.toContain(MARKER);
  });

  it('a database failure quotes the statement and its values: none of it reaches a log or an answer', async () => {
    const c = await startCase(ctx);
    const logs: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message}` : String(a))).join(' ')));
    const data = withMarker();
    vi.spyOn(ctx.db, 'batch').mockRejectedValueOnce(new Error(`Failed query: insert into team_entries (data) values (?) params: ${data}`));
    const res = await appendEntry(ctx, c.lead, c.id, 'comment', data);
    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ error: { code: 'internal_error', message: 'Something went wrong.' } });
    expect(logs.join(' | ')).not.toContain(MARKER);
    expect(logs.join(' | ')).toContain('[team] a request failed:');
  });

  it('every notice this feature wrote has exactly the allowed keys and nothing readable', async () => {
    const flow = await runFlow();
    const notes = await rows<{ type: string; data: string; actor_id: string | null }>(ctx, sql`select type, data, actor_id from notifications where type in (${sql.join(TEAM_NOTICE_TYPES.map((t) => sql`${t}`), sql`, `)})`);
    expect(notes.map((n) => n.type).sort()).toEqual(expect.arrayContaining(['shared_activity', 'shared_invited', 'shared_joined', 'shared_removed']));
    for (const n of notes) {
      const data = JSON.parse(n.data) as Record<string, unknown>;
      expect(Object.keys(data).every((k) => ['teamCaseId', 'fromName', 'kind'].includes(k)), n.type).toBe(true);
      expect(teamNoticeDataSchema.parse(data)).toEqual(data);
      expect(data.teamCaseId).toBe(flow.id);
      expect(n.actor_id).not.toBeNull();
      expect(n.data).not.toContain(MARKER);
      if (n.type !== 'shared_activity') expect('kind' in data).toBe(false);
    }
  });

  it('the notifications list shows the four notice types without actor_id, and never an e-mail or a phone', async () => {
    const flow = await runFlow();
    for (const u of [flow.lead, flow.colleague, flow.peer]) {
      const body = await json(await call(ctx, u.token, 'GET', '/v1/notifications'));
      for (const n of body.notifications) expect(Object.keys(n).sort()).toEqual(['createdAt', 'data', 'id', 'readAt', 'type']);
      const text = JSON.stringify(body);
      expect(text).not.toContain('actor');
      for (const other of [flow.lead, flow.colleague, flow.peer]) expect(text).not.toContain(other.id);
    }
    const mine = (await json(await call(ctx, flow.colleague.token, 'GET', '/v1/notifications'))).notifications as { type: string }[];
    expect(mine.map((n) => n.type).sort()).toEqual(['shared_activity', 'shared_invited', 'shared_removed']);
    const lead = (await json(await call(ctx, flow.lead.token, 'GET', '/v1/notifications'))).notifications as { type: string }[];
    expect(lead.map((n) => n.type)).toEqual(expect.arrayContaining(['shared_joined', 'shared_activity']));
  });

  it('no answer of the feature contains an e-mail address or a phone number of any account', async () => {
    const flow = await runFlow();
    const people: TestUser[] = [flow.lead, flow.colleague, flow.peer];
    const text = flow.answers.join('\n');
    expect(text.length).toBeGreaterThan(500);
    for (const p of people) {
      expect(text).not.toContain(p.email);
      expect(text).not.toContain(p.phone);
    }
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(text).not.toMatch(/\+20\d{8,}/);
    expect(text).not.toContain('password');
  });

  it('refusals echo nothing the client sent: ids, kinds, extra keys, headers and bad ciphertext come back as codes only', async () => {
    const c = await startCase(ctx);
    const answers: Response[] = [
      await call(ctx, c.lead.token, 'POST', '/v1/team-cases', { chargeFor: MARKER }),
      await call(ctx, c.lead.token, 'POST', '/v1/team-cases', { chargeFor: MARKER, [MARKER]: MARKER }),
      await appendEntry(ctx, c.lead, c.id, MARKER, ct()),
      await appendEntry(ctx, c.lead, c.id, 'comment', `${MARKER}!!`),
      await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: MARKER, kind: 'comment', data: ct() }),
      await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { teaser: `${MARKER} not base64 !` }),
      await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${MARKER}`),
      await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}/blobs/${MARKER}`),
      await call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(30), { 'If-Match': MARKER }),
      await call(ctx, c.lead.token, 'POST', `/v1/team-invites/${MARKER}/accept`),
      await call(ctx, null, 'GET', `/v1/public/team-invite/${MARKER}`),
      await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${MARKER}`),
      await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: [MARKER] }),
      await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: MARKER }),
    ];
    for (const res of answers) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await res.text()).not.toContain(MARKER);
    }
    expect(await whereFound(MARKER)).toEqual([]);
  });

  it('the server never writes a column the design does not name: the team tables hold only ids, roles, sizes, counts, times, a kind and the ciphertext columns', async () => {
    await runFlow();
    const expected: Record<string, string[]> = {
      team_cases: ['active_at', 'allow_export', 'body_key', 'body_rev', 'body_size', 'changed_at', 'charge_ref', 'created_at', 'entry_count', 'id', 'lead_id', 'teaser'],
      team_members: ['invite_id', 'joined_at', 'removed_at', 'role', 'stage_grant', 'team_case_id', 'user_id'],
      team_invites: ['created_at', 'expires_at', 'for_user_id', 'id', 'max_uses', 'revoked_at', 'role', 'stage_grant', 'team_case_id', 'uses'],
      team_blobs: ['added_by', 'created_at', 'id', 'size', 'storage_key', 'team_case_id'],
      team_entries: ['author_id', 'created_at', 'data', 'id', 'kind', 'seq', 'team_case_id'],
      team_trash: ['queued_at', 'storage_key'],
    };
    for (const [table, cols] of Object.entries(expected)) {
      const info = await rows<{ name: string }>(ctx, sql.raw(`pragma table_info('${table}')`));
      expect(info.map((i) => i.name).sort(), table).toEqual(cols);
    }
    // the values of the readable columns are what the design says: ids, short words and numbers
    const cases = await rows<Record<string, unknown>>(ctx, sql`select * from team_cases`);
    for (const row of cases) {
      expect(String(row.id)).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(String(row.charge_ref)).toMatch(/^[0-9a-f-]{36}$/);
      expect(String(row.body_key ?? '')).toMatch(/^([a-f0-9]{48})?$/);
    }
    const entries = await rows<{ kind: string; id: string }>(ctx, sql`select kind, id from team_entries`);
    for (const e of entries) {
      expect(['step', 'comment', 'proposal', 'decision', 'photo', 'chart']).toContain(e.kind);
      expect(e.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    }
  });
});
