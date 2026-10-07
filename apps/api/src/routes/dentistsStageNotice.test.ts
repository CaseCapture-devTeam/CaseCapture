import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { STAGE_NOTICE_DAILY_MAX } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, syncEvents, type TestUser } from '../test/adminHelpers.js';
import { accept, appendEntry, invite, payFor, startCase } from '../test/teamHelpers.js';

const DAY = 86_400_000;
/** 2030-01-01 10:00 UTC: a fixed morning so "the same UTC day" and "the next UTC day" are easy to build. */
const MORNING = Date.UTC(2030, 0, 1, 10, 0, 0);

const notify = (ctx: TestContext, from: TestUser | null, targetId: string, body: unknown = { stageTitle: 'Orthodontics' }) =>
  api(ctx, from?.token ?? null, `/v1/dentists/${targetId}/stage-notice`, { body });

interface NoticeRow {
  id: string;
  user_id: string;
  type: string;
  data: string;
  actor_id: string | null;
  created_at: number;
}
const rows = (ctx: TestContext) => ctx.db.all<NoticeRow>(sql`select id, user_id, type, data, actor_id, created_at from notifications where type = 'stage_specialist' order by created_at, id`);
const setFindable = async (ctx: TestContext, u: TestUser, value: boolean) => {
  const res = await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'findable', value }] } });
  expect(res.status).toBe(200);
};

async function setup(opts: { senderName?: string } = {}) {
  const ctx = await createTestContext({ simpleCatalogue: true });
  ctx.setNow(MORNING);
  const sender = await makeUser(ctx, 'user', { name: opts.senderName ?? 'Dr Mona Adel' });
  const colleague = await makeUser(ctx, 'user', { name: 'Sara Hassan' });
  return { ctx, sender, colleague };
}

describe('POST /v1/dentists/:id/stage-notice', () => {
  it('needs a login', async () => {
    const { ctx, colleague } = await setup();
    expect((await notify(ctx, null, colleague.id)).status).toBe(401);
    expect(await rows(ctx)).toEqual([]);
  });

  it('writes ONE notice for the colleague holding only the sender name and the stage title; the answer is exactly { sent: true } and is never cached', async () => {
    const { ctx, sender, colleague } = await setup();
    const res = await notify(ctx, sender, colleague.id, { stageTitle: 'Orthodontics' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ sent: true });
    const list = await rows(ctx);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ user_id: colleague.id, type: 'stage_specialist', actor_id: sender.id, created_at: MORNING });
    expect(JSON.parse(list[0]!.data)).toEqual({ fromName: 'Dr Mona Adel', stageTitle: 'Orthodontics' });
    expect(Object.keys(JSON.parse(list[0]!.data)).sort()).toEqual(['fromName', 'stageTitle']);
  });

  it('keeps Arabic names and titles as they are', async () => {
    const { ctx, sender, colleague } = await setup({ senderName: 'د. منى عادل' });
    expect((await notify(ctx, sender, colleague.id, { stageTitle: 'تقويم الأسنان' })).status).toBe(200);
    expect(JSON.parse((await rows(ctx))[0]!.data)).toEqual({ fromName: 'د. منى عادل', stageTitle: 'تقويم الأسنان' });
  });

  it('the colleague sees the notice in their list, as the new kind with the two fields, and the sender id is nowhere in it', async () => {
    const { ctx, sender, colleague } = await setup();
    await notify(ctx, sender, colleague.id, { stageTitle: 'Endodontics' });
    const list = await api(ctx, colleague.token, '/v1/notifications');
    expect(list.status).toBe(200);
    const body = await json(list);
    expect(body.unreadCount).toBe(1);
    expect(body.notifications).toHaveLength(1);
    expect(body.notifications[0]).toMatchObject({ type: 'stage_specialist', data: { fromName: 'Dr Mona Adel', stageTitle: 'Endodontics' }, readAt: null });
    expect(Object.keys(body.notifications[0]).sort()).toEqual(['createdAt', 'data', 'id', 'readAt', 'type']);
    expect(JSON.stringify(body)).not.toContain(sender.id);
    // The sync answer (the bell's other way in) is the same.
    const sync = await syncEvents(ctx, colleague.token, []);
    expect(sync.status).toBe(200);
    const synced = await json(sync);
    expect(synced.notifications).toHaveLength(1);
    expect(JSON.stringify(synced)).not.toContain(sender.id);
    // The sender gets nothing.
    expect((await json(await api(ctx, sender.token, '/v1/notifications'))).notifications).toEqual([]);
  });

  it('the four team-case notices (joined, activity, removed, invited) are listed the same way: five fields, the two or three data keys, and nobody id', async () => {
    const { ctx, sender: lead, colleague } = await setup();
    const c = await startCase(ctx, { user: lead, ref: await payFor(ctx, lead) });
    await invite(ctx, c, { role: 'contributor', forUserId: colleague.id });
    const bound = await api(ctx, colleague.token, '/v1/notifications');
    const inviteId = (await ctx.db.all<{ id: string }>(sql`select id from team_invites`))[0]!.id;
    expect((await accept(ctx, colleague, inviteId)).status).toBe(200);
    expect((await appendEntry(ctx, colleague, c.id, 'comment')).status).toBe(201);
    await api(ctx, lead.token, `/v1/team-cases/${c.id}/members/${colleague.id}`, { method: 'DELETE' });
    const lists = [await json(bound), await json(await api(ctx, colleague.token, '/v1/notifications')), await json(await api(ctx, lead.token, '/v1/notifications'))];
    const seen = new Set<string>();
    for (const body of lists) {
      for (const n of body.notifications) {
        seen.add(n.type);
        expect(Object.keys(n).sort()).toEqual(['createdAt', 'data', 'id', 'readAt', 'type']);
        expect(Object.keys(n.data).every((k) => ['teamCaseId', 'fromName', 'kind'].includes(k))).toBe(true);
      }
      expect(JSON.stringify(body)).not.toContain(lead.id);
      expect(JSON.stringify(body)).not.toContain(colleague.id);
    }
    expect([...seen].sort()).toEqual(['shared_activity', 'shared_invited', 'shared_joined', 'shared_removed']);
    // the bell's other way in (the sync answer) hides the sender as well
    const synced = JSON.stringify(await json(await syncEvents(ctx, colleague.token, [])));
    expect(synced).not.toContain(lead.id);
    expect(synced).toContain('shared_removed');
  });

  it('the stage title is trimmed and kept up to 80 characters; longer, empty or blank is refused (422)', async () => {
    const { ctx, sender, colleague } = await setup();
    expect((await notify(ctx, sender, colleague.id, { stageTitle: '   Surgery  ' })).status).toBe(200);
    expect(JSON.parse((await rows(ctx))[0]!.data).stageTitle).toBe('Surgery');
    const other = await makeUser(ctx, 'user', { name: 'Lina Adel' });
    expect((await notify(ctx, sender, other.id, { stageTitle: 'x'.repeat(80) })).status).toBe(200);
    expect((await notify(ctx, sender, other.id, { stageTitle: 'x'.repeat(81) })).status).toBe(422);
    expect((await notify(ctx, sender, other.id, { stageTitle: '   ' })).status).toBe(422);
    expect((await notify(ctx, sender, other.id, {})).status).toBe(422);
    expect((await notify(ctx, sender, other.id, { stageTitle: 5 })).status).toBe(422);
    expect((await notify(ctx, sender, other.id, 'not an object')).status).toBe(422);
    expect(await rows(ctx)).toHaveLength(2);
  });

  it('the body is strict: a patient name, a case id, a note or any other field is refused (422) and nothing is written', async () => {
    const { ctx, sender, colleague } = await setup();
    for (const extra of [{ patientName: 'Ahmed Ali' }, { caseId: 'abc123' }, { note: 'root canal' }, { userId: colleague.id }, { fromName: 'Someone Else' }]) {
      const res = await notify(ctx, sender, colleague.id, { stageTitle: 'Endodontics', ...extra });
      expect(res.status).toBe(422);
      expect(JSON.stringify(await json(res))).not.toContain('Ahmed');
    }
    const res = await api(ctx, sender.token, `/v1/dentists/${colleague.id}/stage-notice`, { method: 'POST', body: undefined });
    expect(res.status).toBe(422);
    expect(await rows(ctx)).toEqual([]);
  });

  it('answers the SAME 404 for an unknown id, a colleague who switched "find me" off, a suspended account, staff, yourself and an id that is not a UUID', async () => {
    const { ctx, sender } = await setup();
    const hidden = await makeUser(ctx, 'user', { name: 'Hidden One' });
    await setFindable(ctx, hidden, false);
    const suspended = await makeUser(ctx, 'user', { name: 'Suspended One', status: 'suspended' });
    const owner = await makeUser(ctx, 'owner', { name: 'Owner One' });
    const support = await makeUser(ctx, 'support', { name: 'Support One' });
    const answers: unknown[] = [];
    for (const id of [randomUUID(), hidden.id, suspended.id, owner.id, support.id, sender.id, 'not-a-uuid', '1; drop table users']) {
      const res = await notify(ctx, sender, encodeURIComponent(id));
      expect(res.status).toBe(404);
      answers.push(await json(res));
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect((answers[0] as { error: { code: string } }).error.code).toBe('dentist_not_found');
    expect(await rows(ctx)).toEqual([]);
  });

  it('a colleague who switches "find me" back on can be notified again', async () => {
    const { ctx, sender, colleague } = await setup();
    await setFindable(ctx, colleague, false);
    expect((await notify(ctx, sender, colleague.id)).status).toBe(404);
    ctx.advance(1000);
    await setFindable(ctx, colleague, true);
    expect((await notify(ctx, sender, colleague.id)).status).toBe(200);
  });

  it('a suspended sender is refused and writes nothing', async () => {
    const { ctx, sender, colleague } = await setup();
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${sender.id}`);
    expect((await notify(ctx, sender, colleague.id)).status).toBe(403);
    expect(await rows(ctx)).toEqual([]);
  });

  it('a repeat to the same colleague on the same UTC day answers 200 { sent: false } and writes nothing; the next UTC day sends again; another colleague is separate', async () => {
    const { ctx, sender, colleague } = await setup();
    const other = await makeUser(ctx, 'user', { name: 'Omar Zaki' });
    expect(await json(await notify(ctx, sender, colleague.id))).toEqual({ sent: true });
    ctx.advance(60_000);
    const repeat = await notify(ctx, sender, colleague.id, { stageTitle: 'A different stage' });
    expect(repeat.status).toBe(200);
    expect(await json(repeat)).toEqual({ sent: false });
    expect(await rows(ctx)).toHaveLength(1);
    // Another colleague the same day is a new notice.
    expect(await json(await notify(ctx, sender, other.id))).toEqual({ sent: true });
    // Another sender to the same colleague the same day is a new notice.
    const second = await makeUser(ctx, 'user', { name: 'Second Sender' });
    expect(await json(await notify(ctx, second, colleague.id))).toEqual({ sent: true });
    // The next UTC day (14 hours later, only ~14 hours after the first one) is a new day.
    ctx.setNow(Date.UTC(2030, 0, 2, 0, 5, 0));
    expect(await json(await notify(ctx, sender, colleague.id))).toEqual({ sent: true });
    expect(await rows(ctx)).toHaveLength(4);
  });

  it('a notice sent late on one UTC day does not block the first minutes of the next', async () => {
    const { ctx, sender, colleague } = await setup();
    ctx.setNow(Date.UTC(2030, 0, 1, 23, 59, 0));
    expect((await json(await notify(ctx, sender, colleague.id))).sent).toBe(true);
    ctx.setNow(Date.UTC(2030, 0, 2, 0, 1, 0));
    expect((await json(await notify(ctx, sender, colleague.id))).sent).toBe(true);
  });

  it('allows 20 notices in a rolling day, then 429 stage_notice_limit; a repeat to someone already notified is still 200 { sent: false }; the day rolls on', async () => {
    const { ctx, sender } = await setup();
    const colleagues: TestUser[] = [];
    for (let i = 0; i < STAGE_NOTICE_DAILY_MAX + 1; i += 1) colleagues.push(await makeUser(ctx, 'user', { name: `Colleague ${i}` }));
    // Under the 10-a-minute limit: two taps per 61 seconds.
    for (let i = 0; i < STAGE_NOTICE_DAILY_MAX; i += 1) {
      if (i % 5 === 0) ctx.advance(61_000);
      expect(await json(await notify(ctx, sender, colleagues[i]!.id))).toEqual({ sent: true });
    }
    ctx.advance(61_000);
    const over = await notify(ctx, sender, colleagues[STAGE_NOTICE_DAILY_MAX]!.id);
    expect(over.status).toBe(429);
    expect((await json(over)).error.code).toBe('stage_notice_limit');
    expect(await rows(ctx)).toHaveLength(STAGE_NOTICE_DAILY_MAX);
    expect(await json(await notify(ctx, sender, colleagues[0]!.id))).toEqual({ sent: false });
    // Another dentist has their own cap.
    const other = await makeUser(ctx, 'user', { name: 'Other Sender' });
    expect((await notify(ctx, other, colleagues[STAGE_NOTICE_DAILY_MAX]!.id)).status).toBe(200);
    // 24 hours after the first notice the oldest ones fall out of the rolling day.
    ctx.setNow(MORNING + DAY + 5 * 61_000);
    expect(await json(await notify(ctx, sender, colleagues[STAGE_NOTICE_DAILY_MAX]!.id))).toEqual({ sent: true });
  });

  it('allows 10 taps a minute per dentist, then 429 rate_limited; another dentist and the next minute are fine', async () => {
    const { ctx, sender, colleague } = await setup();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await notify(ctx, sender, colleague.id)).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
    expect(statuses[10]).toBe(429);
    const other = await makeUser(ctx, 'user', { name: 'Other Sender' });
    expect((await notify(ctx, other, colleague.id)).status).toBe(200);
    ctx.advance(61_000);
    expect((await notify(ctx, sender, colleague.id)).status).toBe(200);
  });

  it('two taps at the very same moment write one notice', async () => {
    const { ctx, sender, colleague } = await setup();
    const [a, b] = await Promise.all([notify(ctx, sender, colleague.id), notify(ctx, sender, colleague.id)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await rows(ctx)).toHaveLength(1);
    expect([(await json(a)).sent, (await json(b)).sent].sort()).toEqual([false, true]);
  });

  it('deleting the sender\'s account keeps the notice (with the name it already carries) and forgets who sent it', async () => {
    const { ctx, sender, colleague } = await setup();
    await notify(ctx, sender, colleague.id);
    await ctx.db.run(sql`delete from users where id = ${sender.id}`);
    const list = await rows(ctx);
    expect(list).toHaveLength(1);
    expect(list[0]!.actor_id).toBeNull();
    expect(JSON.parse(list[0]!.data).fromName).toBe('Dr Mona Adel');
  });
});
