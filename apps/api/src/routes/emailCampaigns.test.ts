import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_EMAIL_SETTINGS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, campaignDeliveries, campaigns, files, paymentRequests, users } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { verifyUnsubscribeToken } from '../lib/unsubscribe.js';
import { sendEmailBatch } from '../services/emailCampaigns.js';

const EMAIL = {
  subjectEn: 'New features',
  subjectAr: 'مميزات جديدة',
  bodyEn: 'Hello Doctor\n\nSee what is new <b>today</b> & more',
  bodyAr: 'مرحبا دكتور\n\nتعرف على الجديد',
  button: { labelEn: 'Open', labelAr: 'افتح', url: 'https://app.example.com/new' },
};
const SETTINGS = { emailEnabled: true, emailBatchSize: 2, emailDailyCeiling: 100, emailPostalLine: 'CaseCapture, 1 Nile Street, Cairo', emailReplyTo: '' };

describe('email campaigns (switched off by default, working against the capturing mailer)', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let marketing: TestUser;
  let support: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    marketing = await makeUser(ctx, 'marketing');
    support = await makeUser(ctx, 'support');
  });
  afterEach(() => ctx.close());

  /** A dentist who confirmed their email and ticked the box (a day ago). */
  const dentist = (overrides: Partial<typeof users.$inferInsert> = {}) => makeUser(ctx, 'user', { marketingOptIn: true, marketingOptInAt: new Date(ctx.now() - DAY_MS), ...overrides });
  const setSettings = (who: TestUser, extra: Record<string, unknown> = {}) => api(ctx, who.token, '/v1/admin/email/settings', { method: 'PUT', body: { ...SETTINGS, ...extra } });
  const enable = async (extra: Record<string, unknown> = {}) => expect((await setSettings(owner, extra)).status).toBe(200);
  const create = async (overrides: Record<string, unknown> = {}, who: TestUser = marketing) => {
    const res = await api(ctx, who.token, '/v1/admin/campaigns', { body: { kind: 'email', name: 'Spring tips', segmentId: null, content: EMAIL, ...overrides } });
    expect(res.status).toBe(201);
    return (await json(res)).campaign as { id: string; status: string; email: Record<string, number> };
  };
  const activate = async (id: string) => expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${id}/activate`, { body: {} })).status).toBe(200);
  const readyCampaign = async (overrides: Record<string, unknown> = {}) => {
    await enable();
    const c = await create(overrides);
    await activate(c.id);
    return c;
  };
  const send = (id: string, body: unknown = {}, who: TestUser = marketing) => api(ctx, who.token, `/v1/admin/campaigns/${id}/send-batch`, { body });
  const sendOk = async (id: string, body: unknown = {}) => {
    const res = await send(id, body);
    expect(res.status).toBe(200);
    return json(res);
  };
  const statsOf = async (id: string) => (await json(await api(ctx, marketing.token, `/v1/admin/campaigns/${id}/email-stats`))).stats;
  const rows = (id: string) => ctx.db.select().from(campaignDeliveries).where(eq(campaignDeliveries.campaignId, id));
  const recipients = () => ctx.mailer.sent.map((m) => m.to).sort();

  // ------------------------------------------------------------------------------------------------ switched off

  describe('the global switch', () => {
    it('starts OFF: a draft can be written, previewed and listed, but not activated or sent', async () => {
      const status = await json(await api(ctx, marketing.token, '/v1/admin/email/status'));
      expect(status.settings).toEqual(DEFAULT_EMAIL_SETTINGS);
      expect(status.settings.emailEnabled).toBe(false);
      expect(status).toMatchObject({ mailReady: true, canEdit: false, sentLast24h: 0 });

      const draft = await create();
      expect(draft.status).toBe('draft');
      expect((await api(ctx, marketing.token, '/v1/admin/email/audience', { body: { segmentId: null } })).status).toBe(200);
      const list = await json(await api(ctx, marketing.token, '/v1/admin/campaigns?kind=email'));
      expect(list.items.map((c: any) => c.id)).toEqual([draft.id]);

      const activateRes = await api(ctx, marketing.token, `/v1/admin/campaigns/${draft.id}/activate`, { body: {} });
      expect(activateRes.status).toBe(409);
      expect((await json(activateRes)).error.code).toBe('email_disabled');
      expect(ctx.mailer.sent).toEqual([]);
    });

    it('sending is refused with 409 email_disabled when the switch is turned off after activating', async () => {
      await dentist();
      const c = await readyCampaign();
      expect((await setSettings(owner, { emailEnabled: false })).status).toBe(200);
      const res = await send(c.id);
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe('email_disabled');
      expect(ctx.mailer.sent).toEqual([]);
      expect(await rows(c.id)).toEqual([]);
    });

    it('only the owner can change the settings; the change is validated and audited', async () => {
      const denied = await setSettings(marketing);
      expect(denied.status).toBe(403);
      expect((await json(denied)).error.code).toBe('owner_required');

      for (const bad of [{ emailBatchSize: 0 }, { emailBatchSize: 31 }, { emailDailyCeiling: 0 }, { emailReplyTo: 'not an email' }, { emailPostalLine: 'x'.repeat(301) }, { emailEnabled: 'yes' }]) {
        expect((await setSettings(owner, bad)).status).toBe(422);
      }
      expect((await setSettings(owner, { emailReplyTo: 'hello@example.com' })).status).toBe(200);
      const log = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'email.settings'));
      expect(log).toHaveLength(1);
      expect(log[0]!.before).toMatchObject({ emailEnabled: false });
      expect(log[0]!.after).toMatchObject({ emailEnabled: true, emailReplyTo: 'hello@example.com' });
    });

    it('the email settings and the frequency limits live in one row without overwriting each other', async () => {
      await enable({ emailPostalLine: 'My clinic' });
      const limits = { frequencyHours: 12, maxPopups: 2, maxBanners: 3, whatsappRecentDays: 5 };
      expect((await api(ctx, marketing.token, '/v1/admin/autopilot/settings', { method: 'PUT', body: limits })).status).toBe(200);
      expect((await json(await api(ctx, marketing.token, '/v1/admin/autopilot'))).settings).toEqual(limits);
      expect((await json(await api(ctx, marketing.token, '/v1/admin/email/status'))).settings).toMatchObject({ emailEnabled: true, emailPostalLine: 'My clinic' });
      expect((await setSettings(owner, { emailBatchSize: 5 })).status).toBe(200);
      expect((await json(await api(ctx, marketing.token, '/v1/admin/autopilot'))).settings).toEqual(limits);
    });

    it('the settings answer says whether a mail service is configured', async () => {
      ctx.mailer.real = false;
      expect((await json(await api(ctx, owner.token, '/v1/admin/email/status'))).mailReady).toBe(false);
    });
  });

  // ------------------------------------------------------------------------------------------------ the campaign

  describe('the campaign row', () => {
    it('is created, edited, duplicated and listed with its own numbers, audited, and needs messaging.send', async () => {
      const c = await create();
      expect((await api(ctx, support.token, '/v1/admin/campaigns', { body: { kind: 'email', name: 'x', segmentId: null, content: EMAIL } })).status).toBe(403);

      const edited = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: { name: 'Renamed', content: { ...EMAIL, subjectEn: 'Changed' } } });
      expect(edited.status).toBe(200);
      expect((await json(edited)).campaign).toMatchObject({ kind: 'email', name: 'Renamed', content: { subjectEn: 'Changed' }, giftCredits: 0, maxRecipients: null, email: { sent: 0, failed: 0, pending: 0, unsubscribedAfter: 0, paidWithin7d: 0 } });

      const copy = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}/duplicate`, { body: {} });
      expect(copy.status).toBe(201);
      expect((await json(copy)).campaign).toMatchObject({ kind: 'email', status: 'draft', name: 'Renamed (copy)' });

      const actions = (await ctx.db.select().from(adminAuditLog)).map((r) => r.action);
      expect(actions).toEqual(expect.arrayContaining(['campaign.create', 'campaign.update', 'campaign.duplicate']));
    });

    it('refuses fields that do not belong to an email, a button that is not https, raw markup tricks and unknown keys', async () => {
      const post = (content: unknown, extra: Record<string, unknown> = {}) => api(ctx, marketing.token, '/v1/admin/campaigns', { body: { kind: 'email', name: 'x', segmentId: null, content, ...extra } });
      const fields = async (res: Response) => (await json(res)).error.fields as { path: string; code: string }[];

      expect(await fields(await post({ ...EMAIL, button: { ...EMAIL.button, url: 'http://insecure.example.com' } }))).toContainEqual({ path: 'content.button.url', code: 'url_invalid' });
      expect(await fields(await post({ ...EMAIL, button: { ...EMAIL.button, url: 'javascript:alert(1)' } }))).toContainEqual({ path: 'content.button.url', code: 'url_invalid' });
      expect(await fields(await post({ ...EMAIL, button: { ...EMAIL.button, url: 'https://user:pw@example.com/' } }))).toContainEqual({ path: 'content.button.url', code: 'url_invalid' });
      expect(await fields(await post({ ...EMAIL, subjectEn: '' }))).toContainEqual({ path: 'content.subjectEn', code: 'subject_invalid' });
      expect(await fields(await post({ ...EMAIL, bodyAr: 'x'.repeat(5001) }))).toContainEqual({ path: 'content.bodyAr', code: 'body_invalid' });
      expect((await post({ ...EMAIL, html: '<script>1</script>' })).status).toBe(422);
      expect((await post(EMAIL, { giftCredits: 5 })).status).toBe(422);
      expect((await post(EMAIL, { maxRecipients: 5 })).status).toBe(422);
      expect((await post({ display: 'banner', titleEn: 'a', titleAr: 'b', bodyEn: 'c', bodyAr: 'd', dismissible: true })).status).toBe(422);
    });

    it('can only be edited while a draft or paused, and an edit may not carry gift fields', async () => {
      const c = await readyCampaign();
      const edit = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: { name: 'x' } });
      expect(edit.status).toBe(409);
      expect((await json(edit)).error.code).toBe('campaign_not_editable');
      const draft = await create();
      expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${draft.id}`, { method: 'PATCH', body: { giftCredits: 3 } })).status).toBe(422);
    });

    it('does not appear in the dentist\'s sync (email is not an in-app message)', async () => {
      const d = await dentist();
      await readyCampaign();
      const res = await api(ctx, d.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });
      expect((await json(res)).announcements).toEqual([]);
    });
  });

  // ------------------------------------------------------------------------------------------------ who can receive

  describe('who can receive marketing email (decided in SQL)', () => {
    it('only active dentists with a confirmed email who ticked the box; staff, unverified, opted-out, never-chose and suspended are left out', async () => {
      const ok1 = await dentist();
      const ok2 = await dentist();
      await dentist({ emailVerifiedAt: null }); // never confirmed their email
      await dentist({ marketingOptIn: false }); // unticked
      await dentist({ marketingOptIn: true, marketingOptInAt: null }); // ticked by default, never chose
      await dentist({ status: 'suspended' });
      await makeUser(ctx, 'marketing', { marketingOptIn: true, marketingOptInAt: new Date(ctx.now() - DAY_MS) }); // staff
      await makeUser(ctx, 'owner', { marketingOptIn: true, marketingOptInAt: new Date(ctx.now() - DAY_MS) });

      const audience = await json(await api(ctx, marketing.token, '/v1/admin/email/audience', { body: { segmentId: null } }));
      expect(audience).toEqual({ eligible: 2, total: 5 }); // 5 active dentists, 2 of them can get email

      const c = await readyCampaign({ name: 'Everyone eligible' });
      await sendOk(c.id);
      expect(recipients()).toEqual([ok1.email, ok2.email].sort());
    });

    it('stays inside the chosen group, and a group of dentists who never open the app can still be emailed', async () => {
      const cairo = await dentist({ governorate: 'cairo' });
      await dentist({ governorate: 'giza' });
      const seg = await api(ctx, marketing.token, '/v1/admin/segments', { body: { name: 'Cairo', rule: { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }] } } });
      const segmentId = (await json(seg)).segment.id as string;
      expect(await json(await api(ctx, marketing.token, '/v1/admin/email/audience', { body: { segmentId } }))).toEqual({ eligible: 1, total: 1 });

      const c = await readyCampaign({ segmentId });
      await sendOk(c.id);
      expect(recipients()).toEqual([cairo.email]);

      // a WhatsApp-only built-in group (dentists who do not open the app) is allowed for email, unlike for an in-app message
      const builtin = (await json(await api(ctx, marketing.token, '/v1/admin/segments'))).builtin.find((s: any) => s.builtinId === 'quiet_14d');
      expect((await api(ctx, marketing.token, '/v1/admin/campaigns', { body: { kind: 'email', name: 'Quiet', segmentId: builtin.id, content: EMAIL } })).status).toBe(201);
    });

    it('a dentist who unsubscribes (or unticks) is no longer counted or emailed', async () => {
      const a = await dentist();
      await dentist();
      expect((await json(await api(ctx, marketing.token, '/v1/admin/email/audience', { body: { segmentId: null } }))).eligible).toBe(2);
      await ctx.db.update(users).set({ marketingOptIn: false, marketingOptInAt: new Date(ctx.now()) }).where(eq(users.id, a.id));
      expect((await json(await api(ctx, marketing.token, '/v1/admin/email/audience', { body: { segmentId: null } }))).eligible).toBe(1);
    });
  });

  // ------------------------------------------------------------------------------------------------ sending

  describe('send-batch', () => {
    it('sends in batches until nothing remains; each dentist gets one email with the unsubscribe headers, footer and sender line', async () => {
      const people = [await dentist(), await dentist(), await dentist(), await dentist(), await dentist()];
      const c = await readyCampaign();

      const first = await sendOk(c.id);
      expect(first).toMatchObject({ sent: 2, failed: 0, remaining: 3, retryable: 0, stoppedBy: null });
      const second = await sendOk(c.id);
      expect(second).toMatchObject({ sent: 2, remaining: 1 });
      const third = await sendOk(c.id);
      expect(third).toMatchObject({ sent: 1, remaining: 0 });
      expect(await sendOk(c.id)).toMatchObject({ sent: 0, failed: 0, remaining: 0 });

      expect(recipients()).toEqual(people.map((p) => p.email).sort());
      for (const person of people) {
        const mail = ctx.mailer.lastTo(person.email)!;
        expect(mail.subject).toBe('New features | مميزات جديدة');
        const header = mail.headers!['List-Unsubscribe']!;
        expect(header).toMatch(/^<http:\/\/localhost:5173\/v1\/public\/unsubscribe\?token=[^>]+>$/); // no mailto: while no reply address is set
        expect(mail.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
        const token = decodeURIComponent(/token=([^>]+)>/.exec(header)![1]!);
        expect(await verifyUnsubscribeToken(ctx.config, token)).toBe(person.id);
        // the footer link goes to the web page with the same token, in both languages, and the sender line is shown
        expect(mail.text).toContain(`http://localhost:5173/unsubscribe?token=${encodeURIComponent(token)}`);
        expect(mail.text).toContain('Unsubscribe');
        expect(mail.text).toContain('إلغاء الاشتراك');
        expect(mail.text).toContain('CaseCapture, 1 Nile Street, Cairo');
        expect(mail.html).toContain(`href="http://localhost:5173/unsubscribe?token=${encodeURIComponent(token)}"`);
        expect(mail.html).toContain('dir="rtl"');
        expect(mail.html).toContain('CaseCapture, 1 Nile Street, Cairo');
        // what the owner typed is text, never markup
        expect(mail.html).toContain('&lt;b&gt;today&lt;/b&gt; &amp; more');
        expect(mail.html).not.toContain('<b>today</b>');
        expect(mail.html).toContain('href="https://app.example.com/new"');
      }
      const done = await rows(c.id);
      expect(done).toHaveLength(5);
      expect(done.every((r) => r.sentAt !== null && r.failedAt === null && r.attempts === 1)).toBe(true);
      expect(await statsOf(c.id)).toMatchObject({ sent: 5, failed: 0, pending: 0, remaining: 0, eligible: 5 });
    });

    it('adds the mailto: unsubscribe address and the reply-to only when a reply address is set', async () => {
      const d = await dentist();
      await enable({ emailReplyTo: 'hello@example.com' });
      const c = await create();
      await activate(c.id);
      await sendOk(c.id);
      const mail = ctx.mailer.lastTo(d.email)!;
      expect(mail.headers!['List-Unsubscribe']).toMatch(/, <mailto:hello@example\.com\?subject=unsubscribe>$/);
      expect(mail.replyTo).toBe('hello@example.com');
    });

    it('claims first: parallel requests never email the same dentist twice and together reach everyone once', async () => {
      const people = [await dentist(), await dentist(), await dentist(), await dentist(), await dentist()];
      const c = await readyCampaign();
      const results = await Promise.all(Array.from({ length: 8 }, () => send(c.id)));
      expect(results.every((r) => r.status === 200)).toBe(true);
      const totals = (await Promise.all(results.map(json))).reduce((n, r) => n + r.sent, 0);
      expect(totals).toBe(5);
      expect(recipients()).toEqual(people.map((p) => p.email).sort());
      expect(new Set(recipients()).size).toBe(5);
      expect(await rows(c.id)).toHaveLength(5);
    });

    it('two campaigns are independent: the same dentist can get each once', async () => {
      const d = await dentist();
      await enable();
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      await activate(a.id);
      await activate(b.id);
      await sendOk(a.id);
      await sendOk(b.id);
      await sendOk(a.id);
      expect(ctx.mailer.sent.filter((m) => m.to === d.email)).toHaveLength(2);
    });

    it('needs an ACTIVE campaign, an email campaign, messaging.send, and writes an audit row per batch', async () => {
      await dentist();
      await enable();
      const draft = await create();
      const res = await send(draft.id);
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe('campaign_not_active');

      const inApp = await api(ctx, marketing.token, '/v1/admin/campaigns', { body: { kind: 'announcement', name: 'x', segmentId: null, content: { display: 'banner', titleEn: 'a', titleAr: 'b', bodyEn: 'c', bodyAr: 'd', dismissible: true } } });
      const notEmail = await send((await json(inApp)).campaign.id);
      expect(notEmail.status).toBe(409);
      expect((await json(notEmail)).error.code).toBe('not_email');

      await activate(draft.id);
      expect((await send(draft.id, {}, support)).status).toBe(403);
      expect((await api(ctx, null, `/v1/admin/campaigns/${draft.id}/send-batch`, { body: {} })).status).toBe(401);
      expect((await send(draft.id, { retryFailed: 'yes' })).status).toBe(422);
      expect((await send(draft.id, {}, owner)).status).toBe(200); // the owner may send too

      const log = await ctx.db.select().from(adminAuditLog).where(and(eq(adminAuditLog.action, 'campaign.send_batch'), eq(adminAuditLog.targetId, draft.id)));
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ actorId: owner.id, data: { claimed: 1, sent: 1, failed: 0 } });
    });

    it('a paused campaign stops sending, and sending resumes where it left off when it is activated again', async () => {
      const people = [await dentist(), await dentist(), await dentist()];
      const c = await readyCampaign();
      await sendOk(c.id);
      expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}/pause`, { body: {} })).status).toBe(200);
      expect((await send(c.id)).status).toBe(409);
      await activate(c.id);
      expect(await sendOk(c.id)).toMatchObject({ sent: 1, remaining: 0 });
      expect(recipients()).toEqual(people.map((p) => p.email).sort());
    });
  });

  describe('failures, retries and the safety stops', () => {
    it('records a failed email with a short code (never the address), counts it, and a retry sends it once the problem is gone', async () => {
      const people = [await dentist(), await dentist(), await dentist()];
      const bad = people[1]!;
      ctx.mailer.failWhen = (m) => m.to === bad.email;
      await enable({ emailBatchSize: 10 });
      const c = await create();
      await activate(c.id);

      expect(await sendOk(c.id)).toMatchObject({ sent: 2, failed: 1, remaining: 0, retryable: 1, stoppedBy: null });
      const failedRow = (await rows(c.id)).find((r) => r.userId === bad.id)!;
      expect(failedRow).toMatchObject({ sentAt: null, errorCode: 'http_422', attempts: 1 });
      expect(failedRow.failedAt).not.toBeNull();
      expect(failedRow.errorCode).not.toContain('@');
      expect(await statsOf(c.id)).toMatchObject({ sent: 2, failed: 1, pending: 0, retryable: 1 });

      // still failing: attempt 2
      expect(await sendOk(c.id, { retryFailed: true })).toMatchObject({ sent: 0, failed: 1, remaining: 1, retryable: 1, stoppedBy: 'all_failed' });
      expect((await rows(c.id)).find((r) => r.userId === bad.id)).toMatchObject({ attempts: 2 });

      ctx.mailer.failWhen = null;
      expect(await sendOk(c.id, { retryFailed: true })).toMatchObject({ sent: 1, failed: 0, remaining: 0, retryable: 0 });
      expect((await rows(c.id)).find((r) => r.userId === bad.id)).toMatchObject({ attempts: 3, errorCode: null });
      expect(recipients()).toEqual(people.map((p) => p.email).sort());
      expect(ctx.mailer.sent.filter((m) => m.to === bad.email)).toHaveLength(1);
    });

    it('stops retrying after the maximum number of attempts', async () => {
      const bad = await dentist();
      ctx.mailer.failWhen = () => true;
      const c = await readyCampaign();
      await sendOk(c.id); // attempt 1
      await sendOk(c.id, { retryFailed: true }); // 2
      const last = await sendOk(c.id, { retryFailed: true }); // 3
      expect(last).toMatchObject({ failed: 1, retryable: 0 });
      const none = await sendOk(c.id, { retryFailed: true });
      expect(none).toMatchObject({ sent: 0, failed: 0, remaining: 0, retryable: 0 });
      expect((await rows(c.id)).find((r) => r.userId === bad.id)).toMatchObject({ attempts: 3, sentAt: null });
      expect(await statsOf(c.id)).toMatchObject({ failed: 1, retryable: 0 });
    });

    it('a failed email is not retried for a dentist who unsubscribed in the meantime', async () => {
      const d = await dentist();
      ctx.mailer.failWhen = () => true;
      const c = await readyCampaign();
      await sendOk(c.id);
      ctx.mailer.failWhen = null;
      await ctx.db.update(users).set({ marketingOptIn: false, marketingOptInAt: new Date(ctx.now()) }).where(eq(users.id, d.id));
      expect(await sendOk(c.id, { retryFailed: true })).toMatchObject({ sent: 0, failed: 0, retryable: 0 });
      expect(ctx.mailer.sent).toEqual([]);
    });

    it('stops the loop with all_failed when the mail service refuses a whole batch (it does not burn through everyone)', async () => {
      for (let i = 0; i < 5; i++) await dentist();
      ctx.mailer.failWhen = () => true;
      const c = await readyCampaign();
      const res = await sendOk(c.id);
      expect(res).toMatchObject({ sent: 0, failed: 2, remaining: 3, stoppedBy: 'all_failed' });
    });

    it('respects the daily ceiling across every email campaign, then goes on when the day has passed', async () => {
      for (let i = 0; i < 5; i++) await dentist();
      await enable({ emailBatchSize: 2, emailDailyCeiling: 3 });
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      await activate(a.id);
      await activate(b.id);

      expect(await sendOk(a.id)).toMatchObject({ sent: 2, remaining: 3, stoppedBy: null, sentLast24h: 2 });
      expect(await sendOk(a.id)).toMatchObject({ sent: 1, remaining: 2, stoppedBy: 'daily_ceiling', sentLast24h: 3 });
      expect(await sendOk(a.id)).toMatchObject({ sent: 0, remaining: 2, stoppedBy: 'daily_ceiling' });
      expect(await sendOk(b.id)).toMatchObject({ sent: 0, remaining: 5, stoppedBy: 'daily_ceiling' }); // the ceiling is shared
      expect(ctx.mailer.sent).toHaveLength(3);
      expect((await json(await api(ctx, marketing.token, '/v1/admin/email/status'))).sentLast24h).toBe(3);

      ctx.advance(24 * 3_600_000 + 1000);
      expect(await sendOk(a.id)).toMatchObject({ sent: 2, remaining: 0 });
      expect(ctx.mailer.sent).toHaveLength(5);
    });

    it('never sends more than the daily ceiling even when many requests arrive at once', async () => {
      for (let i = 0; i < 8; i++) await dentist();
      await enable({ emailBatchSize: 3, emailDailyCeiling: 4 });
      const c = await create();
      await activate(c.id);
      await Promise.all(Array.from({ length: 6 }, () => send(c.id)));
      expect(ctx.mailer.sent).toHaveLength(4);
      expect(await rows(c.id)).toHaveLength(4);
    });

    it('a request that runs out of time sends nothing it did not try and gives those dentists back (they are not marked)', async () => {
      for (let i = 0; i < 3; i++) await dentist();
      const c = await readyCampaign();
      const deps = { db: ctx.db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, budgetMs: -1 };
      const res = await sendEmailBatch(deps, { actorId: marketing.id, now: ctx.now() }, c.id, { retryFailed: false });
      expect(res).toMatchObject({ sent: 0, failed: 0, remaining: 3, stoppedBy: 'time_budget' });
      expect(ctx.mailer.sent).toEqual([]);
      expect(await rows(c.id)).toEqual([]);
      // the next normal request reaches them
      expect(await sendOk(c.id)).toMatchObject({ sent: 2, remaining: 1 });
    });
  });

  // ------------------------------------------------------------------------------------------------ test send

  describe('send a test to me', () => {
    it('sends the saved email to the signed-in staff member only, marked [TEST], without delivery rows, even while the switch is off', async () => {
      await dentist();
      const c = await create(); // switch still OFF
      const res = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}/test-send`, { body: {} });
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ delivered: true, to: marketing.email });
      expect(ctx.mailer.sent).toHaveLength(1);
      const mail = ctx.mailer.sent[0]!;
      expect(mail.to).toBe(marketing.email);
      expect(mail.subject).toBe('[TEST] New features | مميزات جديدة');
      expect(mail.text).toContain('TEST');
      expect(mail.headers!['List-Unsubscribe']).toBeDefined();
      expect(await rows(c.id)).toEqual([]);
      expect((await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'campaign.test_send'))).length).toBe(1);
    });

    it('with no mail service key it writes the email to the log and says so instead of pretending it was delivered', async () => {
      ctx.mailer.real = false;
      const c = await create();
      const res = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}/test-send`, { body: {} });
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ delivered: false, to: marketing.email });
      expect(ctx.mailer.sent).toHaveLength(1); // handed to the (console) mailer, which prints it
    });

    it('needs messaging.send and an email campaign, and reports a mail service error', async () => {
      const c = await create();
      expect((await api(ctx, support.token, `/v1/admin/campaigns/${c.id}/test-send`, { body: {} })).status).toBe(403);
      ctx.mailer.failWhen = () => true;
      const res = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}/test-send`, { body: {} });
      expect(res.status).toBe(502);
      expect((await json(res)).error.code).toBe('mail_failed');
    });
  });

  // ------------------------------------------------------------------------------------------------ numbers

  describe('numbers per campaign', () => {
    const topup = async (userId: string, decidedAt: number, status = 'approved') => {
      const fileId = randomUUID();
      await ctx.db.insert(files).values({ id: fileId, ownerUserId: userId, purpose: 'receipt', mime: 'image/png', size: 1, sha256: 'x', storageKey: `k-${fileId}` });
      await ctx.db.insert(paymentRequests).values({
        userId,
        kind: 'topup',
        topupAmount: 1000,
        amount: 1000,
        method: 'instapay',
        referenceCode: `CC-${fileId.slice(0, 8)}`,
        senderPhone: '01011112222',
        transactionRef: `TX-${fileId.slice(0, 8)}`,
        receiptFileId: fileId,
        status,
        decidedAt: new Date(decidedAt),
        currentPlanSnapshot: {},
        preview: {},
      });
    };
    const unsubscribe = async (userId: string) => {
      const token = await (await import('../lib/unsubscribe.js')).signUnsubscribeToken(ctx.config, userId);
      expect((await ctx.app.request(`/v1/public/unsubscribe?token=${encodeURIComponent(token)}`, { method: 'POST' })).status).toBe(200);
    };

    it('counts eligible now, sent, failed, unsubscribed within 7 days after the email, and paid within 7 days after it', async () => {
      const people = [await dentist(), await dentist(), await dentist(), await dentist(), await dentist()];
      const [early, late, payer, payBefore, payLate] = people as [TestUser, TestUser, TestUser, TestUser, TestUser];
      ctx.mailer.failWhen = (m) => m.to === people[4]!.email;
      await enable({ emailBatchSize: 10 });
      const c = await create();
      await activate(c.id);
      const sentAt = ctx.now();
      const batch = await sendOk(c.id);
      expect(batch).toMatchObject({ sent: 4, failed: 1 });
      const failedUser = people.find((p) => !ctx.mailer.sent.some((m) => m.to === p.email))!;
      expect(failedUser.id).toBe(payLate.id);

      await topup(payBefore.id, sentAt - DAY_MS); // before the email: not counted
      ctx.advance(DAY_MS);
      await unsubscribe(early.id); // 1 day after: counted
      await topup(payer.id, ctx.now() + 1000); // 1 day after: counted
      ctx.advance(8 * DAY_MS);
      await unsubscribe(late.id); // 9 days after: not counted
      await topup(payLate.id, ctx.now()); // 9 days after (and its email failed): not counted

      expect(await statsOf(c.id)).toMatchObject({ sent: 4, failed: 1, unsubscribedAfter: 1, paidWithin7d: 1, eligible: 3, remaining: 0 });
      const list = await json(await api(ctx, marketing.token, '/v1/admin/campaigns?kind=email'));
      expect(list.items[0].email).toEqual({ sent: 4, failed: 1, pending: 0, unsubscribedAfter: 1, paidWithin7d: 1 });
    });

    it('a pending claim (a request that died after claiming) is shown as pending and is not sent again automatically', async () => {
      const d = await dentist();
      const c = await readyCampaign();
      await ctx.db.insert(campaignDeliveries).values({ campaignId: c.id, userId: d.id, deliveredAt: new Date(ctx.now()), attempts: 1, attemptedAt: new Date(ctx.now()) });
      expect(await statsOf(c.id)).toMatchObject({ pending: 1, sent: 0, failed: 0, remaining: 0 });
      expect(await sendOk(c.id)).toMatchObject({ sent: 0, remaining: 0 });
      expect(await sendOk(c.id, { retryFailed: true })).toMatchObject({ sent: 0 });
      expect(ctx.mailer.sent).toEqual([]);
    });

    it('answers 409 for the numbers of a campaign that is not an email', async () => {
      const [row] = await ctx.db.insert(campaigns).values({ kind: 'announcement', name: 'x', status: 'draft', content: {}, startsAt: new Date(ctx.now()) }).returning();
      expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${row!.id}/email-stats`)).status).toBe(409);
    });
  });
});
