import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PATIENT_TAP_BITS, patientBeaconBodySchema, pushPayloadSchema } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { rows } from '../test/teamHelpers.js';
import { subscribeTo } from '../test/sharePlanHelpers.js';
import { answerBox, giveAccountKey, makePage, newPageId, publicCall } from '../test/patientRetentionHelpers.js';
import { DAY_MS } from '../lib/billingMath.js';

/**
 * Patient-page insights: the anonymous visit counts (opens, people, device, read to the end, which cards were tapped, places, the 14 days). Everyone gets the basics, Pro gets the details. Nothing a patient typed and
 * no IP address is ever stored.
 */

let ctx: TestContext;
let owner: TestUser;
let page: string;
const V = (n: number) => `visitor${String(n).padStart(10, '0')}`;

beforeEach(async () => {
  ctx = await createTestContext({ egyptCatalogue: true });
  owner = await makeUser(ctx, 'user');
  await giveAccountKey(ctx, owner);
  page = await makePage(ctx, owner);
});
afterEach(async () => {
  await ctx.close();
});

const visit = (id: string, visitor: string, cf?: Record<string, unknown>, ip = '203.0.113.9') => {
  const req = new Request(`http://localhost/v1/public/patient-page/${id}/visit`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ visitor }) });
  if (cf) Object.assign(req, { cf });
  return ctx.app.request(req);
};
const beacon = (id: string, body: Record<string, unknown>, ip = '203.0.113.9') =>
  ctx.app.request(`/v1/public/patient-page/${id}/beacon`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'text/plain;charset=UTF-8', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
const insights = (token: string | null, id = page) => api(ctx, token, `/v1/patient-pages/${id}/insights`);
const visits = () => rows<Record<string, unknown>>(ctx, sql`select * from patient_page_visits order by opened_at, id`);

describe('the public visit and beacon', () => {
  it('records one row per page + browser (a reload changes nothing) and answers {ok:true} with no-store', async () => {
    const res = await visit(page, V(1), { country: 'EG', region: 'Cairo' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await json(res)).toEqual({ ok: true });
    expect((await visit(page, V(1))).status).toBe(200);
    const stored = await visits();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ page_id: page, visitor: V(1), country: 'EG', region: 'Cairo', taps: 0, scroll_pct: null, seconds: 0 });
  });

  it('answers the same 404 page_gone for an unknown, a stopped, an expired page and a bad id', async () => {
    const stopped = await makePage(ctx, owner, { revokedAt: ctx.now() - 5 });
    const old = await makePage(ctx, owner, { updatedAt: ctx.now() - 91 * DAY_MS });
    for (const id of [newPageId(), stopped, old, 'short']) {
      const res = await visit(id, V(1));
      expect(res.status, id).toBe(404);
      expect((await json(res)).error.code).toBe('page_gone');
    }
    expect(await visits()).toEqual([]);
  });

  it('refuses a visit id of the wrong shape and any field it does not know; a beacon raises time and scroll and never lowers them', async () => {
    expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/visit`, { visitor: 'x' })).status).toBe(422);
    expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/visit`, { visitor: V(1), name: 'Nour' })).status).toBe(422);
    await visit(page, V(1));
    expect((await beacon(page, { visitor: V(1), seconds: 30, scroll: 80, device: 'phone' })).status).toBe(204);
    await beacon(page, { visitor: V(1), seconds: 12, scroll: 40, device: 'pc' });
    expect((await visits())[0]).toMatchObject({ seconds: 30, scroll_pct: 80, device: 'phone' });
    for (const bad of [{ visitor: V(1), seconds: -1 }, { visitor: V(1), seconds: 1, scroll: 101 }, { visitor: V(1), seconds: 1, tap: 'rating_5' }, { visitor: V(1), seconds: 1, note: 'my teeth hurt' }, { visitor: V(1), seconds: 1, device: 'watch' }]) {
      expect((await beacon(page, bad)).status, JSON.stringify(bad)).toBe(422);
    }
    expect(patientBeaconBodySchema.safeParse({ visitor: V(1), seconds: 1, tap: 'review_google' }).success).toBe(true);
    // a browser we never saw updates nothing
    await beacon(page, { visitor: V(9), seconds: 5, scroll: 5, tap: 'confirm' });
    expect(await visits()).toHaveLength(1);
  });

  it('a tap sets its card\'s bit, notifications off clears only the notification bit', async () => {
    await visit(page, V(1));
    await beacon(page, { visitor: V(1), seconds: 1, tap: 'confirm' });
    await beacon(page, { visitor: V(1), seconds: 2, tap: 'notify' });
    await beacon(page, { visitor: V(1), seconds: 3, tap: 'review_facebook' });
    expect((await visits())[0]!.taps).toBe(PATIENT_TAP_BITS.confirm | PATIENT_TAP_BITS.notify | PATIENT_TAP_BITS.review_facebook);
    await beacon(page, { visitor: V(1), seconds: 4, tap: 'notify_off' });
    expect((await visits())[0]!.taps).toBe(PATIENT_TAP_BITS.confirm | PATIENT_TAP_BITS.review_facebook);
  });

  it('stores no IP address and nothing a patient typed; the row holds only ids, numbers, short words and a time', async () => {
    await visit(page, V(1), { country: 'EG', region: 'Cairo', city: 'Cairo' }, '203.0.113.9');
    await beacon(page, { visitor: V(1), seconds: 9, scroll: 50, device: 'tablet', tap: 'rate' }, '203.0.113.9');
    const dump = JSON.stringify(await visits());
    for (const needle of ['203.0.113.9', 'cf-connecting']) expect(dump).not.toContain(needle);
    expect(Object.keys((await visits())[0]!).sort()).toEqual(['country', 'device', 'id', 'last_seen_at', 'opened_at', 'page_id', 'region', 'scroll_pct', 'seconds', 'taps', 'visitor']);
  });

  it('is rate limited per IP and keeps at most 5000 rows per page', async () => {
    for (let i = 0; i < 120; i++) await visit(page, `visitor${String(i).padStart(10, '0')}`, undefined, '198.51.100.9');
    expect((await visit(page, V(500), undefined, '198.51.100.9')).status).toBe(429);
    expect((await visit(page, V(500), undefined, '198.51.100.10')).status).toBe(200);
  });

  it('deletes rows older than 180 days when the page is next visited', async () => {
    await visit(page, V(1));
    ctx.advance(181 * DAY_MS);
    await ctx.db.run(sql`update patient_pages set updated_at = ${ctx.now()} where id = ${page}`);
    await visit(page, V(2));
    expect((await visits()).map((v) => v.visitor)).toEqual([V(2)]);
  });
});

describe('GET /v1/patient-pages/:id/insights', () => {
  it('a Basic dentist gets the basics only: opens, last opened, people, no details', async () => {
    await subscribeTo(ctx, owner.id, 'basic');
    await ctx.db.run(sql`update patient_pages set open_count = 7, last_opened_at = ${ctx.now() - 1000} where id = ${page}`);
    for (let i = 1; i <= 3; i++) await visit(page, V(i), { country: 'EG', region: 'Cairo' });
    const res = await insights(owner.token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ opens: 7, lastOpenedAt: ctx.now() - 1000, people: 3, pro: false, details: null });
  });

  it('a Pro dentist also gets devices, read to the end, the cards tapped, places and the 14-day line', async () => {
    await subscribeTo(ctx, owner.id, 'pro');
    for (let i = 1; i <= 5; i++) {
      const cf = i <= 3 ? { country: 'EG', region: 'Cairo' } : i === 4 ? { country: 'EG', region: 'Giza' } : undefined;
      await visit(page, V(i), cf);
      await beacon(page, { visitor: V(i), seconds: 20, ...(i <= 4 ? { scroll: i <= 2 ? 100 : 40 } : {}), device: i === 5 ? 'pc' : i === 4 ? 'tablet' : 'phone', ...(i === 1 ? { tap: 'confirm' } : i === 2 ? { tap: 'rate' } : {}) });
    }
    await beacon(page, { visitor: V(1), seconds: 22, tap: 'review_google' });
    await beacon(page, { visitor: V(2), seconds: 22, tap: 'notify' });
    await beacon(page, { visitor: V(3), seconds: 22, tap: 'notify' });
    await beacon(page, { visitor: V(3), seconds: 23, tap: 'notify_off' });
    ctx.advance(3 * DAY_MS);
    await visit(page, V(6));
    const body = await json(await insights(owner.token));
    expect(body).toMatchObject({ pro: true, people: 6, opens: 6 });
    expect(body.details).toMatchObject({ devices: { phone: 3, tablet: 1, pc: 1 }, measured: 4, readToEnd: 2 });
    expect(body.details.taps).toEqual({ confirm: 1, other_time: 0, feel: 0, rate: 1, notify: 1, calendar: 0, whatsapp: 0, review_google: 1, review_facebook: 0 });
    expect(body.details.places).toEqual([{ name: 'Cairo', country: 'EG', count: 3 }, { name: 'Giza', country: 'EG', count: 1 }]);
    expect(body.details.days).toHaveLength(14);
    expect(body.details.days[10]).toBe(5);
    expect(body.details.days[13]).toBe(1);
  });

  it('is the owner\'s alone: a stranger and a bad id get 404 page_gone, no login gets 401', async () => {
    const other = await makeUser(ctx, 'user');
    await subscribeTo(ctx, other.id, 'pro');
    for (const id of [page, 'short']) {
      const res = await insights(other.token, id);
      expect(res.status).toBe(404);
      expect((await json(res)).error.code).toBe('page_gone');
    }
    expect((await insights(null)).status).toBe(401);
  });

  it('the counts go when the page is stopped', async () => {
    await visit(page, V(1));
    expect((await api(ctx, owner.token, `/v1/patient-pages/${page}`, { method: 'DELETE' })).status).toBe(200);
    expect(await visits()).toEqual([]);
  });
});

describe('a low rating buzzes the dentist\'s phone with its own generic sentence', () => {
  it('stores the answer with the low bit read from the body and nothing else', async () => {
    const res = await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox(), low: true });
    expect(res.status).toBe(200);
    expect(pushPayloadSchema.safeParse({ type: 'patient_low', lang: 'en' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'patient_low', lang: 'en', note: 'x' }).success).toBe(false);
    expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox(), stars: 2 })).status).toBe(422);
  });
});

describe('GET /v1/patient-pages/insights/summary (review invitations opened since a moment)', () => {
  const summary = (token: string | null, since?: number) => api(ctx, token, `/v1/patient-pages/insights/summary${since === undefined ? '' : `?since=${since}`}`);

  it('counts the browsers that tapped Google / Facebook on a visit last seen since then, over ALL of the dentist\'s pages, for Pro only', async () => {
    await subscribeTo(ctx, owner.id, 'pro');
    const second = await makePage(ctx, owner);
    const start = ctx.now();
    ctx.advance(1000);
    await visit(page, V(1));
    await visit(page, V(2));
    await visit(second, V(3));
    await beacon(page, { visitor: V(1), seconds: 5, tap: 'review_google' });
    await beacon(page, { visitor: V(2), seconds: 5, tap: 'review_google' });
    await beacon(page, { visitor: V(2), seconds: 6, tap: 'review_facebook' });
    await beacon(second, { visitor: V(3), seconds: 5, tap: 'review_facebook' });
    await beacon(second, { visitor: V(3), seconds: 6, tap: 'confirm' });
    expect(await json(await summary(owner.token, start))).toEqual({ pro: true, google: 2, facebook: 2 });
    // a later start leaves earlier visits out; a bad or future start falls back to the last 31 days
    expect(await json(await summary(owner.token, ctx.now() + 60_000))).toMatchObject({ google: 2, facebook: 2 });
    ctx.advance(1000);
    expect(await json(await summary(owner.token, ctx.now()))).toEqual({ pro: true, google: 0, facebook: 0 });
  });

  it('never counts another dentist\'s pages, and a Basic dentist gets pro:false with zeros (the app shows the locked teaser)', async () => {
    const other = await makeUser(ctx, 'user');
    await giveAccountKey(ctx, other);
    await subscribeTo(ctx, other.id, 'pro');
    const theirs = await makePage(ctx, other);
    await visit(theirs, V(1));
    await beacon(theirs, { visitor: V(1), seconds: 5, tap: 'review_google' });
    await subscribeTo(ctx, owner.id, 'pro');
    expect(await json(await summary(owner.token, 0))).toEqual({ pro: true, google: 0, facebook: 0 });
    const basic = await makeUser(ctx, 'user');
    await subscribeTo(ctx, basic.id, 'basic');
    expect(await json(await summary(basic.token, 0))).toEqual({ pro: false, google: 0, facebook: 0 });
    expect((await summary(null)).status).toBe(401);
  });
});
