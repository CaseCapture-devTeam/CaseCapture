import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEAM_EMAIL_INVITES_LIVE_MAX,
  TEAM_EMAIL_INVITES_PER_DAY,
  TEAM_EMAIL_INVITE_DAYS,
  TEAM_MEMBERS_MAX,
  TEAM_SUGGESTIONS_OPEN_MAX,
  openTeamCaseResponseSchema,
  teamEmailInviteResponseSchema,
  teamNoticeDataSchema,
  teamSuggestionResponseSchema,
  teamTurnResponseSchema,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { DAY, HOUR, addByName, addMember, appendEntry, boxOf, call, ct, entryId, openCase, payFor, registerDevice, startCase, rows, type SharedCase } from '../test/teamHelpers.js';
import { buildTeamMail, teamMailUrl } from '../services/teamMail.js';
import { claimEmailInvites } from '../services/teamCases.js';
import { pruneTeamNetwork } from '../services/teamNetwork.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

const errorCode = async (res: Response) => (await json(res)).error.code as string;
const noticesOf = (userId: string, type?: string) =>
  rows<{ type: string; data: string; actor_id: string | null; read_at: number | null }>(
    ctx,
    type ? sql`select type, data, actor_id, read_at from notifications where user_id = ${userId} and type = ${type} order by created_at, rowid` : sql`select type, data, actor_id, read_at from notifications where user_id = ${userId} order by created_at, rowid`,
  );
const dataOf = (n: { data: string }) => JSON.parse(n.data) as Record<string, unknown>;
const nameOf = async (u: TestUser) => (await rows<{ name: string }>(ctx, sql`select name from users where id = ${u.id}`))[0]!.name;
const setPref = (u: TestUser, value: string) =>
  ctx.db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${u.id}, 'teamEmails', ${value}, ${ctx.now()}) on conflict (user_id, key) do update set value = excluded.value`);
const mailsTo = (to: string) => ctx.mailer.sent.filter((m) => m.to === to);

const turn = (u: TestUser, id: string, userIds: string[]) => call(ctx, u.token, 'POST', `/v1/team-cases/${id}/turn`, { userIds });
const suggest = (u: TestUser, id: string, body: unknown) => call(ctx, u.token, 'POST', `/v1/team-cases/${id}/suggestions`, body);
const decline = (u: TestUser, id: string, sid: string) => call(ctx, u.token, 'POST', `/v1/team-cases/${id}/suggestions/${sid}/decline`);
const emailInvite = (u: TestUser, id: string, body: Record<string, unknown>) => call(ctx, u.token, 'POST', `/v1/team-cases/${id}/email-invites`, { role: 'contributor', ...body });
const comment = (u: TestUser, id: string, extra: Record<string, unknown> = {}, kind = 'comment') =>
  call(ctx, u.token, 'POST', `/v1/team-cases/${id}/entries`, { id: entryId(), kind, data: ct(), ...extra });
type InviteRow = Record<string, unknown> & { id: string; email: string; role: string; revoked_at: number | null; accepted_at: number | null; accepted_user_id: string | null };
type MemberRow = Record<string, unknown> & { role: string };
const pendingInvites = () => rows<InviteRow>(ctx, sql`select * from team_email_invites order by created_at, rowid`);
const memberRow = (caseId: string, u: TestUser) => rows<MemberRow>(ctx, sql`select * from team_members where team_case_id = ${caseId} and user_id = ${u.id}`);
const mailLog = () => rows<{ user_key: string; team_case_id: string; day: string }>(ctx, sql`select user_key, team_case_id, day from team_mail_log order by rowid`);

/** A case with a lead, one contributor, one viewer and a third contributor. */
async function team() {
  const c = await startCase(ctx);
  const a = await addMember(ctx, c, 'contributor');
  const b = await addMember(ctx, c, 'contributor');
  const viewer = await addMember(ctx, c, 'viewer');
  // joining wrote its own notices; every test below looks at what ITS calls write
  await ctx.db.run(sql`delete from notifications`);
  return { c, a, b, viewer };
}

// ---------------------------------------------------------------- turn

describe('POST /v1/team-cases/:id/turn', () => {
  it('the lead and any active member (a viewer too) can; one shared_turn notice per colleague with the plain data; answers how many', async () => {
    const { c, a, b, viewer } = await team();
    const res = await turn(a, c.id, [c.lead.id, b.id]);
    expect(res.status).toBe(200);
    expect(teamTurnResponseSchema.parse(await json(res))).toEqual({ notified: 2 });
    for (const u of [c.lead, b]) {
      const [n, ...rest] = await noticesOf(u.id, 'shared_turn');
      expect(rest).toHaveLength(0);
      expect(teamNoticeDataSchema.parse(dataOf(n!))).toEqual({ teamCaseId: c.id, fromName: await nameOf(a) });
      expect(n!.actor_id).toBe(a.id);
    }
    expect(await noticesOf(a.id, 'shared_turn')).toHaveLength(0);
    // the lead and a viewer may call it too
    expect((await json(await turn(c.lead, c.id, [viewer.id]))).notified).toBe(1);
    expect((await json(await turn(viewer, c.id, [a.id]))).notified).toBe(1);
  });

  it('silently drops the caller, strangers, removed members and unknown ids; a stranger or a removed member as caller gets the single 404', async () => {
    const { c, a, b } = await team();
    const stranger = await makeUser(ctx, 'user');
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${b.id}`);
    const res = await turn(a, c.id, [a.id, stranger.id, b.id, randomUUID(), c.lead.id]);
    expect(await json(res)).toEqual({ notified: 1 });
    expect(await noticesOf(stranger.id)).toHaveLength(0);
    expect(await noticesOf(b.id, 'shared_turn')).toHaveLength(0);
    for (const outsider of [stranger, b]) {
      const refused = await turn(outsider, c.id, [c.lead.id]);
      expect(refused.status).toBe(404);
      expect(await errorCode(refused)).toBe('team_case_gone');
    }
    expect((await turn(a, 'AAAAAAAAAAAAAAAA', [c.lead.id])).status).toBe(404);
    expect((await turn(a, 'short', [c.lead.id])).status).toBe(404);
    expect((await call(ctx, null, 'POST', `/v1/team-cases/${c.id}/turn`, { userIds: [c.lead.id] })).status).toBe(401);
  });

  it('a suspended recipient is skipped and a suspended caller is refused 403', async () => {
    const { c, a, b } = await team();
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${b.id}`);
    expect(await json(await turn(a, c.id, [b.id]))).toEqual({ notified: 0 });
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${a.id}`);
    expect((await turn(a, c.id, [c.lead.id])).status).toBe(403);
  });

  it('dedupe: no new notice while the colleague has an unread one for this case from the last hour; read, or older, notifies again', async () => {
    const { c, a, b } = await team();
    expect((await json(await turn(a, c.id, [b.id]))).notified).toBe(1);
    expect((await json(await turn(c.lead, c.id, [b.id]))).notified).toBe(0);
    expect(await noticesOf(b.id, 'shared_turn')).toHaveLength(1);
    // a different case is another thing
    const other = await startCase(ctx);
    const otherMember = await addMember(ctx, other);
    await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${other.id}, ${b.id}, 'contributor', ${ctx.now()})`);
    expect((await json(await turn(otherMember, other.id, [b.id]))).notified).toBe(1);
    // read -> the next one is written
    await ctx.db.run(sql`update notifications set read_at = ${ctx.now()} where user_id = ${b.id} and type = 'shared_turn'`);
    expect((await json(await turn(a, c.id, [b.id]))).notified).toBe(1);
    // unread but older than an hour -> written again
    ctx.advance(HOUR + 1000);
    expect((await json(await turn(a, c.id, [b.id]))).notified).toBe(1);
    expect(await noticesOf(b.id, 'shared_turn')).toHaveLength(4);
  });

  it('422 for an empty list, more than 5 ids, repeated ids, an id that is not an account id or an extra key', async () => {
    const { c, a } = await team();
    for (const body of [{ userIds: [] }, { userIds: Array.from({ length: 6 }, () => randomUUID()) }, { userIds: [c.lead.id, c.lead.id] }, { userIds: ['x'] }, { userIds: [c.lead.id], extra: 1 }, {}]) {
      expect((await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/turn`, body)).status).toBe(422);
    }
  });

  it('e-mail: one friendly bilingual message per colleague with one button to the case; a second one the same day is not sent, the next day it is', async () => {
    // "The same day" is a UTC day: when this runs within three hours of UTC midnight, start just after it, so the two hours below stay inside one day.
    const toMidnight = DAY - (ctx.now() % DAY);
    if (toMidnight < 3 * HOUR) ctx.advance(toMidnight + 1000);
    const { c, a, b } = await team();
    await turn(a, c.id, [b.id, c.lead.id]);
    expect(ctx.mailer.sent.map((m) => m.to).sort()).toEqual([b.email, c.lead.email].sort());
    const mail = mailsTo(b.email)[0]!;
    const from = await nameOf(a);
    expect(mail.text).toContain(`Dr ${from} finished a stage on a case you share. Your part is next.`);
    expect(mail.text).toMatch(/[؀-ۿ]/);
    expect(mail.text).toContain(`${ctx.config.APP_URL}/cases/shared/${c.id}`);
    expect(mail.html).toContain(`href="${ctx.config.APP_URL}/cases/shared/${c.id}"`);
    expect(mail.html.match(/<a /g)).toHaveLength(1);
    expect(mail.html).not.toMatch(/<img|pixel/i);
    expect(await mailLog()).toHaveLength(2);
    // the notice window passes, a new notice is written, the e-mail is not (one per case per day)
    ctx.advance(2 * HOUR);
    expect((await json(await turn(a, c.id, [b.id]))).notified).toBe(1);
    expect(mailsTo(b.email)).toHaveLength(1);
    // the next UTC day it is sent again
    ctx.advance(DAY);
    await turn(a, c.id, [b.id]);
    expect(mailsTo(b.email)).toHaveLength(2);
  });

  it('e-mail: the preference "false" means no e-mail (the bell still rings and the guard row is not spent); anything else, or no row, means yes', async () => {
    const { c, a, b } = await team();
    await setPref(b, 'false');
    expect((await json(await turn(a, c.id, [b.id]))).notified).toBe(1);
    expect(mailsTo(b.email)).toHaveLength(0);
    expect(await mailLog()).toHaveLength(0);
    await setPref(b, 'true');
    ctx.advance(2 * HOUR);
    await turn(a, c.id, [b.id]);
    expect(mailsTo(b.email)).toHaveLength(1);
    // two accounts, one each way, in one call
    const x = await addMember(ctx, c);
    const y = await addMember(ctx, c);
    await setPref(x, 'false');
    await turn(a, c.id, [x.id, y.id]);
    expect(mailsTo(x.email)).toHaveLength(0);
    expect(mailsTo(y.email)).toHaveLength(1);
  });

  it('a failing mailer never fails the request and logs no address', async () => {
    const { c, a, b } = await team();
    ctx.mailer.failWhen = () => true;
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    const res = await turn(a, c.id, [b.id]);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ notified: 1 });
    expect(logs.join('\n')).toContain('[team] an e-mail could not be sent');
    expect(logs.join('\n')).not.toContain(b.email);
  });
});

// ---------------------------------------------------------------- mentions

describe('POST /v1/team-cases/:id/entries with mentions', () => {
  it('a comment with mentions: one shared_mention per mentioned colleague (with the stage id), the mentioned get no activity notice, the others do, the author nothing', async () => {
    const { c, a, b, viewer } = await team();
    const res = await comment(a, c.id, { mentions: [b.id, c.lead.id], stageId: 'p:1' });
    expect(res.status).toBe(201);
    for (const u of [b, c.lead]) {
      const notes = await noticesOf(u.id);
      expect(notes.map((n) => n.type)).toEqual(['shared_mention']);
      expect(teamNoticeDataSchema.parse(dataOf(notes[0]!))).toEqual({ teamCaseId: c.id, fromName: await nameOf(a), stageId: 'p:1' });
      expect(notes[0]!.actor_id).toBe(a.id);
    }
    expect((await noticesOf(viewer.id)).map((n) => n.type)).toEqual(['shared_activity']);
    expect(await noticesOf(a.id)).toHaveLength(0);
    // there is no e-mail for a mention
    expect(ctx.mailer.sent).toHaveLength(0);
  });

  it('without a stage id the notice has none; a mention does not carry a kind', async () => {
    const { c, a, b } = await team();
    await comment(a, c.id, { mentions: [b.id] });
    expect(dataOf((await noticesOf(b.id, 'shared_mention'))[0]!)).toEqual({ teamCaseId: c.id, fromName: await nameOf(a) });
  });

  it('only a comment mentions: a step, proposal or decision with mentions writes the usual activity notice; ids of strangers, removed members and unknown accounts are ignored', async () => {
    const { c, a, b } = await team();
    const stranger = await makeUser(ctx, 'user');
    const removed = await addMember(ctx, c);
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${removed.id}`);
    expect((await comment(a, c.id, { mentions: [b.id] }, 'step')).status).toBe(201);
    expect((await noticesOf(b.id)).map((n) => n.type)).toEqual(['shared_activity']);
    await ctx.db.run(sql`delete from notifications`);
    await comment(a, c.id, { mentions: [stranger.id, removed.id, randomUUID(), a.id] });
    expect(await noticesOf(stranger.id)).toHaveLength(0);
    expect(await noticesOf(removed.id, 'shared_mention')).toHaveLength(0);
    expect(await noticesOf(a.id)).toHaveLength(0);
    expect((await rows(ctx, sql`select id from notifications where type = 'shared_mention'`))).toHaveLength(0);
  });

  it('a mention is written only when the entry is: a viewer, a stranger and a retry of the same entry id write nothing more', async () => {
    const { c, a, b, viewer } = await team();
    expect((await comment(viewer, c.id, { mentions: [b.id] })).status).toBe(403);
    expect((await comment(await makeUser(ctx, 'user'), c.id, { mentions: [b.id] })).status).toBe(404);
    expect(await rows(ctx, sql`select id from notifications`)).toHaveLength(0);
    const eid = entryId();
    const send = () => call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: eid, kind: 'comment', data: ct(), mentions: [b.id], stageId: 'x:ab' });
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(200);
    expect(await noticesOf(b.id, 'shared_mention')).toHaveLength(1);
    expect(await noticesOf(b.id, 'shared_activity')).toHaveLength(0);
  });

  it('a stage id without mentions is ignored; 422 for more than 5, repeated or malformed ids and a malformed stage id', async () => {
    const { c, a, b } = await team();
    expect((await comment(a, c.id, { stageId: 'p:1' })).status).toBe(201);
    expect((await noticesOf(b.id)).map((n) => n.type)).toEqual(['shared_activity']);
    for (const extra of [
      { mentions: Array.from({ length: 6 }, () => randomUUID()) },
      { mentions: [b.id, b.id] },
      { mentions: ['x'] },
      { mentions: [b.id], stageId: 'has space' },
      { mentions: [b.id], stageId: 'x'.repeat(41) },
    ]) {
      expect((await comment(a, c.id, extra)).status).toBe(422);
    }
  });

  it('the activity notice of a mentioned colleague is still the dedupe of the hour for everybody else', async () => {
    const { c, a, b, viewer } = await team();
    await comment(a, c.id, { mentions: [b.id] });
    await comment(a, c.id, { mentions: [b.id] });
    expect(await noticesOf(b.id, 'shared_mention')).toHaveLength(2);
    expect(await noticesOf(viewer.id, 'shared_activity')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- suggestions

describe('colleague suggestions', () => {
  it('a member suggests a dentist: 201 { id }, one open row, one shared_suggested notice for the lead (the suggester name only)', async () => {
    const { c, a } = await team();
    const target = await makeUser(ctx, 'user');
    const res = await suggest(a, c.id, { userId: target.id });
    expect(res.status).toBe(201);
    const { id } = teamSuggestionResponseSchema.parse(await json(res));
    expect(await rows(ctx, sql`select id, team_case_id, by_user_id, target_user_id, target_email, status, decided_at from team_suggestions`)).toEqual([
      { id, team_case_id: c.id, by_user_id: a.id, target_user_id: target.id, target_email: null, status: 'open', decided_at: null },
    ]);
    const [n, ...rest] = await noticesOf(c.lead.id, 'shared_suggested');
    expect(rest).toHaveLength(0);
    expect(teamNoticeDataSchema.parse(dataOf(n!))).toEqual({ teamCaseId: c.id, fromName: await nameOf(a) });
    expect(JSON.stringify(dataOf(n!))).not.toContain(target.id);
    expect(n!.actor_id).toBe(a.id);
  });

  it('by e-mail: stored lower-cased, accepted whatever the address is (an account, a member, nothing)', async () => {
    const { c, a, b } = await team();
    expect((await suggest(a, c.id, { email: ' New.Dentist@Example.COM ' })).status).toBe(201);
    expect((await suggest(a, c.id, { email: b.email })).status).toBe(201);
    expect((await rows<{ target_email: string }>(ctx, sql`select target_email from team_suggestions order by created_at, rowid`)).map((r) => r.target_email)).toEqual(['new.dentist@example.com', b.email]);
    expect((await suggest(a, c.id, { email: 'NEW.dentist@example.com' })).status).toBe(409);
    expect(await errorCode(await suggest(b, c.id, { email: 'new.dentist@example.com' }))).toBe('team_suggestion_exists');
  });

  it('the lead, a stranger and a removed member get the single 404; 422 for a body that is not exactly one target', async () => {
    const { c, a, b } = await team();
    const target = await makeUser(ctx, 'user');
    for (const u of [c.lead, await makeUser(ctx, 'user')]) {
      const res = await suggest(u, c.id, { userId: target.id });
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${b.id}`);
    expect((await suggest(b, c.id, { userId: target.id })).status).toBe(404);
    for (const body of [{}, { userId: target.id, email: 'a@b.co' }, { userId: 'x' }, { email: 'not-an-email' }, { userId: target.id, extra: 1 }]) {
      expect((await suggest(a, c.id, body)).status).toBe(422);
    }
    expect(await rows(ctx, sql`select id from team_suggestions`)).toHaveLength(0);
    expect(await noticesOf(c.lead.id, 'shared_suggested')).toHaveLength(0);
  });

  it('a viewer may suggest too (any active member except the lead)', async () => {
    const { c, viewer } = await team();
    expect((await suggest(viewer, c.id, { userId: (await makeUser(ctx, 'user')).id })).status).toBe(201);
  });

  it('refusals: a colleague who cannot be added is 422 team_member_invalid; one already in the case (the lead too) or already suggested is 409 team_suggestion_exists', async () => {
    const { c, a, b } = await team();
    const staff = await makeUser(ctx, 'owner');
    const suspended = await makeUser(ctx, 'user', { status: 'suspended' });
    for (const userId of [staff.id, suspended.id, randomUUID(), a.id]) {
      const res = await suggest(a, c.id, { userId });
      expect(res.status, userId).toBe(422);
      expect(await errorCode(res)).toBe('team_member_invalid');
    }
    for (const userId of [b.id, c.lead.id]) expect(await errorCode(await suggest(a, c.id, { userId }))).toBe('team_suggestion_exists');
    const target = await makeUser(ctx, 'user');
    expect((await suggest(a, c.id, { userId: target.id })).status).toBe(201);
    const again = await suggest(b, c.id, { userId: target.id });
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe('team_suggestion_exists');
    expect(await rows(ctx, sql`select id from team_suggestions`)).toHaveLength(1);
    // a removed member can be suggested again
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${b.id}`);
    expect((await suggest(a, c.id, { userId: b.id })).status).toBe(201);
  });

  it('429 team_suggestions_full at 10 open ones; declined ones do not count', async () => {
    const { c, a } = await team();
    const first = await suggest(a, c.id, { email: 'first@example.com' });
    for (let i = 1; i < TEAM_SUGGESTIONS_OPEN_MAX; i++) expect((await suggest(a, c.id, { email: `d${i}@example.com` })).status).toBe(201);
    const full = await suggest(a, c.id, { email: 'late@example.com' });
    expect(full.status).toBe(429);
    expect(await errorCode(full)).toBe('team_suggestions_full');
    expect(await rows(ctx, sql`select id from team_suggestions`)).toHaveLength(TEAM_SUGGESTIONS_OPEN_MAX);
    expect((await decline(c.lead, c.id, (await json(first)).id)).status).toBe(200);
    expect((await suggest(a, c.id, { email: 'late@example.com' })).status).toBe(201);
  });

  it('decline: the lead only, idempotent, an unknown or foreign suggestion changes nothing; the same target can be suggested again afterwards', async () => {
    const { c, a } = await team();
    const target = await makeUser(ctx, 'user');
    const { id } = await json(await suggest(a, c.id, { userId: target.id }));
    for (const u of [a, await makeUser(ctx, 'user')]) {
      const res = await decline(u, c.id, id);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    expect((await rows(ctx, sql`select status from team_suggestions`))[0]).toEqual({ status: 'open' });
    const res = await decline(c.lead, c.id, id);
    expect(await json(res)).toEqual({ ok: true });
    const [row] = await rows<{ status: string; decided_at: number }>(ctx, sql`select status, decided_at from team_suggestions`);
    expect(row).toEqual({ status: 'declined', decided_at: ctx.now() });
    ctx.advance(1000);
    expect((await decline(c.lead, c.id, id)).status).toBe(200);
    expect((await rows<{ decided_at: number }>(ctx, sql`select decided_at from team_suggestions`))[0]!.decided_at).toBe(ctx.now() - 1000);
    expect(await json(await decline(c.lead, c.id, randomUUID()))).toEqual({ ok: true });
    expect(await json(await decline(c.lead, c.id, 'not-a-uuid'))).toEqual({ ok: true });
    // a suggestion of ANOTHER case of the same lead is not touched through this case
    const other = await startCase(ctx, { user: c.lead, ref: await payFor(ctx, c.lead) });
    expect((await decline(c.lead, other.id, id)).status).toBe(200);
    expect((await rows(ctx, sql`select status from team_suggestions`))[0]).toEqual({ status: 'declined' });
    expect((await suggest(a, c.id, { userId: target.id })).status).toBe(201);
  });

  it('approval: the add-by-name route with suggestionId marks an open suggestion of this case approved in the same batch; a foreign, decided or missing one is left alone', async () => {
    const { c, a } = await team();
    const t1 = await makeUser(ctx, 'user');
    const t2 = await makeUser(ctx, 'user');
    const { id: s1 } = await json(await suggest(a, c.id, { userId: t1.id }));
    const { id: s2 } = await json(await suggest(a, c.id, { userId: t2.id }));
    const add = (user: TestUser, suggestionId: string | undefined) =>
      call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/members`, { userId: user.id, role: 'viewer', boxes: [], ...(suggestionId ? { suggestionId } : {}) });
    expect((await add(t1, s1)).status).toBe(201);
    expect((await rows<{ id: string; status: string; decided_at: number | null }>(ctx, sql`select id, status, decided_at from team_suggestions order by created_at, id`)).find((r) => r.id === s1)).toMatchObject({ status: 'approved', decided_at: ctx.now() });
    // a random id changes nothing, and the member is still added
    expect((await add(t2, randomUUID())).status).toBe(201);
    expect((await rows<{ status: string }>(ctx, sql`select status from team_suggestions where id = ${s2}`))[0]).toEqual({ status: 'open' });
    // a suggestion of another case is not approved through this one
    const other = await startCase(ctx);
    const otherMember = await addMember(ctx, other);
    const t3 = await makeUser(ctx, 'user');
    const { id: foreign } = await json(await suggest(otherMember, other.id, { userId: t3.id }));
    expect((await add(t3, foreign)).status).toBe(201);
    expect((await rows<{ status: string }>(ctx, sql`select status from team_suggestions where id = ${foreign}`))[0]).toEqual({ status: 'open' });
    // a refused add (the colleague is already a member) approves nothing
    const t4 = await makeUser(ctx, 'user');
    const { id: s4 } = await json(await suggest(a, c.id, { userId: t4.id }));
    expect((await add(t1, s4)).status).toBe(409);
    expect((await rows<{ status: string }>(ctx, sql`select status from team_suggestions where id = ${s4}`))[0]).toEqual({ status: 'open' });
    // 422 for a malformed suggestion id
    expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/members`, { userId: t4.id, role: 'viewer', boxes: [], suggestionId: 'x' })).status).toBe(422);
  });

  it('approval by e-mail: the e-mail invite route marks the suggestion approved (also when the address already belongs to a member)', async () => {
    const { c, a, b } = await team();
    const { id: s1 } = await json(await suggest(a, c.id, { email: 'someone@example.com' }));
    const { id: s2 } = await json(await suggest(a, c.id, { email: b.email }));
    expect((await emailInvite(c.lead, c.id, { email: 'someone@example.com', suggestionId: s1 })).status).toBe(200);
    expect((await emailInvite(c.lead, c.id, { email: b.email, suggestionId: s2 })).status).toBe(200);
    expect((await rows<{ status: string }>(ctx, sql`select status from team_suggestions order by created_at, id`)).map((r) => r.status)).toEqual(['approved', 'approved']);
    // a refused invitation (the lead's daily cap) approves nothing
    const { id: s3 } = await json(await suggest(a, c.id, { email: 'refused@example.com' }));
    for (let i = 0; i < TEAM_EMAIL_INVITES_PER_DAY; i++) await emailInvite(c.lead, c.id, { email: `fill${i}@example.com` });
    expect((await emailInvite(c.lead, c.id, { email: 'refused@example.com', suggestionId: s3 })).status).toBe(429);
    expect((await rows<{ status: string }>(ctx, sql`select status from team_suggestions where id = ${s3}`))[0]).toEqual({ status: 'open' });
  });
});

// ---------------------------------------------------------------- the open answer

describe('GET /v1/team-cases/:id with the round 7 lists', () => {
  it('the lead sees the open suggestions (names, specialty, governorate from the directory, or the e-mail) and the live e-mail invitations; a member sees only their own', async () => {
    const { c, a, b } = await team();
    const target = await makeUser(ctx, 'user', { name: 'Sara Adel', mainSpecialty: 'endodontics', governorate: 'cairo' });
    const bare = await makeUser(ctx, 'user', { name: 'Bare Name' });
    const { id: s1 } = await json(await suggest(a, c.id, { userId: target.id }));
    ctx.advance(1000);
    const { id: s2 } = await json(await suggest(a, c.id, { email: 'far@example.com' }));
    ctx.advance(1000);
    const { id: s3 } = await json(await suggest(b, c.id, { userId: bare.id }));
    ctx.advance(1000);
    const { id: gone } = await json(await suggest(b, c.id, { email: 'declined@example.com' }));
    await decline(c.lead, c.id, gone);
    await emailInvite(c.lead, c.id, { email: 'waiting@example.com', role: 'viewer' });

    const leadView = openTeamCaseResponseSchema.parse(await json(await openCase(ctx, c.lead, c.id)));
    expect(leadView.suggestions).toEqual([
      { id: s3, by: { userId: b.id, name: await nameOf(b) }, target: { userId: bare.id, name: 'Bare Name', specialty: null, governorate: null }, createdAt: expect.any(Number) },
      { id: s2, by: { userId: a.id, name: await nameOf(a) }, target: { email: 'far@example.com' }, createdAt: expect.any(Number) },
      { id: s1, by: { userId: a.id, name: await nameOf(a) }, target: { userId: target.id, name: 'Sara Adel', specialty: 'endodontics', governorate: 'cairo' }, createdAt: expect.any(Number) },
    ]);
    expect(leadView.emailInvites).toEqual([{ id: expect.any(String), email: 'waiting@example.com', role: 'viewer', createdAt: ctx.now(), expiresAt: ctx.now() + TEAM_EMAIL_INVITE_DAYS * DAY }]);
    expect(leadView.mySuggestions).toBeUndefined();
    // no phone, e-mail of an account or other account field leaks into the directory part
    expect(JSON.stringify(leadView.suggestions)).not.toContain(target.email);
    expect(JSON.stringify(leadView.suggestions)).not.toContain(target.phone);

    const memberView = openTeamCaseResponseSchema.parse(await json(await openCase(ctx, a, c.id)));
    expect(memberView.suggestions).toBeUndefined();
    expect(memberView.emailInvites).toBeUndefined();
    expect(memberView.mySuggestions).toEqual([
      { id: s2, status: 'open' },
      { id: s1, status: 'open' },
    ]);
    const other = openTeamCaseResponseSchema.parse(await json(await openCase(ctx, b, c.id)));
    expect(other.mySuggestions).toEqual([
      { id: gone, status: 'declined' },
      { id: s3, status: 'open' },
    ]);
    const quiet = await addMember(ctx, c);
    expect(openTeamCaseResponseSchema.parse(await json(await openCase(ctx, quiet, c.id))).mySuggestions).toEqual([]);
  });

  it('a member sees the newest 10 of their own, any status; an approved one says so; expired or revoked e-mail invitations are not listed', async () => {
    const { c, a } = await team();
    for (let i = 0; i < 12; i++) {
      ctx.advance(1000);
      const res = await suggest(a, c.id, { email: `m${i}@example.com` });
      await decline(c.lead, c.id, (await json(res)).id);
    }
    const mine = (await json(await openCase(ctx, a, c.id))).mySuggestions as { status: string }[];
    expect(mine).toHaveLength(10);
    expect(new Set(mine.map((s) => s.status))).toEqual(new Set(['declined']));
    await emailInvite(c.lead, c.id, { email: 'old@example.com' });
    await emailInvite(c.lead, c.id, { email: 'revoked@example.com' });
    const [revoked] = (await json(await openCase(ctx, c.lead, c.id))).emailInvites.filter((i: { email: string }) => i.email === 'revoked@example.com');
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/email-invites/${revoked.id}`);
    expect((await json(await openCase(ctx, c.lead, c.id))).emailInvites.map((i: { email: string }) => i.email)).toEqual(['old@example.com']);
    ctx.advance((TEAM_EMAIL_INVITE_DAYS + 1) * DAY);
    await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: false });
    expect((await json(await openCase(ctx, c.lead, c.id))).emailInvites).toEqual([]);
  });
});

// ---------------------------------------------------------------- e-mail invitations

describe('POST /v1/team-cases/:id/email-invites', () => {
  it('an address with no account: { sent: true }, one pending row (14 days, role and stage grant copied), the "create your free account" e-mail with the footer and the register link', async () => {
    const c = await startCase(ctx);
    const grant = ct(60);
    const res = await emailInvite(c.lead, c.id, { email: ' New.Doc@Example.com ', role: 'viewer', stageGrant: grant });
    expect(res.status).toBe(200);
    expect(teamEmailInviteResponseSchema.parse(await json(res))).toEqual({ sent: true });
    const [row] = await pendingInvites();
    expect(row).toMatchObject({ team_case_id: c.id, email: 'new.doc@example.com', role: 'viewer', stage_grant: grant, by_user_id: c.lead.id, created_at: ctx.now(), expires_at: ctx.now() + TEAM_EMAIL_INVITE_DAYS * DAY, accepted_user_id: null, accepted_at: null, revoked_at: null });
    expect(await rows(ctx, sql`select user_id from team_members`)).toHaveLength(0);
    expect(ctx.mailer.sent).toHaveLength(1);
    const mail = ctx.mailer.sent[0]!;
    const from = await nameOf(c.lead);
    expect(mail.to).toBe('new.doc@example.com');
    expect(mail.text).toContain(`Dr ${from} invites you to work together on a patient's case on CaseCapture. Create your free account to open it.`);
    expect(mail.text).toContain(`You received this because Dr ${from} entered your e-mail address. If you do not know this dentist, ignore this e-mail.`);
    expect(mail.text).toMatch(/[؀-ۿ]/);
    expect(mail.text).toContain(`${ctx.config.APP_URL}/register?src=team`);
    expect(mail.html.match(/<a /g)).toHaveLength(1);
    expect(mail.html).toContain(`href="${ctx.config.APP_URL}/register?src=team"`);
    expect(await mailLog()).toEqual([{ user_key: 'email:new.doc@example.com', team_case_id: c.id, day: new Date(ctx.now()).toISOString().slice(0, 10) }]);
  });

  it('a verified active dentist with that address: the SAME answer, a member row at once without key boxes, a shared_invited notice, the "added you" e-mail, the case moves', async () => {
    const c = await startCase(ctx);
    const known = await makeUser(ctx, 'user');
    await registerDevice(ctx, known);
    ctx.advance(1000);
    const grant = ct(60);
    const unknownRes = await emailInvite(c.lead, c.id, { email: 'nobody@example.com' });
    const res = await emailInvite(c.lead, c.id, { email: known.email, role: 'viewer', stageGrant: grant });
    expect(res.status).toBe(200);
    const [knownBody, unknownBody] = [await json(res), await json(unknownRes)];
    expect(knownBody).toEqual(unknownBody);
    expect(knownBody).toEqual({ sent: true });
    const [m] = await memberRow(c.id, known);
    expect(m).toMatchObject({ role: 'viewer', stage_grant: grant, invite_id: null, joined_at: ctx.now(), removed_at: null });
    expect(await rows(ctx, sql`select user_id from team_key_boxes`)).toHaveLength(0);
    const notes = await noticesOf(known.id, 'shared_invited');
    expect(notes).toHaveLength(1);
    expect(teamNoticeDataSchema.parse(dataOf(notes[0]!))).toEqual({ teamCaseId: c.id, fromName: await nameOf(c.lead) });
    expect(notes[0]!.actor_id).toBe(c.lead.id);
    expect(await pendingInvites()).toHaveLength(2); // the unknown one (pending) and the known one (consumed)
    expect((await pendingInvites()).filter((r) => r.accepted_user_id === known.id)).toHaveLength(1);
    const mail = mailsTo(known.email)[0]!;
    expect(mail.text).toContain(`Dr ${await nameOf(c.lead)} added you to a case on CaseCapture.`);
    expect(mail.text).toContain(`${ctx.config.APP_URL}/cases/shared/${c.id}`);
    expect(mail.text).not.toContain('You received this because');
    // the case is theirs: in their list, "almost ready" (their device still needs a box) and the lead's device is told what to lock
    const list = await json(await call(ctx, known.token, 'GET', '/v1/team-cases'));
    expect(list.joined.map((x: { id: string }) => x.id)).toEqual([c.id]);
    expect(list.joined[0]).not.toHaveProperty('box');
    const leadDevice = await registerDevice(ctx, c.lead);
    const open = await json(await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`, undefined, { 'X-Team-Device': leadDevice.deviceId }));
    expect(open.needsBoxes.map((n: { userId: string }) => n.userId)).toContain(known.id);
    expect(open.members.find((x: { userId: string }) => x.userId === known.id)).toMatchObject({ role: 'viewer', keyReady: false });
  });

  it('the preference of a known account is respected (no e-mail), the notice and the membership still happen', async () => {
    const c = await startCase(ctx);
    const known = await makeUser(ctx, 'user');
    await setPref(known, 'false');
    expect((await emailInvite(c.lead, c.id, { email: known.email })).status).toBe(200);
    expect((await memberRow(c.id, known)).length).toBe(1);
    expect(await noticesOf(known.id, 'shared_invited')).toHaveLength(1);
    expect(mailsTo(known.email)).toHaveLength(0);
  });

  it('an address that already is a member, or is the lead\'s own, changes nothing and still answers { sent: true }', async () => {
    const { c, a } = await team();
    const before = await rows(ctx, sql`select * from team_members`);
    for (const email of [a.email, c.lead.email]) {
      expect(await json(await emailInvite(c.lead, c.id, { email }))).toEqual({ sent: true });
    }
    expect(await rows(ctx, sql`select * from team_members`)).toEqual(before);
    expect(await pendingInvites()).toHaveLength(0);
    expect(await noticesOf(a.id, 'shared_invited')).toHaveLength(0);
    expect(ctx.mailer.sent).toHaveLength(0);
  });

  it('a removed member invited by e-mail comes back; an unverified, suspended or staff account counts as "no dentist yet" (a pending invitation)', async () => {
    const { c, a } = await team();
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${a.id}`);
    expect((await emailInvite(c.lead, c.id, { email: a.email, role: 'viewer' })).status).toBe(200);
    expect((await memberRow(c.id, a))[0]).toMatchObject({ role: 'viewer', removed_at: null });
    const unverified = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    const suspended = await makeUser(ctx, 'user', { status: 'suspended' });
    const staff = await makeUser(ctx, 'owner');
    for (const u of [unverified, suspended, staff]) expect(await json(await emailInvite(c.lead, c.id, { email: u.email }))).toEqual({ sent: true });
    expect((await pendingInvites()).filter((r) => r.accepted_at === null).map((r) => r.email).sort()).toEqual([unverified.email, suspended.email, staff.email].sort());
    for (const u of [unverified, suspended, staff]) expect(await memberRow(c.id, u)).toHaveLength(0);
  });

  it('a live invitation for the same address gets no second row; the e-mail is not re-sent the same day, it can be the next day', async () => {
    const c = await startCase(ctx);
    await emailInvite(c.lead, c.id, { email: 'again@example.com' });
    await emailInvite(c.lead, c.id, { email: 'again@example.com', role: 'viewer' });
    expect(await pendingInvites()).toHaveLength(1);
    expect((await pendingInvites())[0]!.role).toBe('contributor');
    expect(mailsTo('again@example.com')).toHaveLength(1);
    ctx.advance(DAY);
    expect((await emailInvite(c.lead, c.id, { email: 'again@example.com' })).status).toBe(200);
    expect(await pendingInvites()).toHaveLength(1);
    expect(mailsTo('again@example.com')).toHaveLength(2);
    // another case of the same lead is its own thing
    const other = await startCase(ctx, { user: c.lead, ref: await payFor(ctx, c.lead) });
    await emailInvite(c.lead, other.id, { email: 'again@example.com' });
    expect(mailsTo('again@example.com')).toHaveLength(3);
  });

  it('the invitation to an address with no account ignores every preference (it has none) but is still once per case per day', async () => {
    const c = await startCase(ctx);
    const holder = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    await setPref(holder, 'false');
    await emailInvite(c.lead, c.id, { email: holder.email });
    expect(mailsTo(holder.email)).toHaveLength(1);
  });

  it('an expired invitation is revoked and replaced by a fresh one', async () => {
    const c = await startCase(ctx);
    await emailInvite(c.lead, c.id, { email: 'late@example.com', role: 'viewer' });
    ctx.advance((TEAM_EMAIL_INVITE_DAYS + 1) * DAY);
    expect((await emailInvite(c.lead, c.id, { email: 'late@example.com', role: 'contributor' })).status).toBe(200);
    const all = await pendingInvites();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ role: 'viewer', revoked_at: ctx.now() });
    expect(all[1]).toMatchObject({ role: 'contributor', revoked_at: null, expires_at: ctx.now() + TEAM_EMAIL_INVITE_DAYS * DAY });
    expect(mailsTo('late@example.com')).toHaveLength(2);
  });

  it('caps: 20 live per case (429 team_email_invites_full, a re-send of a live one still works), 10 per lead per 24 hours (429 team_email_invite_daily, known addresses count), the member cap', async () => {
    const c = await startCase(ctx);
    // the daily cap comes first for one lead, so the live cap is tested with rows written straight into the table by several leads' worth of history
    const filler = Array.from({ length: TEAM_EMAIL_INVITES_LIVE_MAX }, (_, i) => sql`(${randomUUID()}, ${c.id}, ${`f${i}@example.com`}, 'viewer', ${c.lead.id}, ${ctx.now() - 2 * DAY}, ${ctx.now() + DAY})`);
    await ctx.db.run(sql`insert into team_email_invites (id, team_case_id, email, role, by_user_id, created_at, expires_at) values ${sql.join(filler, sql`, `)}`);
    const full = await emailInvite(c.lead, c.id, { email: 'extra@example.com' });
    expect(full.status).toBe(429);
    expect(await errorCode(full)).toBe('team_email_invites_full');
    // the same answer for an address that has an account: the refusal does not depend on the address
    const known = await makeUser(ctx, 'user');
    expect(await errorCode(await emailInvite(c.lead, c.id, { email: known.email }))).toBe('team_email_invites_full');
    expect((await emailInvite(c.lead, c.id, { email: 'f0@example.com' })).status).toBe(200); // a re-send
    expect(await memberRow(c.id, known)).toHaveLength(0);

    const d = await startCase(ctx);
    const kn = await Promise.all(Array.from({ length: 3 }, () => makeUser(ctx, 'user')));
    for (let i = 0; i < TEAM_EMAIL_INVITES_PER_DAY - 3; i++) expect((await emailInvite(d.lead, d.id, { email: `u${i}@example.com` })).status).toBe(200);
    for (const k of kn) expect((await emailInvite(d.lead, d.id, { email: k.email })).status).toBe(200);
    const daily = await emailInvite(d.lead, d.id, { email: 'eleventh@example.com' });
    expect(daily.status).toBe(429);
    expect(await errorCode(daily)).toBe('team_email_invite_daily');
    expect(await errorCode(await emailInvite(d.lead, d.id, { email: (await makeUser(ctx, 'user')).email }))).toBe('team_email_invite_daily');
    ctx.advance(DAY + 1000);
    expect((await emailInvite(d.lead, d.id, { email: 'eleventh@example.com' })).status).toBe(200);
  });

  it('409 team_full when the case already has 20 members, whatever the address', async () => {
    const c = await startCase(ctx);
    const people = await Promise.all(Array.from({ length: TEAM_MEMBERS_MAX }, () => makeUser(ctx, 'user')));
    const values = people.map((p) => sql`(${c.id}, ${p.id}, 'viewer', ${ctx.now()})`);
    await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values ${sql.join(values, sql`, `)}`);
    for (const email of ['new@example.com', people[0]!.email, (await makeUser(ctx, 'user')).email]) {
      const res = await emailInvite(c.lead, c.id, { email });
      expect(res.status).toBe(409);
      expect(await errorCode(res)).toBe('team_full');
    }
    expect(await pendingInvites()).toHaveLength(0);
  });

  it('only the lead: a member, a stranger and a removed member get the single 404; 422 for a bad body; 401 without a login', async () => {
    const { c, a } = await team();
    const stranger = await makeUser(ctx, 'user');
    for (const u of [a, stranger]) {
      const res = await emailInvite(u, c.id, { email: 'x@example.com' });
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('team_case_gone');
    }
    for (const body of [{ email: 'nope' }, { email: 'a@b.co', role: 'lead' }, { email: 'a@b.co', stageGrant: 'short' }, { email: 'a@b.co', suggestionId: 'x' }, { email: 'a@b.co', extra: 1 }, {}]) {
      expect((await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/email-invites`, body)).status, JSON.stringify(body)).toBe(422);
    }
    expect((await call(ctx, null, 'POST', `/v1/team-cases/${c.id}/email-invites`, { email: 'a@b.co', role: 'viewer' })).status).toBe(401);
    expect(await pendingInvites()).toHaveLength(0);
    expect(ctx.mailer.sent).toHaveLength(0);
  });

  it('a failing mailer never fails the request: the invitation stays', async () => {
    const c = await startCase(ctx);
    ctx.mailer.failWhen = () => true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await emailInvite(c.lead, c.id, { email: 'down@example.com' })).status).toBe(200);
    expect(await pendingInvites()).toHaveLength(1);
  });
});

describe('DELETE /v1/team-cases/:id/email-invites/:iid', () => {
  it('the lead revokes a pending invitation (idempotent); others get the single 404; an unknown id changes nothing; a revoked invitation is not claimed', async () => {
    const { c, a } = await team();
    await emailInvite(c.lead, c.id, { email: 'pending@example.com' });
    const [inv] = await pendingInvites();
    const del = (u: TestUser, iid: string) => call(ctx, u.token, 'DELETE', `/v1/team-cases/${c.id}/email-invites/${iid}`);
    expect((await del(a, inv!.id)).status).toBe(404);
    expect((await pendingInvites())[0]!.revoked_at).toBeNull();
    expect(await json(await del(c.lead, inv!.id))).toEqual({ ok: true });
    expect((await pendingInvites())[0]!.revoked_at).toBe(ctx.now());
    ctx.advance(1000);
    expect((await del(c.lead, inv!.id)).status).toBe(200);
    expect((await pendingInvites())[0]!.revoked_at).toBe(ctx.now() - 1000);
    expect((await del(c.lead, randomUUID())).status).toBe(200);
    expect((await del(c.lead, 'x')).status).toBe(200);
    // after the revoke the address can be invited again and a verified account with it is not claimed from the revoked row
    const late = await makeUser(ctx, 'user', { email: 'pending@example.com' });
    await call(ctx, late.token, 'GET', '/v1/team-cases');
    expect(await memberRow(c.id, late)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- claiming

describe('claiming an invitation by e-mail', () => {
  const REGISTER = (email: string) => ({ name: 'Dr Newcomer', phone: '01012345678', email, password: 'goodpass1' });
  const register = (email: string) => ctx.app.request('/v1/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(REGISTER(email)) });
  const verify = async (email: string) => {
    const mail = ctx.mailer.lastTo(email)!;
    const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    return ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
  };

  it('registering with the invited address and verifying it turns the invitation into a member (role and grant copied), with a shared_invited notice and the case moved', async () => {
    const c = await startCase(ctx);
    const grant = ct(60);
    await emailInvite(c.lead, c.id, { email: 'Mona@Example.com', role: 'viewer', stageGrant: grant });
    const reg = await register('mona@example.com');
    expect(reg.status).toBe(201);
    const regBody = await json(reg);
    const newcomer = regBody.user as { id: string };
    // registered but not verified: nothing yet
    expect(await rows(ctx, sql`select user_id from team_members`)).toHaveLength(0);
    ctx.advance(5000);
    expect((await verify('mona@example.com')).status).toBe(200);
    const [m] = await rows<MemberRow>(ctx, sql`select * from team_members where team_case_id = ${c.id} and user_id = ${newcomer.id}`);
    expect(m).toMatchObject({ role: 'viewer', stage_grant: grant, invite_id: null, joined_at: ctx.now(), removed_at: null });
    const [inv] = await pendingInvites();
    expect(inv).toMatchObject({ accepted_user_id: newcomer.id, accepted_at: ctx.now(), revoked_at: null });
    const notes = await noticesOf(newcomer.id, 'shared_invited');
    expect(notes).toHaveLength(1);
    expect(teamNoticeDataSchema.parse(dataOf(notes[0]!))).toEqual({ teamCaseId: c.id, fromName: await nameOf(c.lead) });
    expect((await rows<{ changed_at: number }>(ctx, sql`select changed_at from team_cases where id = ${c.id}`))[0]!.changed_at).toBe(ctx.now());
    expect(await rows(ctx, sql`select * from team_key_boxes`)).toHaveLength(0);
    // it is a real membership: the case is in their list and the lead's open answer lists them
    const token = regBody.accessToken as string;
    const list = await json(await call(ctx, token, 'GET', '/v1/team-cases'));
    expect(list.joined.map((x: { id: string }) => x.id)).toEqual([c.id]);
    // claiming again changes nothing
    await verify('mona@example.com').catch(() => undefined);
    await claimEmailInvites(ctx.db, newcomer.id, ctx.now());
    expect(await noticesOf(newcomer.id, 'shared_invited')).toHaveLength(1);
    expect(await rows(ctx, sql`select user_id from team_members where user_id = ${newcomer.id}`)).toHaveLength(1);
    expect((await json(await emailInvite(c.lead, c.id, { email: 'mona@example.com' }))).sent).toBe(true);
  });

  it('lazily: an existing account whose address becomes verified later gets it on the next case list (once), in the same answer', async () => {
    const c = await startCase(ctx);
    const late = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    await emailInvite(c.lead, c.id, { email: late.email });
    expect((await json(await call(ctx, late.token, 'GET', '/v1/team-cases'))).joined).toEqual([]);
    await ctx.db.run(sql`update users set email_verified_at = ${ctx.now()} where id = ${late.id}`);
    const list = await json(await call(ctx, late.token, 'GET', '/v1/team-cases'));
    expect(list.joined.map((x: { id: string }) => x.id)).toEqual([c.id]);
    await call(ctx, late.token, 'GET', '/v1/team-cases');
    expect(await noticesOf(late.id, 'shared_invited')).toHaveLength(1);
    expect(await memberRow(c.id, late)).toHaveLength(1);
  });

  it('is skipped (and stays live) for the lead\'s own address, an expired invitation, a dead case and a full case; a case the account already belongs to is only marked accepted', async () => {
    const c = await startCase(ctx);
    // the lead's own address, written straight in
    await ctx.db.run(sql`insert into team_email_invites (id, team_case_id, email, role, by_user_id, created_at, expires_at) values (${randomUUID()}, ${c.id}, ${c.lead.email}, 'viewer', ${c.lead.id}, ${ctx.now()}, ${ctx.now() + DAY})`);
    await call(ctx, c.lead.token, 'GET', '/v1/team-cases');
    expect(await rows(ctx, sql`select user_id from team_members`)).toHaveLength(0);
    expect((await pendingInvites())[0]!.accepted_at).toBeNull();

    const user = await makeUser(ctx, 'user');
    const full = await startCase(ctx);
    const people = await Promise.all(Array.from({ length: TEAM_MEMBERS_MAX }, () => makeUser(ctx, 'user')));
    await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values ${sql.join(people.map((p) => sql`(${full.id}, ${p.id}, 'viewer', ${ctx.now()})`), sql`, `)}`);
    const expired = await startCase(ctx);
    const member = await startCase(ctx);
    await ctx.db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${member.id}, ${user.id}, 'viewer', ${ctx.now()})`);
    const insert = (caseId: string, expiresAt: number, by: TestUser) =>
      ctx.db.run(sql`insert into team_email_invites (id, team_case_id, email, role, by_user_id, created_at, expires_at) values (${randomUUID()}, ${caseId}, ${user.email}, 'contributor', ${by.id}, ${ctx.now()}, ${expiresAt})`);
    await insert(full.id, ctx.now() + DAY, full.lead);
    await insert(expired.id, ctx.now() - 1000, expired.lead);
    await insert(member.id, ctx.now() + DAY, member.lead);
    ctx.advance(1000);
    await call(ctx, user.token, 'GET', '/v1/team-cases');
    expect(await memberRow(full.id, user)).toHaveLength(0);
    expect(await memberRow(expired.id, user)).toHaveLength(0);
    expect((await memberRow(member.id, user))[0]!.role).toBe('viewer'); // not replaced
    expect(await noticesOf(user.id, 'shared_invited')).toHaveLength(0);
    const states = await rows<{ team_case_id: string; accepted_at: number | null }>(ctx, sql`select team_case_id, accepted_at from team_email_invites where email = ${user.email}`);
    expect(Object.fromEntries(states.map((r) => [r.team_case_id, r.accepted_at !== null]))).toEqual({ [full.id]: false, [expired.id]: false, [member.id]: true });
    // a slot frees up: the next list claims it
    await ctx.db.run(sql`update team_members set removed_at = ${ctx.now()} where team_case_id = ${full.id} and user_id = ${people[0]!.id}`);
    await call(ctx, user.token, 'GET', '/v1/team-cases');
    expect(await memberRow(full.id, user)).toHaveLength(1);
  });

  it('an invitation of a lead whose case ended is not claimed and the rows go with the case', async () => {
    const c = await startCase(ctx);
    await emailInvite(c.lead, c.id, { email: 'gone@example.com' });
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`);
    expect(await pendingInvites()).toHaveLength(0);
    expect(await rows(ctx, sql`select id from team_suggestions`)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- cleanup

describe('the weekly clean-up of the e-mail guard and the invitations', () => {
  it('deletes guard rows older than 7 days and revokes invitations that ran out, and nothing else', async () => {
    const c = await startCase(ctx);
    await emailInvite(c.lead, c.id, { email: 'a@example.com' });
    await emailInvite(c.lead, c.id, { email: 'b@example.com' });
    expect(await mailLog()).toHaveLength(2);
    ctx.advance(6 * DAY);
    await pruneTeamNetwork(ctx.db, ctx.now());
    expect(await mailLog()).toHaveLength(2);
    expect((await pendingInvites()).every((r) => r.revoked_at === null)).toBe(true);
    ctx.advance(DAY + 1000);
    await pruneTeamNetwork(ctx.db, ctx.now());
    expect(await mailLog()).toHaveLength(0);
    expect((await pendingInvites()).every((r) => r.revoked_at === null)).toBe(true); // 7 days: not yet 14
    ctx.advance(8 * DAY);
    await emailInvite(c.lead, c.id, { email: 'fresh@example.com' }).catch(() => undefined);
    await pruneTeamNetwork(ctx.db, ctx.now());
    const states = Object.fromEntries((await pendingInvites()).map((r) => [r.email, r.revoked_at !== null]));
    expect(states).toMatchObject({ 'a@example.com': true, 'b@example.com': true });
  });
});

// ---------------------------------------------------------------- privacy

describe('privacy of the network routes', () => {
  const MARKER = 'PATIENT_MARKER_Zq7xK';
  const KEYLIKE = /[A-Za-z0-9_-]{32,}/;

  it('no notice, e-mail or new table row holds a marker or anything that looks like a key; the marker is only found in the ciphertext stage-grant columns', async () => {
    const { c, a, b } = await team();
    const grant = `${MARKER}${ct(30)}`;
    const target = await makeUser(ctx, 'user');
    const known = await makeUser(ctx, 'user');
    await turn(a, c.id, [b.id, c.lead.id]);
    await comment(a, c.id, { mentions: [b.id], stageId: 'p:1' });
    await suggest(a, c.id, { userId: target.id });
    await suggest(b, c.id, { email: 'someone@example.com' });
    await emailInvite(c.lead, c.id, { email: 'foreign@example.com', stageGrant: grant });
    await emailInvite(c.lead, c.id, { email: known.email, stageGrant: grant, role: 'viewer' });
    expect(ctx.mailer.sent.length).toBeGreaterThanOrEqual(4);
    for (const m of ctx.mailer.sent) {
      for (const text of [m.subject, m.text, m.html]) {
        expect(text).not.toContain(MARKER);
        expect(text.replace(/https?:\/\/\S+/g, '')).not.toMatch(KEYLIKE);
      }
      expect(m.text).not.toMatch(/#|key=/);
      expect(m.text).not.toMatch(/tooth|patient name|comment|photo/i);
    }
    const notes = await rows<{ type: string; data: string }>(ctx, sql`select type, data from notifications where type in ('shared_turn', 'shared_mention', 'shared_suggested', 'shared_invited')`);
    expect(new Set(notes.map((n) => n.type))).toEqual(new Set(['shared_turn', 'shared_mention', 'shared_suggested', 'shared_invited']));
    for (const n of notes) {
      expect(n.data).not.toContain(MARKER);
      expect(n.data).not.toMatch(KEYLIKE);
      const data = dataOf(n);
      expect(Object.keys(data).every((k) => ['teamCaseId', 'fromName', 'stageId'].includes(k)), n.type).toBe(true);
      expect(teamNoticeDataSchema.parse(data)).toEqual(data);
      if (n.type !== 'shared_mention') expect('stageId' in data).toBe(false);
    }
    for (const table of ['team_suggestions', 'team_email_invites', 'team_mail_log']) {
      const info = await rows<{ name: string }>(ctx, sql.raw(`pragma table_info('${table}')`));
      for (const col of info) {
        const [r] = await rows<{ n: number }>(ctx, sql.raw(`select count(*) as n from "${table}" where instr(cast("${col.name}" as text), '${MARKER}') > 0`));
        expect(r!.n, `${table}.${col.name}`).toBe(col.name === 'stage_grant' && table === 'team_email_invites' ? 2 : 0);
      }
    }
    const [members] = await rows<{ n: number }>(ctx, sql`select count(*) as n from team_members where instr(coalesce(stage_grant, ''), ${MARKER}) > 0`);
    expect(members!.n).toBe(1);
  });

  it('the new routes echo nothing the client sent and log no address or key', async () => {
    const { c, a } = await team();
    const logs: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    const key = randomBytes(32).toString('base64url');
    const answers = [
      await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/email-invites`, { email: `${MARKER}@example.com`, role: 'viewer', key }),
      await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/email-invites`, { email: 'valid@example.com', role: 'viewer', [MARKER]: key }),
      await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/suggestions`, { email: MARKER }),
      await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/turn`, { userIds: [MARKER] }),
      await call(ctx, a.token, 'POST', `/v1/team-cases/${MARKER}/turn`, { userIds: [c.lead.id] }),
      await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind: 'comment', data: ct(), mentions: [MARKER], stageId: key }),
    ];
    for (const res of answers) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      const text = await res.text();
      expect(text).not.toContain(MARKER);
      expect(text).not.toContain(key);
    }
    // the access line shows the path that was asked for; everything else must be free of what the client sent
    const accessLine = /^(?:(?:GET|POST|PUT|PATCH|DELETE) \/v1\/\S* \d{3} \d+ms|\{"method":"(?:GET|POST|PUT|PATCH|DELETE)","path":"\/v1\/[^"]*"(?:,"status":\d+)(?:,"ms":\d+)(?:,"traceId":"[^"]*")?(?:,"sessionId":"[^"]*")?(?:,"clientTraceId":"[^"]*")?\})$/;
    expect(logs.filter((line) => !accessLine.test(line)).join('\n')).not.toContain(MARKER);
    expect(logs.join('\n')).not.toContain(key);
  });
});

// ---------------------------------------------------------------- mail text

describe('the e-mails', () => {
  it('all three are bilingual, have one button to the right place, escape the sender\'s name and never double a title', () => {
    const job = { to: 'x@example.com', fromName: 'Dr. Sara <b>Adel</b>', teamCaseId: 'AAAAAAAAAAAAAAAA' } as const;
    const turnMail = buildTeamMail({ ...job, kind: 'turn' }, 'https://app.example.com/');
    const addedMail = buildTeamMail({ ...job, kind: 'added' }, 'https://app.example.com');
    const inviteMail = buildTeamMail({ ...job, kind: 'invite' }, 'https://app.example.com');
    expect(turnMail.text).toContain('Dr Sara <b>Adel</b> finished a stage on a case you share. Your part is next.');
    expect(turnMail.html).toContain('Dr Sara &lt;b&gt;Adel&lt;/b&gt;');
    expect(turnMail.html).not.toContain('<b>');
    expect(turnMail.text).toContain('https://app.example.com/cases/shared/AAAAAAAAAAAAAAAA');
    expect(addedMail.text).toContain('Dr Sara <b>Adel</b> added you to a case on CaseCapture.');
    expect(inviteMail.text).toContain('https://app.example.com/register?src=team');
    expect(inviteMail.text).not.toContain('AAAAAAAAAAAAAAAA');
    for (const m of [turnMail, addedMail, inviteMail]) {
      expect(m.subject).toMatch(/\/ [؀-ۿ]/);
      expect(m.text).toMatch(/[؀-ۿ]/);
      expect(m.html.match(/<a /g)).toHaveLength(1);
      expect(m.html).not.toMatch(/<img|<script|<iframe/i);
    }
    expect(teamMailUrl('invite', 'https://x.test', 'AAAAAAAAAAAAAAAA')).toBe('https://x.test/register?src=team');
  });
});

// keep the imports honest for helpers used only by some groups
void addByName;
void boxOf;
void appendEntry;
void ({} as SharedCase);
