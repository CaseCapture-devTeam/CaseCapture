import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { patientPageEndsAt, PATIENT_PAGE_ADOPT_HEADER, PATIENT_PAGE_CASE_HEADER, PATIENT_PAGE_KEY_BOX_HEADER, PATIENT_PAGE_REPLACE_HEADER } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser, type TestUser } from '../test/adminHelpers.js';

/**
 * ONE PATIENT = ONE LINK. The server remembers the page of a case (`case_ref`, the case's anonymous sync id) and a LOCKED copy of its key (`key_box`), so a second
 * device finds the page instead of making another, a stopped page comes back under the same id, and a page that passed its 90 days wakes up at the same address.
 */

const DAY = 86_400_000;
const BOX_A = 'A'.repeat(342);
const BOX_B = 'B'.repeat(342);
let counter = 0;
const newCase = (): string => `10000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

async function dentist(ctx: TestContext): Promise<TestUser> {
  return makeUser(ctx, 'user');
}
/** The page charge of a case, as `POST /v1/charges` leaves it (the proof a create needs). */
async function charged(ctx: TestContext, u: TestUser, ref: string = newCase()): Promise<string> {
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + u.id + ref}, ${u.id}, ${ref}, ${'ev-' + u.id + ref}, 'free_page', 1, 'patient_page')`);
  return ref;
}

const bytesOf = (n: number, fill = 7): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer(n)).fill(fill);
const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' });
const post = (ctx: TestContext, u: TestUser, ref: string, headers: Record<string, string> = {}, body: Uint8Array = bytesOf(64)) =>
  ctx.app.request('/v1/patient-pages', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'X-Charge-For': ref, ...headers }, body });
const put = (ctx: TestContext, u: TestUser, id: string, headers: Record<string, string> = {}, body: Uint8Array = bytesOf(32, 9)) =>
  ctx.app.request(`/v1/patient-pages/${id}`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), ...headers }, body });
const stop = (ctx: TestContext, u: TestUser, id: string) => ctx.app.request(`/v1/patient-pages/${id}`, { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
const list = (ctx: TestContext, u: TestUser) => ctx.app.request('/v1/patient-pages', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
const forCase = (ctx: TestContext, u: TestUser | null, ref: string) => ctx.app.request(`/v1/patient-pages/case/${ref}`, { headers: u ? { Authorization: `Bearer ${u.token}` } : {} });
const open = (ctx: TestContext, id: string, ip = '203.0.113.1') => ctx.app.request(`/v1/public/patient-page/${id}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });
const setCap = (ctx: TestContext, value: string) => ctx.db.run(sql`insert into app_settings (key, value) values ('patient_pages_max', ${value}) on conflict (key) do update set value = excluded.value`);
const rows = (ctx: TestContext) => ctx.db.all<Record<string, unknown>>(sql`select * from patient_pages order by created_at, id`);
const row = async (ctx: TestContext, id: string) => (await rows(ctx)).find((r) => r.id === id);

async function make(ctx: TestContext, u: TestUser, ref: string = newCase(), headers: Record<string, string> = {}): Promise<{ id: string; ref: string }> {
  await charged(ctx, u, ref).catch(() => undefined); // already charged for a case this test charged before
  const res = await post(ctx, u, ref, headers);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return { id: (await json(res)).page.id, ref };
}

describe('create: the case and the locked key are kept', () => {
  it('stores the case reference (lower-cased) and the key box, and nothing else about the case', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const ref = newCase();
    await charged(ctx, u, ref);
    const res = await post(ctx, u, ref.toUpperCase(), { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_A });
    expect(res.status).toBe(201);
    const { page } = await json(res);
    expect(page.alive).toBe(true);
    expect(await row(ctx, page.id)).toMatchObject({ case_ref: ref, key_box: BOX_A, user_id: u.id });
  });

  it('a key box that does not look like a box is ignored (stored as nothing), a missing one too', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const a = await make(ctx, u, newCase(), { [PATIENT_PAGE_KEY_BOX_HEADER]: 'short' });
    const b = await make(ctx, u);
    expect((await row(ctx, a.id))!.key_box).toBeNull();
    expect((await row(ctx, b.id))!.key_box).toBeNull();
  });

  it('a second create for the same case answers 409 page_exists with the existing id and box, stores nothing and leaves no bytes', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const first = await make(ctx, u, newCase(), { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_A });
    expect(ctx.storage.files.size).toBe(1);
    const res = await post(ctx, u, first.ref, { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_B }, bytesOf(100, 5));
    expect(res.status).toBe(409);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ error: { code: 'page_exists', message: expect.any(String) }, id: first.id, keyBox: BOX_A });
    expect(await rows(ctx)).toHaveLength(1);
    expect((await row(ctx, first.id))!.key_box).toBe(BOX_A);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('answers 409 also while the case page is switched off or past its 90 days, and even when the dentist is at the cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const a = await make(ctx, u);
    await stop(ctx, u, a.id);
    expect((await post(ctx, u, a.ref)).status).toBe(409);
    const b = await make(ctx, u);
    ctx.advance(91 * DAY);
    expect((await post(ctx, u, b.ref)).status).toBe(409);
    await setCap(ctx, '1');
    await make(ctx, u);
    const refused = await post(ctx, u, a.ref);
    expect(refused.status).toBe(409); // never a cap error for a case that already has its page
  });

  it('another dentist can use the same case reference for their own page (the reference is per dentist)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const v = await dentist(ctx);
    const ref = newCase();
    await make(ctx, u, ref);
    await make(ctx, v, ref);
    expect(await rows(ctx)).toHaveLength(2);
  });

  it('with the replace header the old page is stopped, unlinked and purged with its bytes, and the new one takes the case (the case paid once)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const old = await make(ctx, u, newCase(), { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_A });
    expect((await open(ctx, old.id)).status).toBe(200);
    const res = await post(ctx, u, old.ref, { [PATIENT_PAGE_REPLACE_HEADER]: '1', [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_B });
    expect(res.status).toBe(201);
    const fresh = (await json(res)).page;
    expect(fresh.id).not.toBe(old.id);
    expect((await open(ctx, old.id, '203.0.113.2')).status).toBe(404);
    expect((await open(ctx, fresh.id, '203.0.113.3')).status).toBe(200);
    expect(await row(ctx, old.id)).toBeUndefined();
    expect(await row(ctx, fresh.id)).toMatchObject({ case_ref: old.ref, key_box: BOX_B });
    expect(ctx.storage.files.size).toBe(1);
    const ledger = await ctx.db.all(sql`select id from quota_ledger where kind = 'patient_page' and case_uuid = ${old.ref}`);
    expect(ledger).toHaveLength(1);
  });

  it('replace on a case that has no page is just a create; replace never skips the payment', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    expect((await post(ctx, u, newCase(), { [PATIENT_PAGE_REPLACE_HEADER]: '1' })).status).toBe(402);
    const ref = await charged(ctx, u);
    expect((await post(ctx, u, ref, { [PATIENT_PAGE_REPLACE_HEADER]: '1' })).status).toBe(201);
  });
});

describe('update: a switched-off or expired page comes back under the same id', () => {
  it('wakes a stopped page: the same id, new bytes, open again, the open count kept', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u);
    await open(ctx, p.id, '203.0.113.1');
    expect((await stop(ctx, u, p.id)).status).toBe(200);
    expect((await open(ctx, p.id, '203.0.113.2')).status).toBe(404);
    expect(ctx.storage.files.size).toBe(0);
    ctx.advance(DAY);
    const res = await put(ctx, u, p.id, {}, bytesOf(50, 3));
    expect(res.status).toBe(200);
    expect((await json(res)).page).toMatchObject({ id: p.id, alive: true, openCount: 1, updatedAt: ctx.now() });
    const stored = (await row(ctx, p.id))!;
    expect(stored).toMatchObject({ revoked_at: null, size: 50, case_ref: p.ref });
    expect(String(stored.storage_key)).toMatch(/^[a-f0-9]{48}$/);
    const served = await open(ctx, p.id, '203.0.113.3');
    expect(served.status).toBe(200);
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...bytesOf(50, 3)]);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('wakes an expired page (past its 90 days) at the same address, also after the server finished it off', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u);
    ctx.advance(91 * DAY);
    expect((await open(ctx, p.id)).status).toBe(404); // the open marks it stopped and deletes its bytes
    await list(ctx, u); // and the next list marks the row bytes-gone
    expect((await row(ctx, p.id))!.storage_key).toBe(`gone:${p.id}`);
    expect(ctx.storage.files.size).toBe(0);
    const res = await put(ctx, u, p.id);
    expect(res.status).toBe(200);
    expect((await open(ctx, p.id, '203.0.113.9')).status).toBe(200);
    expect((await json(await list(ctx, u))).items.map((x: { id: string }) => x.id)).toEqual([p.id]);
  });

  it('waking a dead page needs room under the cap: refused with 429 patient_page_limit, nothing written, no bytes left; a live page updates at the cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const a = await make(ctx, u);
    await stop(ctx, u, a.id);
    const b = await make(ctx, u);
    await setCap(ctx, '1');
    const filesBefore = ctx.storage.files.size;
    const refused = await put(ctx, u, a.id);
    expect(refused.status).toBe(429);
    expect((await json(refused)).error.code).toBe('patient_page_limit');
    expect((await row(ctx, a.id))!.revoked_at).not.toBeNull();
    expect(ctx.storage.files.size).toBe(filesBefore);
    expect((await put(ctx, u, b.id)).status).toBe(200); // already alive: never blocked by the cap
    await stop(ctx, u, b.id);
    expect((await put(ctx, u, a.id)).status).toBe(200); // room again
  });

  it("somebody else's page is still 404 page_gone (even when the cap is full) and changes nothing", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const v = await dentist(ctx);
    const theirs = await make(ctx, v);
    await stop(ctx, v, theirs.id);
    await setCap(ctx, '1');
    await make(ctx, u);
    const res = await put(ctx, u, theirs.id, { [PATIENT_PAGE_CASE_HEADER]: newCase(), [PATIENT_PAGE_ADOPT_HEADER]: '1' });
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('page_gone');
    expect((await row(ctx, theirs.id))!.revoked_at).not.toBeNull();
    expect(ctx.storage.files.size).toBe(1);
  });
});

describe('update: the case is set once, adopt moves it, the key box is replaced', () => {
  /** A page without a case, as every page made before this change is. */
  async function legacy(ctx: TestContext, u: TestUser): Promise<string> {
    const p = await make(ctx, u);
    await ctx.db.run(sql`update patient_pages set case_ref = null where id = ${p.id}`);
    return p.id;
  }

  it('sets the case when the page has none and nobody else holds it; a second, different case does not change it', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const id = await legacy(ctx, u);
    const ref = newCase();
    expect((await put(ctx, u, id, { [PATIENT_PAGE_CASE_HEADER]: ref.toUpperCase() })).status).toBe(200);
    expect((await row(ctx, id))!.case_ref).toBe(ref);
    expect((await put(ctx, u, id, { [PATIENT_PAGE_CASE_HEADER]: newCase() })).status).toBe(200);
    expect((await row(ctx, id))!.case_ref).toBe(ref); // set once
    expect((await put(ctx, u, id, { [PATIENT_PAGE_CASE_HEADER]: 'not-a-uuid' })).status).toBe(200);
    expect((await row(ctx, id))!.case_ref).toBe(ref);
  });

  it('does not take a case another page of the same dentist already holds', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const held = await make(ctx, u);
    const id = await legacy(ctx, u);
    expect((await put(ctx, u, id, { [PATIENT_PAGE_CASE_HEADER]: held.ref })).status).toBe(200);
    expect((await row(ctx, id))!.case_ref).toBeNull();
    expect((await row(ctx, held.id))!.case_ref).toBe(held.ref);
  });

  it('adopt: this page takes the case and every other page of that case is stopped and let go', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const held = await make(ctx, u);
    const mine = await make(ctx, u);
    expect((await open(ctx, held.id)).status).toBe(200);
    const res = await put(ctx, u, mine.id, { [PATIENT_PAGE_CASE_HEADER]: held.ref, [PATIENT_PAGE_ADOPT_HEADER]: '1' });
    expect(res.status).toBe(200);
    expect((await row(ctx, mine.id))!.case_ref).toBe(held.ref);
    expect((await row(ctx, held.id))!).toMatchObject({ case_ref: null });
    expect((await row(ctx, held.id))!.revoked_at).not.toBeNull();
    expect((await open(ctx, held.id, '203.0.113.5')).status).toBe(404);
    expect((await open(ctx, mine.id, '203.0.113.6')).status).toBe(200);
    expect((await json(await forCase(ctx, u, held.ref))).page.id).toBe(mine.id);
    await list(ctx, u); // the next visit purges the let-go page with its bytes
    expect(await row(ctx, held.id)).toBeUndefined();
    expect(ctx.storage.files.size).toBe(1);
  });

  it('adopt never touches another dentist, and a page that is not theirs adopts nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const v = await dentist(ctx);
    const ref = newCase();
    const theirs = await make(ctx, v, ref);
    const stranger = await make(ctx, v);
    const res = await put(ctx, u, stranger.id, { [PATIENT_PAGE_CASE_HEADER]: ref, [PATIENT_PAGE_ADOPT_HEADER]: '1' });
    expect(res.status).toBe(404);
    expect((await row(ctx, theirs.id))!).toMatchObject({ case_ref: ref, revoked_at: null });
    const mine = await make(ctx, u);
    expect((await put(ctx, u, mine.id, { [PATIENT_PAGE_CASE_HEADER]: ref, [PATIENT_PAGE_ADOPT_HEADER]: '1' })).status).toBe(200);
    expect((await row(ctx, theirs.id))!).toMatchObject({ case_ref: ref, revoked_at: null });
  });

  it('adopt without a valid case does nothing to other pages', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const held = await make(ctx, u);
    const mine = await make(ctx, u);
    expect((await put(ctx, u, mine.id, { [PATIENT_PAGE_ADOPT_HEADER]: '1' })).status).toBe(200);
    expect((await row(ctx, held.id))!.revoked_at).toBeNull();
  });

  it('the key box is replaced by a valid one, kept when none comes, and a malformed one is ignored', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u, newCase(), { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_A });
    await put(ctx, u, p.id);
    expect((await row(ctx, p.id))!.key_box).toBe(BOX_A);
    await put(ctx, u, p.id, { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_B });
    expect((await row(ctx, p.id))!.key_box).toBe(BOX_B);
    await put(ctx, u, p.id, { [PATIENT_PAGE_KEY_BOX_HEADER]: 'nope' });
    expect((await row(ctx, p.id))!.key_box).toBe(BOX_B);
  });
});

describe('GET /v1/patient-pages/case/:ref', () => {
  it('finds the page of the dentist case (alive) with its locked key', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u, newCase(), { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_A });
    const res = await forCase(ctx, u, p.ref.toUpperCase());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ page: { id: p.id, createdAt: ctx.now(), updatedAt: ctx.now(), endsAt: patientPageEndsAt(ctx.now()), size: 64, openCount: 0, lastOpenedAt: null, alive: true }, keyBox: BOX_A });
  });

  it('also finds a page that is switched off or past its 90 days (alive false), and a page without a box (keyBox null)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const a = await make(ctx, u);
    const b = await make(ctx, u);
    await stop(ctx, u, a.id);
    ctx.advance(91 * DAY);
    const sa = await json(await forCase(ctx, u, a.ref));
    const sb = await json(await forCase(ctx, u, b.ref));
    expect(sa).toMatchObject({ page: { id: a.id, alive: false }, keyBox: null });
    expect(sb).toMatchObject({ page: { id: b.id, alive: false }, keyBox: null });
  });

  it('answers 404 page_none for a case without a page, for another dentist reference, for something that is not a UUID, and 401 without a login', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const v = await dentist(ctx);
    const theirs = await make(ctx, v);
    for (const ref of [newCase(), theirs.ref, 'nope', '..%2F..', theirs.ref + 'x']) {
      const res = await forCase(ctx, u, ref);
      expect([ref, res.status]).toEqual([ref, 404]);
      expect((await json(res)).error.code).toBe('page_none');
    }
    expect((await forCase(ctx, null, theirs.ref)).status).toBe(401);
  });

  it('is not swallowed by the page routes: /patient-pages/case/<uuid> never reads as a page id', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u);
    expect((await forCase(ctx, u, p.ref)).status).toBe(200);
    expect((await ctx.app.request(`/v1/patient-pages/case`, { method: 'PUT', headers: auth(u), body: bytesOf(8) })).status).toBe(404);
  });
});

describe('the rows of a case are kept, the bytes go once', () => {
  it('stopping deletes the bytes once and marks the row; the next list or create never deletes them again; the row stays', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u);
    const key = String((await row(ctx, p.id))!.storage_key);
    const del = vi.spyOn(ctx.storage, 'delete');
    await stop(ctx, u, p.id);
    expect(del.mock.calls.map((c) => c[0])).toEqual([key]);
    expect((await row(ctx, p.id))).toMatchObject({ storage_key: `gone:${p.id}`, case_ref: p.ref });
    await stop(ctx, u, p.id); // a second stop changes nothing
    await list(ctx, u);
    await make(ctx, u);
    ctx.advance(95 * DAY);
    await list(ctx, u);
    expect(del.mock.calls.filter((c) => c[0] === key)).toHaveLength(1);
    expect(del.mock.calls.every((c) => !String(c[0]).startsWith('gone:'))).toBe(true);
    expect(await row(ctx, p.id)).toBeDefined();
  });

  it('a page past its 90 days: the first knock deletes the bytes once, the row stays with the same case', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const p = await make(ctx, u);
    const key = String((await row(ctx, p.id))!.storage_key);
    ctx.advance(91 * DAY);
    const del = vi.spyOn(ctx.storage, 'delete');
    await open(ctx, p.id, '203.0.113.1');
    await open(ctx, p.id, '203.0.113.2');
    await list(ctx, u);
    expect(del.mock.calls.map((c) => c[0])).toEqual([key]);
    expect(await row(ctx, p.id)).toMatchObject({ storage_key: `gone:${p.id}`, case_ref: p.ref });
  });

  it('a dead row WITHOUT a case is deleted with its bytes, as before', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const kept = await make(ctx, u);
    const legacy = await make(ctx, u);
    await ctx.db.run(sql`update patient_pages set case_ref = null where id = ${legacy.id}`);
    await stop(ctx, u, kept.id);
    await stop(ctx, u, legacy.id);
    await list(ctx, u);
    expect(await row(ctx, legacy.id)).toBeUndefined();
    expect(await row(ctx, kept.id)).toBeDefined();
    expect(ctx.storage.files.size).toBe(0);
  });

  it('dead rows of a case do not count towards the cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    await setCap(ctx, '1');
    const a = await make(ctx, u);
    await stop(ctx, u, a.id);
    expect((await post(ctx, u, await charged(ctx, u))).status).toBe(201);
  });
});

describe('what the server stores of the key', () => {
  it('only the locked box is stored: neither the page key, nor the page text, appears in any column, answer or header', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await dentist(ctx);
    const PAGE_KEY = 'PAGEKEY-MARKER-q8Zr3vT1nW0xLk5mYdHc7JfPaUe2bGs4oXi'; // the page key, which a device never sends
    const TEXT = 'PATIENT-AHMED-ORTHO <html>case text</html>';
    const ref = await charged(ctx, u);
    const seen: string[] = [];
    const created = await post(ctx, u, ref, { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_A }, new TextEncoder().encode('ciphertext-stand-in'));
    seen.push(await created.clone().text());
    const { page } = await json(created);
    const dup = await post(ctx, u, ref, { [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_B }, new TextEncoder().encode('ciphertext-stand-in'));
    seen.push(await dup.text(), [...dup.headers.entries()].join('|'));
    const upd = await put(ctx, u, page.id, { [PATIENT_PAGE_CASE_HEADER]: ref, [PATIENT_PAGE_KEY_BOX_HEADER]: BOX_B });
    seen.push(await upd.text());
    const found = await forCase(ctx, u, ref);
    seen.push(await found.text(), [...found.headers.entries()].join('|'));
    seen.push(JSON.stringify(await rows(ctx)));
    for (const text of seen) {
      expect(text).not.toContain(PAGE_KEY);
      expect(text).not.toContain(TEXT);
    }
    const stored = (await row(ctx, page.id))!;
    expect(stored.key_box).toBe(BOX_B);
    expect(String(stored.key_box)).toHaveLength(342);
  });
});
