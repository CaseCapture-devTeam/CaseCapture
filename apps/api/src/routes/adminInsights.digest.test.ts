import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { STAFF_ROLES, type StaffRole } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { adminAuditLog } from '../db/schema.js';
import { DIGEST_SUBJECT } from '../services/insightsDigest.js';
import { DIGEST_SEND_LIMIT } from './adminInsights.js';

const STATUS = '/v1/admin/insights/digest';
const SEND = '/v1/admin/insights/digest/send';

describe('the weekly e-mail routes', () => {
  let ctx: TestContext;
  const staff = {} as Record<StaffRole, { id: string; email: string; token: string }>;
  let dentist: { id: string; email: string; token: string };

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    for (const role of STAFF_ROLES) staff[role] = await makeUser(ctx, role);
    dentist = await makeUser(ctx, 'user');
  });
  afterAll(() => ctx.close());
  beforeEach(() => {
    ctx.mailer.sent.length = 0;
    ctx.mailer.failWhen = null;
    ctx.mailer.real = true;
  });

  describe('who may do what', () => {
    it('signed out is 401 and a dentist is 403, on all three', async () => {
      for (const [path, init] of [[STATUS, {}], [STATUS, { method: 'PUT', body: { enabled: false } }], [SEND, { method: 'POST', body: {} }]] as const) {
        expect((await api(ctx, null, path, init)).status, `${path} signed out`).toBe(401);
        expect((await api(ctx, dentist.token, path, init)).status, `${path} dentist`).toBe(403);
      }
      expect(ctx.mailer.sent).toEqual([]);
    });

    it('anyone who may see Insights reads the status; a role that may not is refused', async () => {
      const holders = ['owner', 'manager', 'marketing', 'viewer'] as const;
      for (const role of holders) expect((await api(ctx, staff[role].token, STATUS)).status, role).toBe(200);
      for (const role of ['payments', 'support', 'content'] as const) expect((await api(ctx, staff[role].token, STATUS)).status, role).toBe(403);
    });

    it('only the owner flips the switch; a manager gets owner_required and nothing changes', async () => {
      const denied = await api(ctx, staff.manager.token, STATUS, { method: 'PUT', body: { enabled: false } });
      expect(denied.status).toBe(403);
      expect((await json(denied)).error.code).toBe('owner_required');
      expect((await json(await api(ctx, staff.owner.token, STATUS))).enabled).toBe(true);

      const off = await api(ctx, staff.owner.token, STATUS, { method: 'PUT', body: { enabled: false } });
      expect(off.status).toBe(200);
      expect(await json(off)).toEqual({ enabled: false, lastSentAt: null, mailReady: true, owners: 1 });
      // everybody who may look sees the new state
      expect((await json(await api(ctx, staff.manager.token, STATUS))).enabled).toBe(false);
      const on = await api(ctx, staff.owner.token, STATUS, { method: 'PUT', body: { enabled: true } });
      expect((await json(on)).enabled).toBe(true);

      const rows = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'insights.digest_setting'));
      expect(rows.map((r) => [r.actorId, r.after])).toEqual([[staff.owner.id, { enabled: false }], [staff.owner.id, { enabled: true }]]);
    });

    it('refuses a body that is not exactly { enabled: boolean }', async () => {
      for (const body of [{}, { enabled: 'yes' }, { enabled: true, extra: 1 }]) {
        const res = await api(ctx, staff.owner.token, STATUS, { method: 'PUT', body });
        expect(res.status, JSON.stringify(body)).toBe(422);
      }
    });
  });

  describe('Send me this now', () => {
    it('sends to the caller only, whatever their role, and says where it went', async () => {
      for (const role of ['owner', 'manager', 'marketing', 'viewer'] as const) {
        ctx.mailer.sent.length = 0;
        const res = await api(ctx, staff[role].token, SEND, { method: 'POST', body: {} });
        expect(res.status, role).toBe(200);
        expect(await json(res)).toEqual({ delivered: true, to: staff[role].email });
        expect(ctx.mailer.sent.map((m) => [m.to, m.subject])).toEqual([[staff[role].email, DIGEST_SUBJECT]]);
        // never the marketing path: no unsubscribe headers
        expect(ctx.mailer.sent[0]!.headers).toBeUndefined();
        // a fresh limit window for the next role: the limit is per person
      }
      const rows = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'insights.digest_test'));
      expect(rows.map((r) => r.actorId).sort()).toEqual(['owner', 'manager', 'marketing', 'viewer'].map((r) => staff[r as StaffRole].id).sort());
    });

    it('with no mail key the answer says delivered false (the e-mail only went to the server log)', async () => {
      ctx.mailer.real = false;
      const res = await api(ctx, staff.manager.token, STATUS);
      expect((await json(res)).mailReady).toBe(false);
      const send = await api(ctx, staff.owner.token, SEND, { method: 'POST', body: {} });
      expect(send.status).toBe(200);
      expect(await json(send)).toEqual({ delivered: false, to: staff.owner.email });
    });

    it('answers 502 mail_failed when the mail service refuses it', async () => {
      ctx.mailer.failWhen = () => true;
      const res = await api(ctx, staff.marketing.token, SEND, { method: 'POST', body: {} });
      expect(res.status).toBe(502);
      expect((await json(res)).error.code).toBe('mail_failed');
    });

    it('is limited to five a person in ten minutes, then 429; another person is not affected', async () => {
      expect(DIGEST_SEND_LIMIT).toEqual({ windowMs: 10 * 60 * 1000, max: 5 });
      const extra = await makeUser(ctx, 'viewer');
      let ok = 0;
      let status = 0;
      for (let i = 0; i < 6; i++) {
        status = (await api(ctx, extra.token, SEND, { method: 'POST', body: {} })).status;
        if (status === 200) ok += 1;
      }
      expect(ok).toBe(5);
      expect(status).toBe(429);
      expect((await api(ctx, staff.owner.token, SEND, { method: 'POST', body: {} })).status).toBe(200);
      // after the window the person may send again
      ctx.advance(DIGEST_SEND_LIMIT.windowMs + 1000);
      expect((await api(ctx, extra.token, SEND, { method: 'POST', body: {} })).status).toBe(200);
    });
  });
});
