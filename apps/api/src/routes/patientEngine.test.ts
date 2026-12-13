import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PATIENT_ENGINE_ERROR } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { rows } from '../test/teamHelpers.js';
import { fakePushService, makePhone } from '../test/pushHelpers.js';
import { giveAccountKey, makePage, newPageId, publicCall } from '../test/patientRetentionHelpers.js';
import { subscribeTo } from '../test/sharePlanHelpers.js';

/**
 * THE PATIENT ENGINE: free for a few cases, Pro after that (owner rule `patientEngineFree`, default 3). The server checks it where it is involved: the notify route, the page insights details, the review summary
 * and the portfolio rating. A case is a patient page; a page that used the engine counts for good; a Pro dentist's pages are not marked.
 */

let ctx: TestContext;
let service: ReturnType<typeof fakePushService>;
let owner: TestUser;
let pages: string[];

beforeEach(async () => {
  service = fakePushService(() => 201);
  ctx = await createTestContext({ egyptCatalogue: true, fetch: service.fetch });
  owner = await makeUser(ctx, 'user');
  await giveAccountKey(ctx, owner);
  pages = [];
  for (let i = 0; i < 5; i++) pages.push(await makePage(ctx, owner));
});
afterEach(async () => {
  await ctx.close();
});

const engineAt = async (id: string) => (await rows<{ engine_at: number | null }>(ctx, sql`select engine_at from patient_pages where id = ${id}`))[0]!.engine_at;
const status = (u: TestUser | null = owner) => api(ctx, u?.token ?? null, '/v1/patient-pages/engine/status');
const claim = (id: string, u: TestUser | null = owner) => api(ctx, u?.token ?? null, `/v1/patient-pages/${id}/engine`, { method: 'POST' });
const notify = (id: string, body?: unknown, u: TestUser = owner) => api(ctx, u.token, `/v1/patient-pages/${id}/notify`, { method: 'POST', ...(body !== undefined ? { body } : {}) });
async function phoneFor(id: string) {
  const phone = await makePhone('en');
  expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${id}/push`, phone.body)).status).toBe(200);
  ctx.advance(7);
  return phone;
}

describe('GET /v1/patient-pages/engine/status', () => {
  it('needs a login, and says: not Pro, 3 free cases (the default), none used', async () => {
    expect((await status(null)).status).toBe(401);
    const res = await status();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ pro: false, free: 3, pageIds: [] });
  });

  it("follows the owner's number (rules.patientEngineFree) and a Pro plan", async () => {
    await ctx.db.run(sql`insert into app_settings (key, value, updated_at) values ('patient_engine_free', '5', 1)`);
    expect(await json(await status())).toMatchObject({ pro: false, free: 5 });
    await ctx.db.run(sql`update app_settings set value = '99' where key = 'patient_engine_free'`);
    expect(await json(await status())).toMatchObject({ free: 3 });
    await subscribeTo(ctx, owner.id, 'pro');
    expect(await json(await status())).toMatchObject({ pro: true });
  });
});

describe('POST /v1/patient-pages/:id/engine', () => {
  it('lets the first 3 pages in, is idempotent, and refuses the 4th with 402 patient_engine_locked', async () => {
    for (const id of pages.slice(0, 3)) {
      ctx.advance(1);
      expect((await claim(id)).status, id).toBe(200);
    }
    expect((await json(await claim(pages[0]!))).pageIds).toHaveLength(3);
    const res = await claim(pages[3]!);
    expect(res.status).toBe(402);
    const body = await json(res);
    expect(body.error.code).toBe(PATIENT_ENGINE_ERROR.locked);
    expect(body).toMatchObject({ free: 3, used: 3 });
    expect(await engineAt(pages[3]!)).toBeNull();
    expect(await engineAt(pages[0]!)).not.toBeNull();
    expect(await json(await status())).toMatchObject({ pro: false, free: 3, pageIds: [pages[2], pages[1], pages[0]] });
  });

  it("is a 404 for someone else's page, an unknown page and a bad id; a stranger cannot use up another dentist's cases", async () => {
    const stranger = await makeUser(ctx, 'user');
    for (const id of [pages[0]!, newPageId(), 'short']) expect((await claim(id, stranger)).status, id).toBe(404);
    expect((await claim(pages[0]!, null)).status).toBe(401);
    expect(await engineAt(pages[0]!)).toBeNull();
  });

  it('follows the owner number: 0 means Pro only, 5 lets five pages in, and pages that already used it keep working when the number is lowered', async () => {
    await ctx.db.run(sql`insert into app_settings (key, value, updated_at) values ('patient_engine_free', '0', 1)`);
    expect((await claim(pages[0]!)).status).toBe(402);
    await ctx.db.run(sql`update app_settings set value = '5' where key = 'patient_engine_free'`);
    for (const id of pages) expect((await claim(id)).status, id).toBe(200);
    await ctx.db.run(sql`update app_settings set value = '2' where key = 'patient_engine_free'`);
    expect((await claim(pages[4]!)).status).toBe(200);
  });

  it('a Pro dentist uses it on every page without being marked; after Pro ends the free cases are still free', async () => {
    await subscribeTo(ctx, owner.id, 'pro');
    for (const id of pages) expect((await claim(id)).status, id).toBe(200);
    expect(await json(await status())).toMatchObject({ pro: true, pageIds: [] });
    await ctx.db.run(sql`delete from subscriptions`);
    expect(await json(await status())).toMatchObject({ pro: false, pageIds: [] });
    expect((await claim(pages[0]!)).status).toBe(200);
  });

  it('survives a stopped page (the row stays, so the case is counted once)', async () => {
    await claim(pages[0]!);
    await ctx.db.run(sql`update patient_pages set revoked_at = ${ctx.now()} where id = ${pages[0]!}`);
    expect((await json(await status())).pageIds).toEqual([pages[0]]);
  });
});

describe('the notify route and the free cases', () => {
  it('works on the first 3 pages, answers 402 patient_engine_locked on the 4th and sends nothing there; Pro then works on all', async () => {
    for (const id of pages.slice(0, 4)) await phoneFor(id);
    for (const id of pages.slice(0, 3)) expect(await json(await notify(id)), id).toEqual({ sent: 1 });
    const locked = await notify(pages[3]!);
    expect(locked.status).toBe(402);
    expect((await json(locked)).error.code).toBe(PATIENT_ENGINE_ERROR.locked);
    expect(service.sent).toHaveLength(3);
    expect(await engineAt(pages[3]!)).toBeNull();
    await subscribeTo(ctx, owner.id, 'pro');
    expect(await json(await notify(pages[3]!))).toEqual({ sent: 1 });
    expect(service.sent).toHaveLength(4);
    // a Pro dentist's page is not marked
    expect(await engineAt(pages[3]!)).toBeNull();
  });

  it('a check-in after a surgery works on a page that used the engine and is locked on the 4th page', async () => {
    for (const id of pages.slice(0, 4)) await phoneFor(id);
    for (const id of pages.slice(0, 3)) expect((await claim(id)).status).toBe(200);
    expect(await json(await notify(pages[0]!, { kind: 'aftercare' }))).toEqual({ sent: 1 });
    const locked = await notify(pages[3]!, { kind: 'aftercare' });
    expect(locked.status).toBe(402);
    expect((await json(locked)).error.code).toBe(PATIENT_ENGINE_ERROR.locked);
  });

  it('a page nobody listens to does not use a free case up', async () => {
    expect(await json(await notify(pages[0]!))).toEqual({ sent: 0 });
    expect(await engineAt(pages[0]!)).toBeNull();
    expect(await json(await status())).toMatchObject({ pageIds: [] });
  });

  it('a page that is notified is marked in the same claim (the moment of the claim)', async () => {
    await phoneFor(pages[0]!);
    expect(await json(await notify(pages[0]!))).toEqual({ sent: 1 });
    expect(await engineAt(pages[0]!)).toBe(ctx.now());
  });

  it('a send that reaches no phone takes back the mark it made and gives the week back', async () => {
    const dead = fakePushService(() => 500);
    const own = await createTestContext({ egyptCatalogue: true, fetch: dead.fetch });
    try {
      const dentist = await makeUser(own, 'user');
      await giveAccountKey(own, dentist);
      const id = await makePage(own, dentist);
      const phone = await makePhone('en');
      expect((await publicCall(own, 'POST', `/v1/public/patient-page/${id}/push`, phone.body)).status).toBe(200);
      own.advance(7);
      expect(await json(await api(own, dentist.token, `/v1/patient-pages/${id}/notify`, { method: 'POST' }))).toEqual({ sent: 0 });
      const [row] = await rows<{ engine_at: number | null }>(own, sql`select engine_at from patient_pages where id = ${id}`);
      expect(row!.engine_at).toBeNull();
    } finally {
      await own.close();
    }
  });
});

describe('the page details and the review numbers', () => {
  it('give the Pro details to a page that used the free engine, and the basics only to the others', async () => {
    await claim(pages[0]!);
    const used = await json(await api(ctx, owner.token, `/v1/patient-pages/${pages[0]}/insights`));
    expect(used.pro).toBe(true);
    expect(used.details).not.toBeNull();
    expect(await json(await api(ctx, owner.token, `/v1/patient-pages/${pages[1]}/insights`))).toMatchObject({ pro: false, details: null });
  });

  it('the review summary has numbers once a page used the engine', async () => {
    expect(await json(await api(ctx, owner.token, '/v1/patient-pages/insights/summary'))).toEqual({ pro: false, google: 0, facebook: 0 });
    await claim(pages[0]!);
    expect(await json(await api(ctx, owner.token, '/v1/patient-pages/insights/summary'))).toMatchObject({ pro: true });
  });
});
