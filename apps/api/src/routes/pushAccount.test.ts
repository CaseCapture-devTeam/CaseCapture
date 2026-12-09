import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_ENGAGEMENT_SETTINGS,
  PUSH_ACCOUNT_TYPES,
  pushPayloadSchema,
  type PushNoticeType,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { BOTH_SIDES_PAID, api, json, makeUser, submitPlanRequest, type TestUser } from '../test/adminHelpers.js';
import { fakePushService, makePhone, type Phone } from '../test/pushHelpers.js';
import { appSettings, subscriptions } from '../db/schema.js';
import { handleScheduled, DAILY_CRON } from '../scheduled.js';
import { EXPIRY_NOTICE_DAYS, EXPIRY_NOTICE_MAX, runExpiryNotices } from '../services/expiryNotices.js';
import { ensureReferralCode } from '../services/referrals.js';

/**
 * Phone notifications for EVERY dentist: a payment decided, a level, a reward, a stage naming, a staff role, a reply of our support team, and the daily
 * "your plan ends soon". Every site is listed here with its recipient and what its payload holds (the type and the language; a name only for a stage naming).
 */
const DAY = 86_400_000;
const SECRET_NOTE = 'SECRET-REJECT-NOTE-777';
const STAGE_TITLE = 'Orthodontics-SECRET-STAGE';

let ctx: TestContext;
let service: ReturnType<typeof fakePushService>;
let tasks: Promise<unknown>[];
/** Every payload the fake push service ever received in this test, decrypted. */
const seen: Record<string, unknown>[] = [];

beforeEach(async () => {
  tasks = [];
  seen.length = 0;
  service = fakePushService();
  ctx = await createTestContext({ simpleCatalogue: true, fetch: service.fetch, defer: (t) => tasks.push(t) });
});
afterEach(async () => {
  await ctx.close();
});

const settle = async () => void (await Promise.all(tasks.splice(0)));
const tick = () => ctx.advance(7);

async function phoneFor(u: TestUser, lang: 'en' | 'ar' = 'en'): Promise<Phone> {
  const phone = await makePhone(lang);
  const res = await api(ctx, u.token, '/v1/me/push', { method: 'PUT', body: phone.body });
  if (res.status !== 200) throw new Error(`subscribe failed ${res.status}`);
  tick();
  return phone;
}

/** What each phone received since the last call, decrypted, as { phone endpoint -> payloads }. Also fed into the privacy scan. */
async function received(phones: Phone[]): Promise<Map<string, Record<string, unknown>[]>> {
  await settle();
  const out = new Map<string, Record<string, unknown>[]>();
  for (const req of service.sent) {
    const phone = phones.find((p) => p.endpoint === req.url);
    if (!phone) throw new Error(`a push went to an unknown address: ${req.url}`);
    const payload = await phone.decrypt(req.body);
    seen.push(payload);
    out.set(phone.endpoint, [...(out.get(phone.endpoint) ?? []), payload]);
  }
  service.clear();
  return out;
}
const of = (m: Map<string, Record<string, unknown>[]>, p: Phone) => m.get(p.endpoint) ?? [];

const approve = (admin: TestUser, id: string) => api(ctx, admin.token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const reject = (admin: TestUser, id: string, note = SECRET_NOTE) => api(ctx, admin.token, `/v1/admin/payment-requests/${id}/reject`, { body: { note } });

describe('payments', () => {
  it('an approved payment buzzes the dentist\'s phone (type and language only), not the staff who decided; the staff-only "new request" notice buzzes nobody', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const dentistPhone = await phoneFor(dentist, 'ar');
    const ownerPhone = await phoneFor(owner);
    const req = await submitPlanRequest(ctx, dentist.token, 'monthly');
    // the owner got the staff notice "new payment request" in the bell, and no push for it
    expect(await received([dentistPhone, ownerPhone])).toEqual(new Map());
    tick();
    expect((await approve(owner, req.id)).status).toBe(200);
    const got = await received([dentistPhone, ownerPhone]);
    expect(of(got, dentistPhone)).toEqual([{ type: 'payment_approved', lang: 'ar' }]);
    expect(of(got, ownerPhone)).toEqual([]);
  });

  it('a rejected payment buzzes the dentist; the admin\'s note, the plan and the amount do NOT travel', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const phone = await phoneFor(dentist);
    const req = await submitPlanRequest(ctx, dentist.token, 'monthly');
    tick();
    expect((await reject(owner, req.id)).status).toBe(200);
    const got = await received([phone]);
    expect(of(got, phone)).toEqual([{ type: 'payment_rejected', lang: 'en' }]);
    expect(JSON.stringify(seen)).not.toContain(SECRET_NOTE);
    // the bell notice still carries the note (nothing about the batch changed)
    const notes = (await json(await api(ctx, dentist.token, '/v1/notifications'))).notifications as { type: string; data: { note?: string } }[];
    expect(notes.find((n) => n.type === 'payment_rejected')!.data.note).toBe(SECRET_NOTE);
  });

  it('a decision that did not happen (already decided, not found) pushes nothing', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const phone = await phoneFor(dentist);
    const req = await submitPlanRequest(ctx, dentist.token, 'monthly');
    tick();
    await approve(owner, req.id);
    await received([phone]);
    tick();
    expect((await approve(owner, req.id)).status).toBeGreaterThanOrEqual(400);
    expect((await reject(owner, req.id)).status).toBeGreaterThanOrEqual(400);
    expect((await approve(owner, randomUUID())).status).toBe(404);
    expect(await received([phone])).toEqual(new Map());
  });

  it('a dentist with no phone registered costs no push work at all', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const req = await submitPlanRequest(ctx, dentist.token, 'monthly');
    tick();
    await approve(owner, req.id);
    await settle();
    expect(tasks).toHaveLength(0);
    expect(service.sent).toHaveLength(0);
  });
});

async function setEngagement(value: unknown) {
  await ctx.db.insert(appSettings).values({ key: 'engagement', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}
const fastLevels = {
  celebrations: true,
  levels: {
    enabled: true,
    tiers: [
      { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, minCases: 0, giftCredits: 0 },
      { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 3, giftCredits: 2 },
    ],
  },
};
const charge = (u: TestUser, caseRef = randomUUID()) => api(ctx, u.token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

describe('levels and rewards', () => {
  it('reaching a level buzzes the dentist once (no level name, no gift); a repeat and the cases before it push nothing', async () => {
    await setEngagement(fastLevels);
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 50 });
    const phone = await phoneFor(dentist, 'ar');
    const first = randomUUID();
    await charge(dentist, first);
    tick();
    await charge(dentist);
    expect(await received([phone])).toEqual(new Map());
    tick();
    expect((await charge(dentist)).status).toBe(200);
    expect(of(await received([phone]), phone)).toEqual([{ type: 'level_reached', lang: 'ar' }]);
    tick();
    await charge(dentist, first); // a repeat
    await charge(dentist);
    expect(await received([phone])).toEqual(new Map());
    expect(JSON.stringify(seen)).not.toMatch(/silver|gift/i);
  });

  it('a sync that reaches a level buzzes too (the older path)', async () => {
    await setEngagement(fastLevels);
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 50 });
    const phone = await phoneFor(dentist);
    const events = [1, 2, 3].map(() => ({ type: 'case_counted', data: { caseId: randomUUID(), specialty: 'ortho' } }));
    const res = await api(ctx, dentist.token, '/v1/sync', { body: { deviceId: randomUUID(), events: events.map((e) => ({ id: randomUUID(), type: e.type, at: ctx.now() - 1000, data: e.data })) } });
    expect(res.status).toBe(200);
    expect(of(await received([phone]), phone)).toEqual([{ type: 'level_reached', lang: 'en' }]);
  });

  it('with levels switched off the charge makes no push probe and pushes nothing', async () => {
    await setEngagement({ ...fastLevels, levels: { ...fastLevels.levels, enabled: false } });
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 50 });
    const phone = await phoneFor(dentist);
    for (let i = 0; i < 4; i++) await charge(dentist);
    expect(await received([phone])).toEqual(new Map());
  });

  async function inviterAndInvitee(trigger: 'register' | 'first_export' | 'first_payment') {
    const owner = await makeUser(ctx, 'owner');
    const res = await api(ctx, owner.token, '/v1/admin/settings/engagement', {
      method: 'PUT',
      body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...BOTH_SIDES_PAID, trigger } },
    });
    expect(res.status).toBe(200);
    const inviter = await makeUser(ctx, 'user');
    const code = await ensureReferralCode(ctx.db, inviter.id);
    return { owner, inviter, code };
  }

  it('first export: the inviter and the invitee are each buzzed with a reward (type only, no amounts)', async () => {
    const { inviter, code } = await inviterAndInvitee('first_export');
    const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id });
    expect(code).toBeTruthy();
    const inviterPhone = await phoneFor(inviter);
    const inviteePhone = await phoneFor(invitee, 'ar');
    expect((await charge(invitee)).status).toBe(200);
    const got = await received([inviterPhone, inviteePhone]);
    expect(of(got, inviterPhone)).toEqual([{ type: 'referral_reward', lang: 'en' }]);
    expect(of(got, inviteePhone)).toEqual([{ type: 'referral_reward', lang: 'ar' }]);
    // the next export pays nothing more and pushes nothing
    tick();
    await charge(invitee);
    expect(await received([inviterPhone, inviteePhone])).toEqual(new Map());
  });

  it('first payment: the invitee gets "approved" and the reward, the inviter the reward; the staff who approved gets nothing', async () => {
    const { owner, inviter } = await inviterAndInvitee('first_payment');
    const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id });
    const inviterPhone = await phoneFor(inviter);
    const inviteePhone = await phoneFor(invitee);
    const ownerPhone = await phoneFor(owner);
    const req = await submitPlanRequest(ctx, invitee.token, 'monthly');
    tick();
    await approve(owner, req.id);
    const got = await received([inviterPhone, inviteePhone, ownerPhone]);
    expect(of(got, inviterPhone)).toEqual([{ type: 'referral_reward', lang: 'en' }]);
    expect(of(got, inviteePhone).map((p) => p.type).sort()).toEqual(['payment_approved', 'referral_reward']);
    expect(of(got, ownerPhone)).toEqual([]);
  });

  it('sign-up: the inviter is buzzed when the new dentist registers with the code', async () => {
    const { inviter, code } = await inviterAndInvitee('register');
    const inviterPhone = await phoneFor(inviter, 'ar');
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify({ name: 'Dr New One', phone: '01012345999', email: 'newone@example.com', password: 'goodpass1', ref: code }),
    });
    expect(res.status).toBe(201);
    expect(of(await received([inviterPhone]), inviterPhone)).toEqual([{ type: 'referral_reward', lang: 'ar' }]);
  });
});

describe('a colleague names you specialist for a stage', () => {
  const notify = (from: TestUser, target: TestUser, stageTitle = STAGE_TITLE) => api(ctx, from.token, `/v1/dentists/${target.id}/stage-notice`, { body: { stageTitle } });

  it('buzzes the colleague with the sender\'s NAME only (never the stage title), not the sender; the same colleague twice in a day pushes once', async () => {
    const sender = await makeUser(ctx, 'user', { name: 'Dr Mona Adel' });
    const colleague = await makeUser(ctx, 'user', { name: 'Sara Hassan' });
    const senderPhone = await phoneFor(sender);
    const colleaguePhone = await phoneFor(colleague, 'ar');
    expect(await (await notify(sender, colleague)).json()).toEqual({ sent: true });
    const got = await received([senderPhone, colleaguePhone]);
    expect(of(got, colleaguePhone)).toEqual([{ type: 'stage_specialist', fromName: 'Dr Mona Adel', lang: 'ar' }]);
    expect(of(got, senderPhone)).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain('Orthodontics');
    tick();
    expect(await (await notify(sender, colleague)).json()).toEqual({ sent: false });
    expect(await received([senderPhone, colleaguePhone])).toEqual(new Map());
  });
});

describe('a staff role is given', () => {
  it('buzzes the person who got it (type only: no role), not the owner who gave it', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const ownerPhone = await phoneFor(owner);
    const phone = await phoneFor(dentist);
    const res = await api(ctx, owner.token, '/v1/admin/team/promote', { body: { userId: dentist.id, role: 'support' } });
    expect(res.status).toBe(200);
    const got = await received([ownerPhone, phone]);
    expect(of(got, phone)).toEqual([{ type: 'team_promoted', lang: 'en' }]);
    expect(of(got, ownerPhone)).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain('support');
  });
});

describe('support replies', () => {
  const cid = () => randomUUID();
  async function chat() {
    const dentist = await makeUser(ctx, 'user', { name: 'Mona Hassan' });
    const staff = await makeUser(ctx, 'support', { name: 'Sara Support' });
    const phone = await phoneFor(dentist, 'ar');
    const staffPhone = await phoneFor(staff);
    const sent = await api(ctx, dentist.token, '/v1/support/messages', { body: { body: 'I need help with my plan', clientId: cid(), lang: 'en' } });
    expect(sent.status).toBeLessThan(300);
    const [thread] = await ctx.db.all<{ id: string }>(sql`select id from support_threads`);
    return { dentist, staff, phone, staffPhone, threadId: thread!.id };
  }
  const reply = (staff: TestUser, threadId: string, body: string, clientId = cid()) => api(ctx, staff.token, `/v1/admin/support/threads/${threadId}/messages`, { body: { body, clientId } });

  it('when staff answers, the dentist\'s phone is buzzed with the type only (no text of the message); the dentist\'s own message and the assistant\'s answers buzz nobody', async () => {
    const { staff, phone, staffPhone, threadId } = await chat();
    // the dentist's message and the assistant's greeting: no push
    expect(await received([phone, staffPhone])).toEqual(new Map());
    tick();
    expect((await reply(staff, threadId, 'PRIVATE-REPLY-TEXT here is the answer')).status).toBeLessThan(300);
    const got = await received([phone, staffPhone]);
    expect(of(got, phone)).toEqual([{ type: 'support_reply', lang: 'ar' }]);
    expect(of(got, staffPhone)).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain('PRIVATE-REPLY-TEXT');
  });

  it('a retry of the same reply (same client id) pushes nothing the second time; a new reply pushes again', async () => {
    const { staff, phone, staffPhone, threadId } = await chat();
    await received([phone, staffPhone]);
    const id = cid();
    tick();
    await reply(staff, threadId, 'first', id);
    expect(of(await received([phone, staffPhone]), phone)).toHaveLength(1);
    tick();
    await reply(staff, threadId, 'first', id);
    expect(await received([phone, staffPhone])).toEqual(new Map());
    tick();
    await reply(staff, threadId, 'second');
    expect(of(await received([phone, staffPhone]), phone)).toHaveLength(1);
  });
});

describe('the daily "your plan ends soon"', () => {
  async function planId() {
    const [p] = await ctx.db.all<{ id: string }>(sql`select id from plans limit 1`);
    return p!.id;
  }
  async function addSub(u: TestUser, over: Partial<typeof subscriptions.$inferInsert> & { endsIn: number }) {
    const { endsIn, ...rest } = over;
    const [row] = await ctx.db
      .insert(subscriptions)
      .values({ userId: u.id, planId: await planId(), billing: 'monthly', status: 'active', startsAt: new Date(ctx.now() - 20 * DAY), endsAt: new Date(ctx.now() + endsIn), pricePaid: 10_000, ...rest })
      .returning();
    return row!;
  }
  const expiring = () => ctx.db.all<{ user_id: string; data: string; created_at: number }>(sql`select user_id, data, created_at from notifications where type = 'subscription_expiring' order by created_at, id`);
  const runCron = async (at = ctx.now()) => {
    const waiting: Promise<unknown>[] = [];
    handleScheduled(
      () => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config, fetch: service.fetch, allowPrivatePushEndpoints: true }),
      { waitUntil: (p) => void waiting.push(p) },
      at,
      undefined,
      DAILY_CRON,
    );
    await Promise.all(waiting);
  };

  it('writes ONE notice (subscription id and end date only) for an active plan ending within 3 days, and buzzes that dentist', async () => {
    const dentist = await makeUser(ctx, 'user');
    const phone = await phoneFor(dentist, 'ar');
    const sub = await addSub(dentist, { endsIn: 2 * DAY });
    await runCron();
    const list = await expiring();
    expect(list).toHaveLength(1);
    expect(list[0]!.user_id).toBe(dentist.id);
    expect(list[0]!.created_at).toBe(ctx.now());
    expect(JSON.parse(list[0]!.data)).toEqual({ subscriptionId: sub.id, endsAt: new Date(sub.endsAt.getTime()).toISOString() });
    expect(of(await received([phone]), phone)).toEqual([{ type: 'subscription_expiring', lang: 'ar' }]);
  });

  it('is idempotent: a second run the same day (and a later one for the same subscription) writes and pushes nothing', async () => {
    const dentist = await makeUser(ctx, 'user');
    const phone = await phoneFor(dentist);
    await addSub(dentist, { endsIn: 2 * DAY });
    await runCron();
    await received([phone]);
    await runCron();
    ctx.advance(DAY);
    await runCron();
    expect(await expiring()).toHaveLength(1);
    expect(await received([phone])).toEqual(new Map());
    // the exact same instant, straight through the service
    const rt = { db: ctx.db, config: ctx.config, fetch: service.fetch, now: () => ctx.now(), allowPrivateEndpoints: true };
    expect(await runExpiryNotices(rt, ctx.now())).toEqual({ written: 0, pushRows: 0 });
  });

  it('a renewal (a new subscription) is announced again when its own end comes near', async () => {
    const dentist = await makeUser(ctx, 'user');
    await addSub(dentist, { endsIn: 2 * DAY });
    await runCron();
    ctx.advance(3 * DAY);
    await addSub(dentist, { endsIn: 2 * DAY });
    await runCron();
    expect(await expiring()).toHaveLength(2);
  });

  it('finds the right subscriptions: not one ending later, already ended, not active, with a paid renewal waiting, or of a suspended account', async () => {
    const later = await makeUser(ctx, 'user');
    const ended = await makeUser(ctx, 'user');
    const cancelled = await makeUser(ctx, 'user');
    const renewed = await makeUser(ctx, 'user');
    const suspended = await makeUser(ctx, 'user', { status: 'suspended' });
    const yes = await makeUser(ctx, 'user');
    const edge = await makeUser(ctx, 'user');
    await addSub(later, { endsIn: EXPIRY_NOTICE_DAYS * DAY + 60_000 });
    await addSub(ended, { endsIn: -60_000 });
    await addSub(cancelled, { endsIn: DAY, status: 'cancelled' });
    await addSub(renewed, { endsIn: DAY });
    await addSub(renewed, { endsIn: 31 * DAY, status: 'scheduled', startsAt: new Date(ctx.now() + DAY) });
    await addSub(suspended, { endsIn: DAY });
    await addSub(yes, { endsIn: 60_000 });
    await addSub(edge, { endsIn: EXPIRY_NOTICE_DAYS * DAY });
    await runCron();
    expect((await expiring()).map((r) => r.user_id).sort()).toEqual([yes.id, edge.id].sort());
  });

  it(`is bounded: at most ${EXPIRY_NOTICE_MAX} notices per run, the soonest end first; the next run picks up the rest`, async () => {
    const users: TestUser[] = [];
    for (let i = 0; i < EXPIRY_NOTICE_MAX + 5; i++) users.push(await makeUser(ctx, 'user'));
    for (const [i, u] of users.entries()) await addSub(u, { endsIn: DAY + i * 1000 });
    const rt = { db: ctx.db, config: ctx.config, fetch: service.fetch, now: () => ctx.now(), allowPrivateEndpoints: true };
    expect((await runExpiryNotices(rt, ctx.now())).written).toBe(EXPIRY_NOTICE_MAX);
    expect(await expiring()).toHaveLength(EXPIRY_NOTICE_MAX);
    const told = new Set((await expiring()).map((r) => r.user_id));
    expect(users.slice(EXPIRY_NOTICE_MAX).every((u) => !told.has(u.id))).toBe(true);
    ctx.advance(1000);
    expect((await runExpiryNotices(rt, ctx.now())).written).toBe(5);
    expect(await expiring()).toHaveLength(EXPIRY_NOTICE_MAX + 5);
    ctx.advance(1000);
    expect((await runExpiryNotices(rt, ctx.now())).written).toBe(0);
  });

  it('uses the clock it is given (a fake one): nothing happens a week before, the notice comes in the last 3 days', async () => {
    const dentist = await makeUser(ctx, 'user');
    const base = ctx.now();
    await addSub(dentist, { endsIn: 10 * DAY });
    await runCron(base);
    expect(await expiring()).toHaveLength(0);
    await runCron(base + 6 * DAY);
    expect(await expiring()).toHaveLength(0);
    await runCron(base + 7.5 * DAY);
    const list = await expiring();
    expect(list).toHaveLength(1);
    expect(list[0]!.created_at).toBe(base + 7.5 * DAY);
  });

  it('the other crons are untouched: the weekly firing does not write plan-ending notices, and the daily one sends no e-mail', async () => {
    const dentist = await makeUser(ctx, 'user');
    await addSub(dentist, { endsIn: DAY });
    const waiting: Promise<unknown>[] = [];
    handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config }), { waitUntil: (p) => void waiting.push(p) }, ctx.now(), undefined, '0 5 * * SUN');
    await Promise.all(waiting);
    expect(await expiring()).toHaveLength(0);
    await runCron();
    expect(await expiring()).toHaveLength(1);
    expect(ctx.mailer.sent).toEqual([]);
  });

  it('never throws into the cron: a broken database is only logged', async () => {
    const waiting: Promise<unknown>[] = [];
    handleScheduled(
      () => {
        throw new Error('bad settings');
      },
      { waitUntil: (p) => void waiting.push(p) },
      ctx.now(),
      undefined,
      DAILY_CRON,
    );
    await expect(Promise.all(waiting)).resolves.toBeDefined();
  });
});

describe('what a push may carry: every payload of this file', () => {
  it('is the contract, with no key beyond type, language and (stage naming only) the sender\'s name, and no secret', async () => {
    // run one of everything into the shared list
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user', { name: 'Dr Mona Adel' });
    const colleague = await makeUser(ctx, 'user', { name: 'Dr Sara' });
    const phone = await phoneFor(dentist);
    const colleaguePhone = await phoneFor(colleague);
    const req = await submitPlanRequest(ctx, dentist.token, 'monthly');
    tick();
    await reject(owner, req.id);
    tick();
    const req2 = await submitPlanRequest(ctx, dentist.token, 'monthly');
    tick();
    await approve(owner, req2.id);
    tick();
    await api(ctx, colleague.token, `/v1/dentists/${dentist.id}/stage-notice`, { body: { stageTitle: STAGE_TITLE } });
    tick();
    await api(ctx, owner.token, '/v1/admin/team/promote', { body: { userId: colleague.id, role: 'support' } });
    await received([phone, colleaguePhone]);
    const types = new Set<string>();
    for (const payload of seen) {
      expect(pushPayloadSchema.safeParse(payload).success).toBe(true);
      const allowed = payload.type === 'stage_specialist' ? ['type', 'fromName', 'lang'] : ['type', 'lang'];
      expect(Object.keys(payload).sort()).toEqual([...allowed].sort());
      types.add(String(payload.type));
    }
    expect([...types].sort()).toEqual(['payment_approved', 'payment_rejected', 'stage_specialist', 'team_promoted']);
    const all = JSON.stringify(seen);
    for (const secret of [SECRET_NOTE, STAGE_TITLE, 'Monthly', '10000', '100', 'support']) expect(all).not.toContain(secret);
  });

  it('every account type has a test above that sends it (the list cannot grow without one; `share_signup` is sent and read in shareSignups.test.ts, `share_updated` in shareLiving.test.ts, `share_ask` in shareRevenue.test.ts)', () => {
    const covered: PushNoticeType[] = ['support_reply', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'stage_specialist', 'team_promoted', 'share_signup', 'share_updated', 'share_ask'];
    expect([...covered].sort()).toEqual([...PUSH_ACCOUNT_TYPES].sort());
  });
});
