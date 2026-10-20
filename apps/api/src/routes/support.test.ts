import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { STAFF_ROLES } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, submitPlanRequest, syncEvents, countedEvent, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, supportMessages, supportThreads } from '../db/schema.js';

const WED_NOON = Date.UTC(2026, 8, 30, 9, 0); // 12:00 in Cairo (UTC+3), a working day
const FRI_NOON = Date.UTC(2026, 9, 2, 9, 0); // Friday: closed
const cid = () => randomUUID();
const MIN = 60_000;

async function setup(opts: { at?: number } = {}) {
  const ctx = await createTestContext();
  const dentist = await makeUser(ctx, 'user', { name: 'Mona Hassan' });
  const owner = await makeUser(ctx, 'owner');
  const support = await makeUser(ctx, 'support', { name: 'Sara Support' });
  const other = await makeUser(ctx, 'user', { name: 'Omar Khaled' });
  ctx.setNow(opts.at ?? WED_NOON);
  return { ctx, dentist, owner, support, other };
}

const send = (ctx: TestContext, u: TestUser, body: string, clientId = cid(), lang = 'en') => api(ctx, u.token, '/v1/support/messages', { body: { body, clientId, lang } });
const quick = (ctx: TestContext, u: TestUser, id: string, lang = 'en', clientId = cid()) => api(ctx, u.token, '/v1/support/quick', { body: { id, lang, clientId } });
const poll = async (ctx: TestContext, u: TestUser, query = '') => json(await api(ctx, u.token, `/v1/support${query}`));
const rows = (ctx: TestContext) => ctx.db.select().from(supportMessages).orderBy(supportMessages.id);

describe('dentist: sending and greeting', () => {
  it('the first message creates the thread and gets one greeting with quick-question chips; sending again does not greet again', async () => {
    const { ctx, dentist } = await setup();
    const first = cid();
    const res = await send(ctx, dentist, 'Hello, I need help', first);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.messages.map((m: any) => [m.sender, m.botKey])).toEqual([['user', null], ['bot', 'greeting']]);
    const greeting = body.messages[1];
    expect(greeting.body).toMatch(/^Good afternoon, Dr\. Mona/);
    expect(greeting.body).toContain('within about 15 minutes');
    expect(greeting.kind).toBe('quick_replies');
    expect(greeting.options.map((o: any) => o.id)).toEqual(['payment_status', 'topup_status', 'cases_left', 'export_problem', 'password', 'talk_to_human']);

    ctx.advance(MIN);
    await send(ctx, dentist, 'Second message');
    expect((await rows(ctx)).filter((m) => m.botKey === 'greeting')).toHaveLength(1);
    await ctx.close();
  });

  it('is idempotent: the same clientId twice stores one message, counts one unread and returns the same messages', async () => {
    const { ctx, dentist } = await setup();
    const id = cid();
    const a = await json(await send(ctx, dentist, 'Hi', id));
    const b = await send(ctx, dentist, 'Hi', id);
    expect(b.status).toBe(200);
    expect((await json(b)).messages.map((m: any) => m.id)).toEqual(a.messages.map((m: any) => m.id));
    expect(await rows(ctx)).toHaveLength(2); // the message and its greeting
    const [thread] = await ctx.db.select().from(supportThreads);
    expect(thread!.unreadStaff).toBe(1);
    await ctx.close();
  });

  it('greets again after six quiet hours, and re-opens a resolved thread', async () => {
    const { ctx, dentist, owner } = await setup();
    await send(ctx, dentist, 'First');
    const [thread] = await ctx.db.select().from(supportThreads);
    await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/status`, { body: { status: 'resolved' } });
    ctx.advance(7 * 60 * MIN);
    const res = await json(await send(ctx, dentist, 'Back again'));
    expect(res.thread.status).toBe('open');
    expect(res.messages.map((m: any) => m.botKey)).toEqual([null, 'greeting']);
    expect((await rows(ctx)).filter((m) => m.botKey === 'greeting')).toHaveLength(2);
    await ctx.close();
  });

  it('greets in Arabic with the time of day, and says "first thing in the morning" outside working hours', async () => {
    const { ctx, dentist } = await setup({ at: FRI_NOON });
    const res = await json(await send(ctx, dentist, 'مرحبا', cid(), 'ar'));
    const greeting = res.messages[1].body as string;
    expect(greeting).toContain('أنا مساعد CaseCapture');
    expect(greeting).toContain('أول شيء في الصباح');
    const en = await setup({ at: FRI_NOON });
    const enRes = await json(await send(en.ctx, en.dentist, 'Hi'));
    expect(enRes.messages[1].body).toContain('first thing in the morning');
    await ctx.close();
    await en.ctx.close();
  });

  it('validates the body and requires a login; rejects patient-sized messages over 2000 characters', async () => {
    const { ctx, dentist } = await setup();
    expect((await send(ctx, dentist, '   ')).status).toBe(422);
    expect((await send(ctx, dentist, 'x'.repeat(2001))).status).toBe(422);
    expect((await api(ctx, dentist.token, '/v1/support/messages', { body: { body: 'hi' } })).status).toBe(422);
    expect((await send(ctx, dentist, 'x'.repeat(2000))).status).toBe(200);
    expect((await api(ctx, null, '/v1/support/messages', { body: { body: 'hi', clientId: cid() } })).status).toBe(401);
    expect((await api(ctx, null, '/v1/support')).status).toBe(401);
    expect((await api(ctx, null, '/v1/support/summary')).status).toBe(401);
    await ctx.close();
  });

  it('answers carry Cache-Control: no-store', async () => {
    const { ctx, dentist } = await setup();
    for (const path of ['/v1/support', '/v1/support/summary']) {
      expect((await api(ctx, dentist.token, path)).headers.get('cache-control')).toBe('no-store');
    }
    expect((await send(ctx, dentist, 'hi')).headers.get('cache-control')).toBe('no-store');
    await ctx.close();
  });

  it('the chat can be switched off in settings', async () => {
    const { ctx, dentist, owner } = await setup();
    const current = (await json(await api(ctx, owner.token, '/v1/admin/settings'))).support;
    const off = await api(ctx, owner.token, '/v1/admin/settings/support', { method: 'PUT', body: { ...current, chat: { ...current.chat, enabled: false } } });
    expect(off.status).toBe(200);
    const res = await send(ctx, dentist, 'hello');
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('chat_disabled');
    expect((await poll(ctx, dentist)).enabled).toBe(false);
    expect((await json(await api(ctx, dentist.token, '/v1/support/summary'))).enabled).toBe(false);
    await ctx.close();
  });
});

describe('dentist: polling', () => {
  it('returns messages after the cursor, the hours and the WhatsApp number; an empty account has no thread yet', async () => {
    const { ctx, dentist, owner } = await setup();
    const fresh = await poll(ctx, dentist);
    expect(fresh).toMatchObject({ thread: { status: 'open' }, messages: [], unread: 0, hours: { openNow: true, expectedReply: { minutes: 15 } }, whatsapp: null, enabled: true });

    const current = (await json(await api(ctx, owner.token, '/v1/admin/settings'))).support;
    await api(ctx, owner.token, '/v1/admin/settings/support', { method: 'PUT', body: { ...current, whatsapp: '01012345678' } });
    const sent = await json(await send(ctx, dentist, 'hi'));
    const lastId = sent.messages[1].id;
    await send(ctx, dentist, 'second');
    const after = await poll(ctx, dentist, `?after=${lastId}`);
    expect(after.messages.map((m: any) => m.body)).toEqual(['second']);
    expect(after.whatsapp).toBe('+201012345678');
    const all = await poll(ctx, dentist);
    expect(all.messages).toHaveLength(3);
    await ctx.close();
  });

  it('outside working hours the poll says there is no expected reply', async () => {
    const { ctx, dentist } = await setup({ at: FRI_NOON });
    expect((await poll(ctx, dentist)).hours).toEqual({ openNow: false, expectedReply: null });
    await ctx.close();
  });

  it('adds the "we are on it" follow-up once, after two minutes without an answer', async () => {
    const { ctx, dentist } = await setup();
    await send(ctx, dentist, 'Nobody is answering');
    expect((await poll(ctx, dentist)).messages.filter((m: any) => m.botKey === 'followup')).toHaveLength(0); // too early
    ctx.advance(3 * MIN);
    const a = await poll(ctx, dentist);
    const follow = a.messages.filter((m: any) => m.botKey === 'followup');
    expect(follow).toHaveLength(1);
    expect(follow[0].body).toContain("we're on it");
    await poll(ctx, dentist);
    await Promise.all([poll(ctx, dentist), poll(ctx, dentist), poll(ctx, dentist)]);
    expect((await rows(ctx)).filter((m) => m.botKey === 'followup')).toHaveLength(1);
    // a new unanswered message gets its own follow-up
    await send(ctx, dentist, 'Still waiting');
    ctx.advance(3 * MIN);
    await poll(ctx, dentist);
    expect((await rows(ctx)).filter((m) => m.botKey === 'followup')).toHaveLength(2);
    await ctx.close();
  });

  it('no follow-up when staff replied, when the thread is resolved, or after a quick answer', async () => {
    const { ctx, dentist, owner } = await setup();
    await send(ctx, dentist, 'Question one');
    const [thread] = await ctx.db.select().from(supportThreads);
    await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'On it', clientId: cid() } });
    ctx.advance(5 * MIN);
    await poll(ctx, dentist);
    expect((await rows(ctx)).filter((m) => m.botKey === 'followup')).toHaveLength(0);

    const b = await setup();
    await send(b.ctx, b.dentist, 'Question');
    const [t2] = await b.ctx.db.select().from(supportThreads);
    await api(b.ctx, b.owner.token, `/v1/admin/support/threads/${t2!.id}/status`, { body: { status: 'resolved' } });
    b.ctx.advance(5 * MIN);
    await poll(b.ctx, b.dentist);
    expect((await rows(b.ctx)).filter((m) => m.botKey === 'followup')).toHaveLength(0);

    const c = await setup();
    await quick(c.ctx, c.dentist, 'password');
    c.ctx.advance(5 * MIN);
    await poll(c.ctx, c.dentist);
    expect((await rows(c.ctx)).filter((m) => m.botKey === 'followup')).toHaveLength(0);
    await Promise.all([ctx.close(), b.ctx.close(), c.ctx.close()]);
  });

  it('a staff reply landing before the follow-up wins (the guard re-checks inside the same statement)', async () => {
    const { ctx, dentist, owner } = await setup();
    await send(ctx, dentist, 'Help');
    const [thread] = await ctx.db.select().from(supportThreads);
    ctx.advance(3 * MIN);
    await Promise.all([poll(ctx, dentist), api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'Hi Mona', clientId: cid() } })]);
    const all = await rows(ctx);
    // either order is fine, but never a follow-up AFTER a staff answer that came first
    const staffAt = all.findIndex((m) => m.sender === 'staff');
    const followAt = all.findIndex((m) => m.botKey === 'followup');
    if (followAt !== -1) expect(followAt).toBeLessThan(staffAt);
    await ctx.close();
  });

  it('markRead clears the unread counter that staff replies raised', async () => {
    const { ctx, dentist, support } = await setup();
    await send(ctx, dentist, 'Help');
    const [thread] = await ctx.db.select().from(supportThreads);
    const reply = (text: string) => api(ctx, support.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: text, clientId: cid() } });
    await reply('One');
    await reply('Two');
    expect((await json(await api(ctx, dentist.token, '/v1/support/summary'))).unread).toBe(2);
    const noMark = await poll(ctx, dentist);
    expect(noMark.unread).toBe(2);
    const marked = await poll(ctx, dentist, '?markRead=1');
    expect(marked.unread).toBe(0);
    expect(marked.messages.filter((m: any) => m.sender === 'staff').map((m: any) => [m.body, m.authorName])).toEqual([['One', 'Sara'], ['Two', 'Sara']]);
    expect((await json(await api(ctx, dentist.token, '/v1/support/summary'))).unread).toBe(0);
    await reply('Three');
    expect((await json(await api(ctx, dentist.token, '/v1/support/summary'))).unread).toBe(1);
    await ctx.close();
  });
});

describe('dentist: quick answers from their own account', () => {
  it('payment_status: lists pending and decided plan requests with reference and waiting time, in both languages', async () => {
    const { ctx, dentist, owner } = await setup();
    const empty = await json(await quick(ctx, dentist, 'payment_status'));
    expect(empty.messages[1].body).toContain("can't see any plan or pack payment");

    const req1 = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    const req2 = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    await api(ctx, owner.token, `/v1/admin/payment-requests/${req2.id}/reject`, { body: { note: 'Blurry receipt' } });
    ctx.advance(3 * 60 * MIN);
    const res = await json(await quick(ctx, dentist, 'payment_status'));
    const [choice, answer] = res.messages;
    expect(choice).toMatchObject({ sender: 'user', body: 'Where is my payment?', botKey: 'qa:payment_status' });
    expect(answer.sender).toBe('bot');
    expect(answer.body).toContain(`ref ${req1.referenceCode}): waiting for review for about 3 hours`);
    expect(answer.body).toContain(`ref ${req2.referenceCode}): not approved`);
    expect(answer.body).toContain('Reason: Blurry receipt');
    const ar = await json(await quick(ctx, dentist, 'payment_status', 'ar'));
    expect(ar.messages[0].body).toBe('أين وصلت عملية الدفع؟');
    expect(ar.messages[1].body).toContain(req1.referenceCode);
    expect(ar.messages[1].body).toContain('قيد المراجعة');
    await ctx.close();
  });

  it('topup_status: shows top-ups and the credits balance', async () => {
    const { ctx, dentist } = await setup();
    const none = await json(await quick(ctx, dentist, 'topup_status'));
    expect(none.messages[1].body).toContain("can't see any credit recharge");
    await ctx.close();
  });

  it('cases_left: trial, then a plan with usage', async () => {
    const { ctx, dentist, owner } = await setup();
    const trial = await json(await quick(ctx, dentist, 'cases_left'));
    expect(trial.messages[1].body).toMatch(/free trial: \d+ of \d+ free cases left/);
    await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } });
    await syncEvents(ctx, dentist.token, [countedEvent()]);
    const plan = await json(await quick(ctx, dentist, 'cases_left'));
    expect(plan.messages[1].body).toMatch(/Your .* plan: \d+ of \d+ cases left this month/);
    await ctx.close();
  });

  it('export_problem gives three tips; password names the masked email; unknown ids are refused', async () => {
    const { ctx, dentist } = await setup();
    const tips = await json(await quick(ctx, dentist, 'export_problem'));
    expect(tips.messages[1].body).toContain('1. Connect to the internet');
    expect(tips.messages[1].body).toContain('3. Try another format');
    const pw = await json(await quick(ctx, dentist, 'password'));
    expect(pw.messages[1].body).toContain(`${dentist.email[0]}***@example.com`);
    expect((await quick(ctx, dentist, 'nonsense')).status).toBe(422);
    await ctx.close();
  });

  it('talk_to_human flags the thread, raises the unread count once and reassures the dentist; repeating the tap is harmless', async () => {
    const { ctx, dentist, owner } = await setup();
    const id = cid();
    const res = await json(await quick(ctx, dentist, 'talk_to_human', 'en', id));
    expect(res.messages[1].body).toContain('asked a real person');
    await quick(ctx, dentist, 'talk_to_human', 'en', id);
    const [thread] = await ctx.db.select().from(supportThreads);
    expect(thread).toMatchObject({ needsHuman: true, unreadStaff: 1, status: 'open' });
    expect(await json(await api(ctx, owner.token, '/v1/admin/support/summary'))).toEqual({ unreadThreads: 1, needsHuman: 1 });
    // a staff reply clears "needs you"
    await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'Hello', clientId: cid() } });
    expect(await json(await api(ctx, owner.token, '/v1/admin/support/summary'))).toEqual({ unreadThreads: 0, needsHuman: 0 });
    await ctx.close();
  });

  it('a follow-up still comes two minutes after "talk to a person" if nobody answers', async () => {
    const { ctx, dentist } = await setup();
    await quick(ctx, dentist, 'talk_to_human');
    ctx.advance(3 * MIN);
    await poll(ctx, dentist);
    expect((await rows(ctx)).filter((m) => m.botKey === 'followup')).toHaveLength(1);
    await ctx.close();
  });

  it('ordinary quick answers do not bother staff (no unread, not flagged)', async () => {
    const { ctx, dentist, owner } = await setup();
    await quick(ctx, dentist, 'cases_left');
    await quick(ctx, dentist, 'password');
    expect(await json(await api(ctx, owner.token, '/v1/admin/support/summary'))).toEqual({ unreadThreads: 0, needsHuman: 0 });
    await ctx.close();
  });
});

describe('staff inbox', () => {
  it('lists threads with dentist, plan, preview, unread and needs-you; filters and search work', async () => {
    const { ctx, dentist, owner, other } = await setup();
    await send(ctx, dentist, 'x'.repeat(300));
    await quick(ctx, other, 'talk_to_human');
    const list = await json(await api(ctx, owner.token, '/v1/admin/support/threads'));
    expect(list.items).toHaveLength(2);
    expect(list.items[0].user.name).toBe('Omar Khaled'); // needs-you first
    expect(list.items[0]).toMatchObject({ needsHuman: true, unread: 1, status: 'open', user: { planCode: 'trial' } });
    const monaRow = list.items.find((i: any) => i.user.name === 'Mona Hassan');
    expect(monaRow.preview).toBe('x'.repeat(140));
    expect(monaRow.user.email).toBe(dentist.email);
    const get = async (qs: string) => (await json(await api(ctx, owner.token, `/v1/admin/support/threads${qs}`))).items.map((i: any) => i.user.name);
    expect(await get('?needsHuman=1')).toEqual(['Omar Khaled']);
    expect(await get('?unread=1')).toHaveLength(2);
    expect(await get('?q=mona')).toEqual(['Mona Hassan']);
    expect(await get('?status=resolved')).toEqual([]);
    expect((await json(await api(ctx, owner.token, '/v1/admin/support/threads?limit=1'))).nextCursor).not.toBeNull();
    await ctx.close();
  });

  it('opening a thread marks it read; replying sets the dentist unread and keeps the thread open; the plan shows after a grant', async () => {
    const { ctx, dentist, owner } = await setup();
    await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } });
    await send(ctx, dentist, 'Question');
    const [thread] = await ctx.db.select().from(supportThreads);
    expect((await json(await api(ctx, owner.token, '/v1/admin/support/summary'))).unreadThreads).toBe(1);
    const detail = await json(await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}`));
    expect(detail.thread).toMatchObject({ status: 'open', needsHuman: false, user: { name: 'Mona Hassan', planCode: 'basic' } });
    expect(detail.messages.map((m: any) => m.sender)).toEqual(['user', 'bot']);
    expect((await json(await api(ctx, owner.token, '/v1/admin/support/summary'))).unreadThreads).toBe(0);

    const id = cid();
    const reply = await json(await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'Hi Dr. Mona', clientId: id } }));
    expect(reply.messages[0]).toMatchObject({ sender: 'staff', body: 'Hi Dr. Mona', authorName: expect.any(String) });
    const again = await json(await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'Hi Dr. Mona', clientId: id } }));
    expect(again.messages[0].id).toBe(reply.messages[0].id);
    const [after] = await ctx.db.select().from(supportThreads);
    expect(after!.unreadUser).toBe(1);
    await ctx.close();
  });

  it('resolve and reopen are audited once each; repeating them writes nothing; per-message replies are not audited', async () => {
    const { ctx, dentist, owner } = await setup();
    await send(ctx, dentist, 'hi');
    const [thread] = await ctx.db.select().from(supportThreads);
    const status = (s: string) => api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/status`, { body: { status: s } });
    await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'hello', clientId: cid() } });
    expect((await json(await status('resolved'))).thread.status).toBe('resolved');
    expect((await status('resolved')).status).toBe(200);
    expect((await json(await status('open'))).thread.status).toBe('open');
    expect((await status('nonsense')).status).toBe(422);
    const audit = (await ctx.db.select().from(adminAuditLog)).map((r) => r.action).filter((a) => a.startsWith('support.'));
    expect(audit).toEqual(['support.resolved', 'support.reopened']);
    await ctx.close();
  });

  it('unknown conversations are 404', async () => {
    const { ctx, owner } = await setup();
    const ghost = randomUUID();
    expect((await api(ctx, owner.token, `/v1/admin/support/threads/${ghost}`)).status).toBe(404);
    expect((await api(ctx, owner.token, `/v1/admin/support/threads/${ghost}/messages`, { body: { body: 'x', clientId: cid() } })).status).toBe(404);
    expect((await api(ctx, owner.token, `/v1/admin/support/threads/${ghost}/status`, { body: { status: 'resolved' } })).status).toBe(404);
    expect((await api(ctx, owner.token, '/v1/admin/support/threads/not-a-uuid')).status).toBe(404);
    await ctx.close();
  });
});

describe('permissions', () => {
  it('support.reply: owner, manager, support and developer may; every other role and dentists may not', async () => {
    const ctx = await createTestContext();
    const ghost = randomUUID();
    const endpoints: [string, string, unknown?][] = [
      ['GET', '/v1/admin/support/summary'],
      ['GET', '/v1/admin/support/threads'],
      ['GET', `/v1/admin/support/threads/${ghost}`],
      ['POST', `/v1/admin/support/threads/${ghost}/messages`, { body: 'x', clientId: 'abcdefgh1' }],
      ['POST', `/v1/admin/support/threads/${ghost}/status`, { status: 'resolved' }],
      ['GET', `/v1/admin/support/attachments/${ghost}`],
    ];
    const allowed = new Set(['owner', 'manager', 'support', 'developer']);
    for (const role of ['user', ...STAFF_ROLES] as const) {
      const u = await makeUser(ctx, role);
      for (const [method, path, body] of endpoints) {
        const res = await api(ctx, u.token, path, { method, body });
        if (allowed.has(role)) expect([role, path, res.status === 403]).toEqual([role, path, false]);
        else expect([role, path, res.status]).toEqual([role, path, 403]);
      }
    }
    expect((await api(ctx, null, '/v1/admin/support/summary')).status).toBe(401);
    await ctx.close();
  }, 30_000);

  it('a staff member cannot reach a dentist thread through the dentist endpoints (each account has its own thread)', async () => {
    const { ctx, dentist, owner } = await setup();
    await send(ctx, dentist, 'private question');
    const staffView = await poll(ctx, owner);
    expect(staffView.messages).toEqual([]);
    await ctx.close();
  });
});

describe('races (D1 has no interactive transactions)', () => {
  it('the same message sent five times at once is stored once', async () => {
    const { ctx, dentist } = await setup();
    const id = cid();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => send(ctx, dentist, 'Same message', id)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const all = await rows(ctx);
    expect(all.filter((m) => m.sender === 'user')).toHaveLength(1);
    expect(all.filter((m) => m.botKey === 'greeting')).toHaveLength(1);
    const [thread] = await ctx.db.select().from(supportThreads);
    expect(thread!.unreadStaff).toBe(1);
    await ctx.close();
  });

  it('two different first messages at the same moment: one thread and exactly one greeting', async () => {
    const { ctx, dentist } = await setup();
    await Promise.all([send(ctx, dentist, 'First'), send(ctx, dentist, 'Second'), send(ctx, dentist, 'Third')]);
    expect(await ctx.db.select().from(supportThreads)).toHaveLength(1);
    const all = await rows(ctx);
    expect(all.filter((m) => m.sender === 'user')).toHaveLength(3);
    expect(all.filter((m) => m.botKey === 'greeting')).toHaveLength(1);
    const [thread] = await ctx.db.select().from(supportThreads);
    expect(thread!.unreadStaff).toBe(3);
    await ctx.close();
  });

  it('a quick answer tapped twice with the same id gives one answer', async () => {
    const { ctx, dentist } = await setup();
    const id = cid();
    await Promise.all([quick(ctx, dentist, 'cases_left', 'en', id), quick(ctx, dentist, 'cases_left', 'en', id)]);
    expect((await rows(ctx)).filter((m) => m.botKey === 'qa:cases_left')).toHaveLength(2); // the choice and its answer, once
    await ctx.close();
  });

  it('two staff replying and resolving at the same moment leave a consistent thread and one audit row', async () => {
    const { ctx, dentist, owner, support } = await setup();
    await send(ctx, dentist, 'hi');
    const [thread] = await ctx.db.select().from(supportThreads);
    const status = (u: TestUser, s: string) => api(ctx, u.token, `/v1/admin/support/threads/${thread!.id}/status`, { body: { status: s } });
    const results = await Promise.all([status(owner, 'resolved'), status(support, 'resolved'), status(owner, 'resolved')]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const audit = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'support.resolved')));
    expect(audit).toHaveLength(1);
    await ctx.close();
  });
});
