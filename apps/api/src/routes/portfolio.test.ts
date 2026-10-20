import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PORTFOLIO_MAX_CASES, PORTFOLIO_PICTURE_MAX_BYTES, addCalendarDays } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { PAGE, asUser, caseForm, caseMeta, dentistWithExports, jpeg } from '../test/portfolioHelpers.js';

const DAY = 86_400_000;

const savePage = (ctx: TestContext, u: TestUser, handle: string | undefined, extra: Record<string, unknown> = {}) =>
  api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, ...(handle ? { handle } : {}), ...extra } });
const addCase = (ctx: TestContext, u: TestUser | null, meta: Record<string, unknown>, pictures?: Uint8Array<ArrayBuffer>[]) =>
  ctx.app.request('/v1/portfolio/cases', { method: 'POST', headers: asUser(u), body: caseForm(meta, pictures) });
const publicPage = (ctx: TestContext, handle: string, ip = '203.0.113.7') => ctx.app.request(`/v1/public/portfolio/${handle}`, { headers: { 'cf-connecting-ip': ip } });
const rows = (ctx: TestContext, table: string) => ctx.db.all<Record<string, unknown>>(sql.raw(`select * from ${table}`));

async function ready(ctx: TestContext, handle = 'dr-sara'): Promise<TestUser> {
  const u = await dentistWithExports(ctx, 10);
  expect((await savePage(ctx, u, handle)).status).toBe(200);
  return u;
}

describe('the unlock', () => {
  it('opens at 10 finished cases and not at 9, checked on the server', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const nine = await dentistWithExports(ctx, 9);
    const mine = await json(await api(ctx, nine.token, '/v1/portfolio'));
    expect(mine).toEqual({ enabled: true, unlock: { done: 9, need: 10, open: false }, page: null });
    const locked = await savePage(ctx, nine, 'dr-nine');
    expect(locked.status).toBe(403);
    expect((await json(locked)).error.code).toBe('portfolio_locked');
    expect(await rows(ctx, 'portfolio_pages')).toHaveLength(0);

    const ten = await dentistWithExports(ctx, 10);
    const ok = await savePage(ctx, ten, 'dr-ten');
    expect(ok.status).toBe(200);
    expect((await json(ok)).page).toMatchObject({ handle: 'dr-ten', published: true, whatsappOn: false, cases: [], openCount: 0 });
  });

  it('follows the owner threshold setting', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await ctx.db.run(sql`insert into app_settings (key, value, updated_at) values ('portfolio_unlock_cases', '3', 1)`);
    const u = await dentistWithExports(ctx, 3);
    expect((await json(await api(ctx, u.token, '/v1/portfolio'))).unlock).toEqual({ done: 3, need: 3, open: true });
    expect((await savePage(ctx, u, 'dr-three')).status).toBe(200);
  });

  it('needs a login, and the owner switch turns everything off', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    expect((await ctx.app.request('/v1/portfolio')).status).toBe(401);
    const u = await ready(ctx);
    await ctx.db.run(sql`insert or replace into app_settings (key, value, updated_at) values ('global_features', '{"portfolio":false}', 1)`);
    expect((await json(await api(ctx, u.token, '/v1/portfolio'))).enabled).toBe(false);
    expect((await addCase(ctx, u, caseMeta())).status).toBe(404);
    expect((await publicPage(ctx, 'dr-sara')).status).toBe(404);
  });
});

describe('the address', () => {
  it('refuses bad shapes and reserved words, and a taken one', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const a = await dentistWithExports(ctx, 10);
    for (const bad of ['ab', 'Has Space', '-lead', 'trail-', 'a--b', 'login', 'admin', 'x'.repeat(31)]) {
      const res = await savePage(ctx, a, bad);
      expect(res.status, bad).toBe(422);
    }
    expect((await json(await api(ctx, a.token, '/v1/portfolio/handle/login'))).reason).toBe('reserved');
    expect((await savePage(ctx, a, 'dr-sara')).status).toBe(200);
    const b = await dentistWithExports(ctx, 10);
    const taken = await savePage(ctx, b, 'dr-sara');
    expect(taken.status).toBe(409);
    expect((await json(taken)).error.code).toBe('handle_taken');
    expect(await json(await api(ctx, b.token, '/v1/portfolio/handle/dr-sara'))).toEqual({ ok: false, reason: 'taken' });
    expect(await json(await api(ctx, b.token, '/v1/portfolio/handle/dr-bassam'))).toEqual({ ok: true, reason: null });
  });

  it('can be changed once in 30 days; the old one is held for 30 days, then free', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const a = await ready(ctx, 'dr-old');
    const b = await dentistWithExports(ctx, 10);
    expect((await savePage(ctx, a, 'dr-new')).status).toBe(200);
    const again = await savePage(ctx, a, 'dr-newer');
    expect(again.status).toBe(409);
    expect((await json(again)).error.code).toBe('handle_wait');
    expect((await json(await api(ctx, a.token, '/v1/portfolio'))).page.handleChangeableAt).toBe(addCalendarDays(ctx.now(), 30, 'Africa/Cairo'));
    // The old address answers 404 and nobody else can take it yet.
    expect((await publicPage(ctx, 'dr-old')).status).toBe(404);
    expect((await savePage(ctx, b, 'dr-old')).status).toBe(409);
    ctx.advance(31 * DAY);
    expect((await savePage(ctx, b, 'dr-old')).status).toBe(200);
    expect((await savePage(ctx, a, 'dr-newer')).status).toBe(200);
  });

  it('saving the page without a new address changes the other fields only', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const a = await ready(ctx);
    const res = await savePage(ctx, a, undefined, { clinic: 'New clinic', whatsappOn: true, whatsapp: '+201001234567' });
    const page = (await json(res)).page;
    expect(page).toMatchObject({ handle: 'dr-sara', clinic: 'New clinic', whatsappOn: true, whatsapp: '+201001234567', handleChangeableAt: null });
    expect((await json(await publicPage(ctx, 'dr-sara'))).whatsapp).toBe('+201001234567');
    const off = await json(await savePage(ctx, a, undefined, { whatsappOn: false, whatsapp: '+201001234567' }));
    expect(off.page.whatsapp).toBeNull();
    expect((await json(await publicPage(ctx, 'dr-sara', '203.0.113.99'))).whatsapp).toBeNull();
    expect((await savePage(ctx, a, undefined, { whatsappOn: true })).status).toBe(422);
  });
});

describe('adding a case', () => {
  it('refuses a case without the patient consent, and stores nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    for (const consent of [false, undefined, 'yes']) {
      const res = await addCase(ctx, u, caseMeta(1, { consent }));
      expect(res.status).toBe(422);
      expect((await json(res)).error.code).toBe('consent_required');
    }
    expect(await rows(ctx, 'portfolio_cases')).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('stores the highlights, the consent time and the pictures; a second add of the same case is a 409', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    const res = await addCase(ctx, u, caseMeta(1));
    expect(res.status).toBe(201);
    const c = (await json(res)).case;
    expect(c).toMatchObject({ title: 'Smile makeover 1', month: '2026-10', position: 0, consentAt: ctx.now(), highlights: { plan: [{ en: 'Whiten the front teeth' }], done: [{ en: 'Two whitening visits', ar: 'جلستا تبييض' }] } });
    expect(c.pictures.map((p: { role: string }) => p.role)).toEqual(['before', 'after']);
    expect(ctx.storage.files.size).toBe(2);
    expect(ctx.storage.files.get(c.pictures[0].key)?.mime).toBe('image/jpeg');
    const dup = await addCase(ctx, u, caseMeta(1));
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.code).toBe('case_already_added');
    expect(ctx.storage.files.size).toBe(2);
    expect((await json(await addCase(ctx, u, caseMeta(2)))).case.position).toBe(1);
  });

  it('refuses a missing page, bad pictures and bad shapes (and leaves no file)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const none = await dentistWithExports(ctx, 10);
    expect((await json(await addCase(ctx, none, caseMeta()))).error.code).toBe('portfolio_no_page');
    const u = await ready(ctx);
    const big = jpeg(PORTFOLIO_PICTURE_MAX_BYTES + 1);
    expect((await addCase(ctx, u, caseMeta(), [jpeg(), big])).status).toBe(422);
    expect((await addCase(ctx, u, caseMeta(), [jpeg(), new Uint8Array(50).fill(1)])).status).toBe(422);
    expect((await addCase(ctx, u, caseMeta(), [jpeg()])).status).toBe(422);
    expect((await addCase(ctx, u, caseMeta(1, { pictures: [{ role: 'before' }] }), [jpeg()])).status).toBe(422);
    expect((await addCase(ctx, u, caseMeta(1, { pictures: [{ role: 'before' }, { role: 'before' }] }))).status).toBe(422);
    const five = Array.from({ length: 5 }, (_, i) => ({ role: i === 0 ? 'before' : i === 1 ? 'after' : 'other' }));
    expect((await addCase(ctx, u, caseMeta(1, { pictures: five }), Array.from({ length: 5 }, () => jpeg()))).status).toBe(422);
    const wordy = { plan: [{ en: 'x'.repeat(220) }], done: Array.from({ length: 10 }, () => ({ en: 'y'.repeat(220), ar: 'ي'.repeat(220) })) };
    expect((await addCase(ctx, u, caseMeta(1, { highlights: wordy }))).status).toBe(422);
    expect((await addCase(ctx, u, caseMeta(1, { patientName: 'Ahmed' }))).status).toBe(422);
    expect((await addCase(ctx, null, caseMeta())).status).toBe(401);
    expect(await rows(ctx, 'portfolio_cases')).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('keeps at most 12 cases on a page', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    for (let i = 1; i <= PORTFOLIO_MAX_CASES; i++) expect((await addCase(ctx, u, caseMeta(i))).status).toBe(201);
    const over = await addCase(ctx, u, caseMeta(99));
    expect(over.status).toBe(409);
    expect((await json(over)).error.code).toBe('portfolio_full');
    expect(ctx.storage.files.size).toBe(PORTFOLIO_MAX_CASES * 2);
  });
});

describe('changing and removing', () => {
  it('renames and reorders (the others shift)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    const ids: string[] = [];
    for (let i = 1; i <= 4; i++) ids.push((await json(await addCase(ctx, u, caseMeta(i)))).case.id);
    const patch = (id: string, body: unknown) => api(ctx, u.token, `/v1/portfolio/cases/${id}`, { method: 'PATCH', body });
    const order = async () => (await json(await api(ctx, u.token, '/v1/portfolio'))).page.cases.map((c: { id: string }) => ids.indexOf(c.id));
    expect(await order()).toEqual([0, 1, 2, 3]);
    expect((await patch(ids[3]!, { position: 0 })).status).toBe(200);
    expect(await order()).toEqual([3, 0, 1, 2]);
    expect((await patch(ids[3]!, { position: 11 })).status).toBe(200);
    expect(await order()).toEqual([0, 1, 2, 3]);
    const renamed = await json(await patch(ids[1]!, { title: 'Whitening in two visits' }));
    expect(renamed.page.cases[1].title).toBe('Whitening in two visits');
    expect((await patch(ids[1]!, {})).status).toBe(422);
    const other = await ready(ctx, 'dr-other');
    expect((await api(ctx, other.token, `/v1/portfolio/cases/${ids[0]}`, { method: 'PATCH', body: { title: 'Mine now' } })).status).toBe(404);
    expect((await patch('not-an-id', { title: 'Nope nope' })).status).toBe(404);
  });

  it('removing a case deletes its pictures at once and closes the gap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    const a = (await json(await addCase(ctx, u, caseMeta(1)))).case;
    const b = (await json(await addCase(ctx, u, caseMeta(2)))).case;
    expect(ctx.storage.files.size).toBe(4);
    expect((await api(ctx, u.token, `/v1/portfolio/cases/${a.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(ctx.storage.files.size).toBe(2);
    expect([...ctx.storage.files.keys()].sort()).toEqual(b.pictures.map((p: { key: string }) => p.key).sort());
    expect((await json(await api(ctx, u.token, '/v1/portfolio'))).page.cases.map((c: { position: number }) => c.position)).toEqual([0]);
    expect((await api(ctx, u.token, `/v1/portfolio/cases/${a.id}`, { method: 'DELETE' })).status).toBe(404);
    // The same case can be added again after it was removed.
    expect((await addCase(ctx, u, caseMeta(1))).status).toBe(201);
  });

  it('deleting the page removes everything, files included; the address is free at once', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    await addCase(ctx, u, caseMeta(1));
    await addCase(ctx, u, caseMeta(2));
    expect(ctx.storage.files.size).toBe(4);
    expect((await api(ctx, u.token, '/v1/portfolio', { method: 'DELETE' })).status).toBe(200);
    expect(ctx.storage.files.size).toBe(0);
    for (const t of ['portfolio_pages', 'portfolio_cases', 'portfolio_pictures']) expect(await rows(ctx, t)).toHaveLength(0);
    expect((await publicPage(ctx, 'dr-sara')).status).toBe(404);
    expect((await api(ctx, u.token, '/v1/portfolio', { method: 'DELETE' })).status).toBe(404);
    expect((await savePage(ctx, u, 'dr-sara')).status).toBe(200);
  });

  it('deleting the account leaves no picture behind', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const u = await ready(ctx);
    await addCase(ctx, u, caseMeta(1));
    expect(ctx.storage.files.size).toBe(2);
    const res = await api(ctx, owner.token, `/v1/admin/users/${u.id}`, { method: 'DELETE', body: { confirmEmail: u.email } });
    expect(res.status).toBe(204);
    expect(ctx.storage.files.size).toBe(0);
    for (const t of ['portfolio_pages', 'portfolio_cases', 'portfolio_pictures']) expect(await rows(ctx, t)).toHaveLength(0);
  });
});

describe('what anyone can read', () => {
  it('holds only the allow-listed fields, in order, with the pictures', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    const one = (await json(await addCase(ctx, u, caseMeta(1)))).case;
    await addCase(ctx, u, caseMeta(2));
    const res = await publicPage(ctx, 'dr-sara');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=30');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    const body = await json(res);
    expect(Object.keys(body).sort()).toEqual(['cases', 'city', 'clinic', 'handle', 'indexable', 'name', 'specialty', 'whatsapp']);
    expect(Object.keys(body.cases[0]).sort()).toEqual(['done', 'id', 'month', 'pictures', 'plan', 'specialty', 'title']);
    expect(body.cases.map((c: { title: string }) => c.title)).toEqual(['Smile makeover 1', 'Smile makeover 2']);
    const text = JSON.stringify(body);
    for (const secret of [u.id, u.email, u.phone, '00000000-0000-4000-8000']) expect(text).not.toContain(secret);
    const pic = await ctx.app.request(`/v1/public/portfolio/dr-sara/pic/${one.pictures[0].key}`);
    expect(pic.status).toBe(200);
    expect(pic.headers.get('content-type')).toBe('image/jpeg');
    expect(pic.headers.get('cache-control')).toBe('public, max-age=300');
    expect(pic.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await pic.arrayBuffer())[0]).toBe(0xff);
    // A key of another page, a made-up key and another handle are all the same 404.
    await ready(ctx, 'dr-other');
    expect((await ctx.app.request(`/v1/public/portfolio/dr-other/pic/${one.pictures[0].key}`)).status).toBe(404);
    expect((await ctx.app.request(`/v1/public/portfolio/dr-sara/pic/${'a'.repeat(48)}`)).status).toBe(404);
  });

  it('answers one 404 for unknown, unpublished and badly written addresses; republishing brings it back', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    const gone = await publicPage(ctx, 'nobody');
    expect(gone.status).toBe(404);
    const unpublished = await savePage(ctx, u, undefined, { published: false });
    expect((await json(unpublished)).page.published).toBe(false);
    const hidden = await publicPage(ctx, 'dr-sara');
    expect(hidden.status).toBe(404);
    expect(await json(hidden)).toEqual(await json(gone));
    expect((await publicPage(ctx, 'Bad_Handle')).status).toBe(404);
    expect((await json(await api(ctx, u.token, '/v1/portfolio'))).page.handle).toBe('dr-sara');
    await savePage(ctx, u, undefined, { published: true });
    expect((await publicPage(ctx, 'dr-sara')).status).toBe(200);
  });

  it('says noindex unless the owner allowed Google', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await ready(ctx);
    expect((await publicPage(ctx, 'dr-sara')).headers.get('x-robots-tag')).toBe('noindex');
    await ctx.db.run(sql`insert or replace into app_settings (key, value, updated_at) values ('global_features', '{"portfolioIndexable":true}', 1)`);
    const res = await publicPage(ctx, 'dr-sara');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect((await json(res)).indexable).toBe(true);
  });

  it('counts an open once per visitor per hour', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await ready(ctx);
    await publicPage(ctx, 'dr-sara', '198.51.100.1');
    await publicPage(ctx, 'dr-sara', '198.51.100.1');
    await publicPage(ctx, 'dr-sara', '198.51.100.2');
    expect((await json(await api(ctx, u.token, '/v1/portfolio'))).page.openCount).toBe(2);
  });

  it('takes a report without any name or text, and refuses an unknown page', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await ready(ctx);
    const post = (handle: string, body: unknown) =>
      ctx.app.request(`/v1/public/portfolio/${handle}/report`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9' }, body: JSON.stringify(body) });
    expect((await post('dr-sara', { reason: 'not_real' })).status).toBe(204);
    expect((await post('dr-sara', { reason: 'rude words' })).status).toBe(422);
    expect((await post('nobody', { reason: 'not_real' })).status).toBe(404);
    const stored = await rows(ctx, 'portfolio_reports');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ reason: 'not_real', case_id: null, dismissed_at: null });
  });
});
