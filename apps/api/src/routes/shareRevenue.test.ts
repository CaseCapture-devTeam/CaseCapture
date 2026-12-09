import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

// a few of these make fifty requests in one test: allow for a busy machine
vi.setConfig({ testTimeout: 60_000 });
import { SHARE_EXTRA_DAYS, SHARE_PW_ITERATIONS, shareDownloadRef, startOfLocalDay } from '@casecapture/shared';
import { endAfterDays } from '../lib/billingMath.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { subscribeTo } from '../test/sharePlanHelpers.js';
import { fakePushService, makePhone } from '../test/pushHelpers.js';
import { appSettings, plans, users } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';

/**
 * Shared links as income (round 37, set 6): how many live links a dentist may hold (trial 2, wallet 3, Basic 5, Pro 15 plus paid extras), "One more link", the Pro options (readable address, no expiry, password),
 * the viewer's PDF, the link insights and a viewer's locked question. The privacy rule holds throughout: no row carries anything readable about a case or a patient.
 */

const BYTES = new Uint8Array(64).fill(3);
const PDF = new Uint8Array(200).fill(9);
const BOX = 'Qm94'.repeat(85) + 'AB'; // 342 characters
const PW_BOX = `v1.${SHARE_PW_ITERATIONS}.${'a'.repeat(22)}.${'b'.repeat(86)}`;

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const create = (ctx: TestContext, u: TestUser, headers: Record<string, string> = {}) =>
  ctx.app.request('/v1/share', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/octet-stream', ...headers }, body: BYTES });
const make = async (ctx: TestContext, u: TestUser, headers: Record<string, string> = {}): Promise<string> => {
  const res = await create(ctx, u, headers);
  if (res.status !== 201) throw new Error(`create failed ${res.status} ${await res.text()}`);
  return (await json(res)).share.id as string;
};
const list = async (ctx: TestContext, u: TestUser) => json(await api(ctx, u.token, '/v1/share'));
const options = (ctx: TestContext, u: TestUser, id: string, body: unknown) => api(ctx, u.token, `/v1/share/${id}/options`, { method: 'PUT', body });
const putPdf = (ctx: TestContext, u: TestUser, id: string, bytes: Uint8Array = PDF) =>
  ctx.app.request(`/v1/share/${id}/pdf`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/octet-stream' }, body: bytes });
const open = (ctx: TestContext, path: string, ip = '198.51.100.1') => ctx.app.request(path, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip } });
const setSetting = (ctx: TestContext, key: string, value: unknown) => ctx.db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });

async function addHandle(ctx: TestContext, u: TestUser, handle = 'yousef') {
  await ctx.db.run(sql`insert into portfolio_pages (user_id, handle, name, created_at, updated_at) values (${u.id}, ${handle}, 'Dr Yousef', ${ctx.now()}, ${ctx.now()})`);
}
async function addAccountKey(ctx: TestContext, u: TestUser) {
  await ctx.db.run(sql`insert into team_account_keys (user_id, public_key, wrapped_key, salt, iterations, created_at, updated_at) values (${u.id}, ${'K'.repeat(400)}, ${'W'.repeat(1600)}, ${'s'.repeat(22)}, 600000, ${ctx.now()}, ${ctx.now()})`);
}
const pro = async (ctx: TestContext) => {
  const u = await makeUser(ctx);
  await subscribeTo(ctx, u.id, 'pro');
  return u;
};
const basic = async (ctx: TestContext) => {
  const u = await makeUser(ctx);
  await subscribeTo(ctx, u.id, 'basic');
  return u;
};
/** A dentist with 20 EGP... of wallet credit: the charge takes it (the Egypt catalogue prices a credit at 20 EGP). */
async function topUp(ctx: TestContext, u: TestUser, piasters = 10_000) {
  await ctx.db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, created_at) values (${randomUUID()}, ${u.id}, 'topup', ${piasters}, ${ctx.now()})`);
  await ctx.db.update(users).set({ walletBalance: piasters }).where(eq(users.id, u.id));
}
const charge = (ctx: TestContext, u: TestUser, kind: 'share_extra' | 'share_download', caseRef: string) => api(ctx, u.token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind } });

describe('how many live links a dentist may hold', () => {
  it('trial 2, wallet-only 3, Basic 5, Pro 15: the list says what the dentist pays for and the 429 comes at the number', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const trial = await makeUser(ctx);
    expect(await list(ctx, trial)).toMatchObject({ active: 0, max: 2, baseMax: 2, plan: 'trial', extras: 0, pro: false });
    await make(ctx, trial);
    await make(ctx, trial);
    expect((await create(ctx, trial)).status).toBe(429);

    const wallet = await makeUser(ctx);
    await topUp(ctx, wallet);
    expect(await list(ctx, wallet)).toMatchObject({ max: 3, plan: 'wallet' });
    for (let i = 0; i < 3; i++) await make(ctx, wallet);
    const refused = await create(ctx, wallet);
    expect(refused.status).toBe(429);
    expect((await json(refused)).error.code).toBe('share_limit_active');

    const b = await basic(ctx);
    expect(await list(ctx, b)).toMatchObject({ max: 5, plan: 'basic', pro: false });
    for (let i = 0; i < 5; i++) await make(ctx, b);
    expect((await create(ctx, b)).status).toBe(429);

    const p = await pro(ctx);
    expect(await list(ctx, p)).toMatchObject({ max: 15, plan: 'pro', pro: true });
    for (let i = 0; i < 9; i++) await make(ctx, p); // (the daily limit of new links is 10; the cap itself is 15)
    expect((await list(ctx, p)).active).toBe(9);
  });

  it("the owner's numbers win: a plan's features.shareLinks and the trial / wallet settings", async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    await ctx.db.update(plans).set({ features: { formats: ['pdf'], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false, shareLinks: 7 } }).where(eq(plans.code, 'basic'));
    await setSetting(ctx, 'share_links_trial', 4);
    await setSetting(ctx, 'share_links_wallet', 6);
    const b = await basic(ctx);
    expect((await list(ctx, b)).max).toBe(7);
    const t = await makeUser(ctx);
    expect((await list(ctx, t)).max).toBe(4);
    const w = await makeUser(ctx);
    await topUp(ctx, w);
    expect((await list(ctx, w)).max).toBe(6);
    // nonsense in the settings or in a plan means the usual number
    await setSetting(ctx, 'share_links_trial', 'lots');
    await ctx.db.update(plans).set({ features: { formats: ['pdf'], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false, shareLinks: 0 } }).where(eq(plans.code, 'basic'));
    expect((await list(ctx, t)).max).toBe(2);
    expect((await list(ctx, b)).max).toBe(5);
  });

  it('the owner can read and change the trial and wallet numbers in the console settings', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const admin = await makeUser(ctx, 'owner');
    const read = async () => (await json(await api(ctx, admin.token, '/v1/admin/settings'))).rules;
    expect(await read()).toMatchObject({ shareLinksTrial: 2, shareLinksWallet: 3 });
    const rules = await read();
    const res = await api(ctx, admin.token, '/v1/admin/settings/rules', { method: 'PUT', body: { ...rules, shareLinksTrial: 3, shareLinksWallet: 4 } });
    expect(res.status).toBe(200);
    expect(await read()).toMatchObject({ shareLinksTrial: 3, shareLinksWallet: 4 });
    expect((await api(ctx, admin.token, '/v1/admin/settings/rules', { method: 'PUT', body: { ...rules, shareLinksTrial: 0 } })).status).toBe(422);
    // an older console tab that does not know the two keeps what is stored
    const { shareLinksTrial: _a, shareLinksWallet: _b, ...old } = rules;
    expect((await api(ctx, admin.token, '/v1/admin/settings/rules', { method: 'PUT', body: old })).status).toBe(200);
    expect(await read()).toMatchObject({ shareLinksTrial: 3, shareLinksWallet: 4 });
  });
});

describe('One more link', () => {
  async function bought(ctx: TestContext, u: TestUser, shareId?: string) {
    const id = randomUUID();
    expect((await charge(ctx, u, 'share_extra', id)).status).toBe(200);
    const res = await api(ctx, u.token, '/v1/share/extras', { body: { id, ...(shareId ? { shareId } : {}) } });
    return { id, res };
  }

  it('is charged once (kind share_extra) and raises the cap by one for 30 days; the link made with it rides on it and ends with it', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await basic(ctx);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await make(ctx, u));
    expect((await create(ctx, u)).status).toBe(429);

    const { id: extraId, res } = await bought(ctx, u);
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.extra).toMatchObject({ id: extraId, shareId: null, endsAt: endAfterDays(ctx.now(), SHARE_EXTRA_DAYS) });
    expect(body).toMatchObject({ active: 5, max: 6 });
    expect(await list(ctx, u)).toMatchObject({ max: 6, baseMax: 5, extras: 1 });

    // the one charge (and nothing more) is in the ledger
    const rows = await ctx.db.all<Record<string, unknown>>(sql`select kind, case_uuid, source, cycle from quota_ledger where user_id = ${u.id} and kind = 'share_extra'`);
    expect(rows).toEqual([{ kind: 'share_extra', case_uuid: extraId, source: 'plan', cycle: 1 }]);
    // sending the same registration again changes nothing and charges nothing
    expect((await api(ctx, u.token, '/v1/share/extras', { body: { id: extraId } })).status).toBe(201);
    expect((await charge(ctx, u, 'share_extra', extraId)).status).toBe(200);
    expect(await ctx.db.all(sql`select id from quota_ledger where user_id = ${u.id} and kind = 'share_extra'`)).toHaveLength(1);

    const rider = await make(ctx, u);
    const mine = (await list(ctx, u)).shares.find((s: { id: string }) => s.id === rider);
    expect(mine.extraEndsAt).toBe(endAfterDays(ctx.now(), SHARE_EXTRA_DAYS));
    expect((await create(ctx, u)).status).toBe(429);

    // after 30 days the extra ends, and the link that rode on it ends with it (the plan's five stay; they were opened or fresh enough? no: they are 30 days old, so only keep-alive opens count)
    for (const id of ids) expect((await open(ctx, `/v1/public/share/${id}`, '198.51.100.7')).status).toBe(200);
    const extraEnd = endAfterDays(ctx.now(), SHARE_EXTRA_DAYS); // 30 CALENDAR days later at the same clock time in Cairo (a clock change in between makes it an hour more or less than 30 x 24 h)
    ctx.advance(6 * DAY_MS);
    expect((await open(ctx, `/v1/public/share/${rider}`, '198.51.100.8')).status).toBe(200); // still riding on its extra
    ctx.setNow(extraEnd + 1);
    expect((await open(ctx, `/v1/public/share/${rider}`, '198.51.100.9')).status).toBe(404);
    expect((await list(ctx, u)).extras).toBe(0);
  });

  it('refuses an extra that was not paid, never takes another dentist\'s id, and renews from the end of the old one', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await basic(ctx);
    const unpaid = await api(ctx, u.token, '/v1/share/extras', { body: { id: randomUUID() } });
    expect(unpaid.status).toBe(402);
    expect((await json(unpaid)).error.code).toBe('share_extra_unpaid');

    const { res } = await bought(ctx, u);
    const first = (await json(res)).extra;
    const shareId = await make(ctx, u);
    // an extra RENEWAL for a link starts when the old extra ends
    const again = await bought(ctx, u, shareId);
    expect(again.res.status).toBe(201);
    expect((await json(again.res)).extra).toMatchObject({ shareId, startsAt: ctx.now(), endsAt: endAfterDays(ctx.now(), SHARE_EXTRA_DAYS) });
    const renewal = await bought(ctx, u, shareId);
    expect((await json(renewal.res)).extra).toMatchObject({ shareId, startsAt: endAfterDays(ctx.now(), SHARE_EXTRA_DAYS), endsAt: endAfterDays(endAfterDays(ctx.now(), SHARE_EXTRA_DAYS), SHARE_EXTRA_DAYS) });
    expect(first.id).toBeTruthy();

    // somebody else's id (the ledger row is theirs) is not mine
    const other = await basic(ctx);
    expect((await api(ctx, other.token, '/v1/share/extras', { body: { id: again.id } })).status).toBe(409);
    // a link that is not mine
    const stranger = await make(ctx, other);
    const paid = randomUUID();
    await charge(ctx, u, 'share_extra', paid);
    expect((await api(ctx, u.token, '/v1/share/extras', { body: { id: paid, shareId: stranger } })).status).toBe(404);
  });

  it('a dentist with nothing to pay with gets the usual 402 from the charge, and no extra', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle, kind) values (${randomUUID()}, ${u.id}, ${randomUUID()}, ${randomUUID()}, 'trial', ${ctx.now()}, 1, 'export')`);
    const id = randomUUID();
    expect((await charge(ctx, u, 'share_extra', id)).status).toBe(402);
    expect((await api(ctx, u.token, '/v1/share/extras', { body: { id } })).status).toBe(402);
  });

  it('a wallet dentist pays 1 credit from the wallet, once, with its own wallet row', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle, kind) values (${randomUUID()}, ${u.id}, ${randomUUID()}, ${randomUUID()}, 'trial', ${ctx.now()}, 1, 'export')`);
    await topUp(ctx, u, 10_000);
    const { id } = await bought(ctx, u);
    expect(await ctx.db.all(sql`select kind, source, charged from quota_ledger where user_id = ${u.id} and case_uuid = ${id}`)).toEqual([{ kind: 'share_extra', source: 'wallet', charged: 2_000 }]);
    expect(await ctx.db.all(sql`select kind, amount, cycle from wallet_ledger where user_id = ${u.id} and kind = 'charge'`)).toEqual([{ kind: 'charge', amount: -2_000, cycle: -4 }]);
  });
});

describe('Pro options: readable address, no expiry, password', () => {
  it('a Basic dentist is told it is a Pro thing (403) and nothing changes', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await basic(ctx);
    await addHandle(ctx, u);
    const id = await make(ctx, u);
    const res = await options(ctx, u, id, { slug: 'class-ii', noExpiry: true });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('share_pro_only');
    expect((await list(ctx, u)).shares[0]).toMatchObject({ slug: null, noExpiry: false, hasPassword: false });
  });

  it('a readable address needs the dentist\'s portfolio address; the name is unique per dentist and freed when the link goes', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    const none = await options(ctx, u, id, { slug: 'class-ii-case' });
    expect(none.status).toBe(409);
    expect((await json(none)).error.code).toBe('share_needs_handle');
    await addHandle(ctx, u);
    expect((await options(ctx, u, id, { slug: 'Bad Name!' })).status).toBe(422);
    const ok = await options(ctx, u, id, { slug: 'class-ii-case' });
    expect(ok.status).toBe(200);
    expect((await json(ok)).share).toMatchObject({ slug: 'class-ii-case', handle: 'yousef' });

    const second = await make(ctx, u);
    const taken = await options(ctx, u, second, { slug: 'class-ii-case' });
    expect(taken.status).toBe(409);
    expect((await json(taken)).error.code).toBe('share_slug_taken');
    // another dentist may use the same name under their own address
    const v = await pro(ctx);
    await addHandle(ctx, v, 'sara');
    expect((await options(ctx, v, await make(ctx, v), { slug: 'class-ii-case' })).status).toBe(200);

    // removing the link frees the name
    expect((await api(ctx, u.token, `/v1/share/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await options(ctx, u, second, { slug: 'class-ii-case' })).status).toBe(200);
  });

  it('/v1/public/share/by/<handle>/<name> gives the same ciphertext and the headers of the id route; unknown names, handles and dead links are one 404', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    await addHandle(ctx, u);
    const id = await make(ctx, u);
    await options(ctx, u, id, { slug: 'class-ii-case', pwBox: PW_BOX });
    const byId = await open(ctx, `/v1/public/share/${id}`, '198.51.100.1');
    const bySlug = await open(ctx, '/v1/public/share/by/yousef/class-ii-case', '198.51.100.2');
    expect(bySlug.status).toBe(200);
    expect(new Uint8Array(await bySlug.arrayBuffer())).toEqual(new Uint8Array(await byId.arrayBuffer()));
    expect(bySlug.headers.get('x-share-id')).toBe(id);
    expect(bySlug.headers.get('x-share-pw')).toBe(PW_BOX);
    expect(bySlug.headers.get('x-share-pdf')).toBeNull();
    expect(bySlug.headers.get('cache-control')).toBe('no-store');
    for (const path of ['/v1/public/share/by/yousef/nope', '/v1/public/share/by/nobody/class-ii-case', '/v1/public/share/by/yousef/Bad_Name', '/v1/public/share/by/ab/class-ii-case']) {
      const res = await open(ctx, path);
      expect(res.status, path).toBe(404);
      expect((await json(res)).error.code).toBe('share_gone');
    }
    // the open of the readable address counts like any open
    expect((await list(ctx, u)).shares[0].openCount).toBe(2);
    await api(ctx, u.token, `/v1/share/${id}`, { method: 'DELETE' });
    expect((await open(ctx, '/v1/public/share/by/yousef/class-ii-case')).status).toBe(404);
  });

  it('a password lock is stored as it comes (the server cannot open it), only in its exact shape, and can be removed', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    expect((await options(ctx, u, id, { pwBox: 'hello' })).status).toBe(422);
    expect((await options(ctx, u, id, { pwBox: `v1.1000.${'a'.repeat(22)}.${'b'.repeat(86)}` })).status).toBe(422); // too few rounds
    const ok = await options(ctx, u, id, { pwBox: PW_BOX });
    expect((await json(ok)).share.hasPassword).toBe(true);
    expect(await ctx.db.all(sql`select pw_box from share_links where id = ${id}`)).toEqual([{ pw_box: PW_BOX }]);
    expect((await json(await options(ctx, u, id, { pwBox: null }))).share.hasPassword).toBe(false);
  });

  it('"no expiry" keeps a Pro link alive past 7 days without opens, and its bytes in the store without an expiry; a dentist who leaves Pro goes back to the 7-day rule', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const forever = await make(ctx, u);
    const normal = await make(ctx, u);
    expect((await json(await options(ctx, u, forever, { noExpiry: true }))).share.noExpiry).toBe(true);
    const row = (await ctx.db.all<{ storage_key: string }>(sql`select storage_key from share_links where id = ${forever}`))[0]!;
    expect(ctx.storage.files.get(row.storage_key)?.ttlSeconds).toBeUndefined();
    ctx.advance(30 * DAY_MS);
    expect((await open(ctx, `/v1/public/share/${forever}`)).status).toBe(200);
    expect((await open(ctx, `/v1/public/share/${normal}`)).status).toBe(404);
    // the subscription ends: the next list (the owner's own call) switches the flag off, and the idle rule applies again
    await ctx.db.run(sql`update subscriptions set ends_at = ${ctx.now() - 1}, status = 'expired' where user_id = ${u.id}`);
    ctx.advance(8 * DAY_MS);
    const after = await list(ctx, u);
    expect(after.pro).toBe(false);
    expect(after.shares).toHaveLength(0);
    expect((await open(ctx, `/v1/public/share/${forever}`, '198.51.100.55')).status).toBe(404);
  });
});

describe('a no-expiry link keeps its bytes when the copy is updated', () => {
  it('the updated copy is stored without an expiry and the open does not give it one', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    await options(ctx, u, id, { noExpiry: true });
    const res = await ctx.app.request(`/v1/share/${id}`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(80).fill(7) });
    expect(res.status).toBe(200);
    const [row] = await ctx.db.all<{ storage_key: string }>(sql`select storage_key from share_links where id = ${id}`);
    expect(ctx.storage.files.get(row!.storage_key)?.ttlSeconds).toBeUndefined();
    expect(ctx.storage.files.size).toBe(1); // the older copies are gone
    ctx.advance(2 * DAY_MS);
    expect((await open(ctx, `/v1/public/share/${id}`)).status).toBe(200);
    expect(ctx.storage.files.get(row!.storage_key)?.ttlSeconds).toBeUndefined();
  });
});

describe("the viewer's PDF", () => {
  it('a Pro dentist may add it; the open answer says so (a header); the public PDF is the same bytes; removing the switch or the link removes the file', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    expect((await open(ctx, `/v1/public/share/${id}/pdf`)).status).toBe(404);
    const res = await putPdf(ctx, u, id);
    expect(res.status).toBe(200);
    expect((await json(res)).share.download).toBe(true);
    const page = await open(ctx, `/v1/public/share/${id}`, '198.51.100.3');
    expect(page.headers.get('x-share-pdf')).toBe('1');
    const pdf = await open(ctx, `/v1/public/share/${id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(new Uint8Array(await pdf.arrayBuffer())).toEqual(PDF);
    expect(pdf.headers.get('cache-control')).toBe('no-store');
    const [row] = await ctx.db.all<{ pdf_key: string; pdf_size: number }>(sql`select pdf_key, pdf_size from share_links where id = ${id}`);
    expect(row!.pdf_size).toBe(200);
    expect(ctx.storage.files.get(row!.pdf_key)?.ttlSeconds).toBeUndefined();
    // a new PDF replaces the old file
    expect((await putPdf(ctx, u, id, new Uint8Array(50).fill(1))).status).toBe(200);
    expect(ctx.storage.files.has(row!.pdf_key)).toBe(false);
    expect((await api(ctx, u.token, `/v1/share/${id}/pdf`, { method: 'DELETE' })).status).toBe(200);
    expect((await open(ctx, `/v1/public/share/${id}/pdf`)).status).toBe(404);
    expect((await list(ctx, u)).shares[0].download).toBe(false);
    await putPdf(ctx, u, id);
    const before = ctx.storage.files.size;
    expect((await api(ctx, u.token, `/v1/share/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect(ctx.storage.files.size).toBe(before - 2); // the page and the PDF are both gone
  });

  it('a Basic dentist needs the 1 credit of this link (the device charged share_download first); without it 402, once charged any number of times', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await basic(ctx);
    const id = await make(ctx, u);
    const refused = await putPdf(ctx, u, id);
    expect(refused.status).toBe(402);
    expect((await json(refused)).error.code).toBe('share_download_unpaid');
    expect((await charge(ctx, u, 'share_download', shareDownloadRef(id))).status).toBe(200);
    expect((await putPdf(ctx, u, id)).status).toBe(200);
    // the PDF made again at an update is free: the same link is charged once
    expect((await charge(ctx, u, 'share_download', shareDownloadRef(id))).status).toBe(200);
    expect((await putPdf(ctx, u, id)).status).toBe(200);
    expect(await ctx.db.all(sql`select kind, source from quota_ledger where user_id = ${u.id} and kind = 'share_download'`)).toEqual([{ kind: 'share_download', source: 'plan' }]);
    // another dentist cannot use this link's charge, and cannot touch a link that is not theirs
    const other = await basic(ctx);
    expect((await putPdf(ctx, other, id)).status).toBe(404);
  });

  it('refuses a PDF over 15 MB, an empty one, a wrong content type and a dead link', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    expect((await putPdf(ctx, u, id, new Uint8Array(0))).status).toBe(422);
    expect((await ctx.app.request(`/v1/share/${id}/pdf`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/pdf' }, body: PDF })).status).toBe(415);
    expect((await putPdf(ctx, u, 'AAAAAAAAAAAAAAAA')).status).toBe(404);
    expect((await putPdf(ctx, u, 'nope')).status).toBe(404);
  });

  it('the dentist\'s own updated copy of the page may be big: PUT /v1/share/:id accepts more than 100 KB', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await basic(ctx);
    const id = await make(ctx, u);
    const big = new Uint8Array(400 * 1024).fill(5);
    const res = await ctx.app.request(`/v1/share/${id}`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'Content-Type': 'application/octet-stream' }, body: big });
    expect(res.status).toBe(200);
  });
});

describe('link insights', () => {
  // Cloudflare's own facts about a request live on `request.cf`.
  const visit = (ctx: TestContext, id: string, visitor: string, cf?: Record<string, unknown>) => {
    const req = new Request(`http://localhost/v1/public/share/${id}/visit`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ visitor }) });
    if (cf) Object.assign(req, { cf });
    return ctx.app.request(req);
  };
  const beacon = (ctx: TestContext, id: string, body: Record<string, unknown>) =>
    ctx.app.request(`/v1/public/share/${id}/beacon`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'text/plain;charset=UTF-8', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) });
  const V = (n: number) => `visitor${String(n).padStart(10, '0')}`;

  it('counts opens, people, places, devices, read to the end, zoomed pictures and the 14 days; it is Pro only and never keeps an address', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    for (let i = 0; i < 3; i++) await open(ctx, `/v1/public/share/${id}`, `198.51.100.${i + 1}`); // three counted opens (the numbers below show the larger of the link's own counter and the people)
    // 5 visitors: 3 from Cairo, 1 from Giza, 1 without places; devices; scroll
    for (let i = 1; i <= 5; i++) {
      const cf = i <= 3 ? { country: 'EG', region: 'Cairo', city: 'Cairo' } : i === 4 ? { country: 'EG', region: 'Giza', city: '' } : undefined;
      expect((await visit(ctx, id, V(i), cf)).status).toBe(200);
      await beacon(ctx, id, { visitor: V(i), seconds: 30, scroll: i <= 2 ? 100 : 40, device: i === 5 ? 'pc' : i === 4 ? 'tablet' : 'phone', ...(i === 1 ? { zoomed: ['Frontal smile', 'Frontal smile'] } : i === 2 ? { zoomed: ['Frontal smile', 'Upper occlusal'] } : {}), ...(i === 2 ? { cta: 'ask' } : {}) });
    }
    await beacon(ctx, id, { visitor: V(3), seconds: 40, scroll: 41, cta: 'download' });
    // the 14-day line: one visit 3 days ago
    ctx.advance(3 * DAY_MS);
    await visit(ctx, id, V(6));
    const res = await api(ctx, u.token, `/v1/share/${id}/insights`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ opens: 6, people: 6, devices: { phone: 3, tablet: 1, pc: 1 }, readToEnd: 2, asked: 1, downloaded: 1 });
    expect(body.places).toEqual([{ name: 'Cairo', country: 'EG', count: 3 }, { name: 'Giza', country: 'EG', count: 1 }]);
    expect(body.zoomed).toEqual([{ label: 'Frontal smile', count: 2 }, { label: 'Upper occlusal', count: 1 }]);
    expect(body.days).toHaveLength(14);
    expect(body.days.reduce((a: number, b: number) => a + b, 0)).toBe(6);
    expect(body.days[10]).toBe(5); // the five that came 3 days ago
    expect(body.days[13]).toBe(1); // the one that came now
    // the signup tap is not replaced by "ask" / "download": a visitor who tapped sign-up and then asked stays a sign-up tap
    await beacon(ctx, id, { visitor: V(1), seconds: 31, scroll: 100, cta: 'signup' });
    await beacon(ctx, id, { visitor: V(1), seconds: 32, scroll: 100, cta: 'ask' });
    expect((await ctx.db.all<{ cta: string; asked: number }>(sql`select cta, asked from share_visits where visitor = ${V(1)}`))[0]).toEqual({ cta: 'signup', asked: 1 });

    // no IP address, no case text anywhere in what the visits store
    const dump = JSON.stringify(await ctx.db.all(sql`select * from share_visits`)) + JSON.stringify(await ctx.db.all(sql`select * from share_zooms`));
    for (const needle of ['203.0.113.9', '198.51.100', 'cf-connecting']) expect(dump).not.toContain(needle);
    expect(Object.keys((await ctx.db.all<Record<string, unknown>>(sql`select * from share_visits limit 1`))[0]!).sort()).toEqual(
      ['asked', 'city', 'country', 'cta', 'device', 'downloaded', 'id', 'last_seen_at', 'opened_at', 'owner_user_id', 'region', 'scroll_pct', 'seconds', 'share_id', 'signup_user_id', 'visitor'].sort(),
    );
  });

  it("the 14-day line counts the dentist's own calendar days: two visits an hour either side of local midnight are two different days", async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    expect((await api(ctx, u.token, '/v1/me/time-zone', { method: 'PUT', body: { timeZone: 'Pacific/Auckland' } })).status).toBe(200);
    // the next midnight in Auckland (UTC+12/13): 30 minutes before it, and 30 minutes after it
    const midnight = startOfLocalDay(ctx.now() + 20 * 3_600_000, 'Pacific/Auckland');
    ctx.setNow(midnight - 30 * 60_000);
    await visit(ctx, id, V(1));
    ctx.setNow(midnight + 30 * 60_000);
    await visit(ctx, id, V(2));
    const body = await json(await api(ctx, u.token, `/v1/share/${id}/insights`));
    expect(body.days).toHaveLength(14);
    expect(body.days[12]).toBe(1); // yesterday there
    expect(body.days[13]).toBe(1); // today there
    await ctx.close();
  });

  it('a Basic dentist gets 403, a stranger 404, a bad id 404', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const b = await basic(ctx);
    const id = await make(ctx, b);
    expect((await api(ctx, b.token, `/v1/share/${id}/insights`)).status).toBe(403);
    const p = await pro(ctx);
    expect((await api(ctx, p.token, `/v1/share/${id}/insights`)).status).toBe(404);
    expect((await api(ctx, p.token, '/v1/share/nope/insights')).status).toBe(404);
    expect((await ctx.app.request(`/v1/share/${id}/insights`)).status).toBe(401);
  });

  it('keeps at most 40 picture names per link, 3 per beacon, and ignores a visit it does not know', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    const id = await make(ctx, u);
    await visit(ctx, id, V(1));
    for (let i = 0; i < 15; i++) await beacon(ctx, id, { visitor: V(1), seconds: 1, scroll: 0, zoomed: [`Group ${i * 3}`, `Group ${i * 3 + 1}`, `Group ${i * 3 + 2}`] });
    expect((await ctx.db.all<{ n: number }>(sql`select count(*) as n from share_zooms where share_id = ${id}`))[0]!.n).toBe(40);
    expect((await beacon(ctx, id, { visitor: V(1), seconds: 1, scroll: 0, zoomed: ['a', 'b', 'c', 'd'] })).status).toBe(422);
    await beacon(ctx, id, { visitor: V(9), seconds: 1, scroll: 0, zoomed: ['Ghost'] });
    expect(await ctx.db.all(sql`select label from share_zooms where label = 'Ghost'`)).toEqual([]);
    expect((await beacon(ctx, id, { visitor: V(1), seconds: 1, scroll: 0, device: 'fridge' })).status).toBe(422);
  });
});

describe("a viewer's question (a lead)", () => {
  const LOCKED = `${BOX}.${'Zm9v'.repeat(20)}`;
  const ask = (ctx: TestContext, id: string, box = LOCKED, ip = '198.51.100.20') =>
    ctx.app.request(`/v1/public/share/${id}/ask`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ visitor: 'visitor0000000001', box }) });

  it('hands out the account public key only for a live Pro link; stores the locked text and nothing readable; tells the dentist generically; the dentist lists and removes it', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    await addAccountKey(ctx, u);
    const id = await make(ctx, u);
    const key = await json(await open(ctx, `/v1/public/share/${id}/ask-key`));
    expect(key.publicKey).toBe('K'.repeat(400));

    const sent = await ask(ctx, id);
    expect(sent.status).toBe(200);
    // the row is ciphertext only: scan it for a plaintext question, a number, a name
    const rows = await ctx.db.all<Record<string, unknown>>(sql`select * from share_asks`);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(['box', 'created_at', 'id', 'owner_user_id', 'share_id']);
    expect(rows[0]).toMatchObject({ share_id: id, owner_user_id: u.id, box: LOCKED });
    // the bell notice is generic: no text, no number, no actor
    const notes = await ctx.db.all<Record<string, unknown>>(sql`select user_id, type, data, actor_id from notifications where type = 'share_ask'`);
    expect(notes).toEqual([{ user_id: u.id, type: 'share_ask', data: '{}', actor_id: null }]);
    const bell = await json(await api(ctx, u.token, '/v1/notifications'));
    expect(JSON.stringify(bell)).not.toMatch(/question|\+20|whatsapp/i);

    const mine = await json(await api(ctx, u.token, '/v1/share/asks'));
    expect(mine.asks).toEqual([{ id: rows[0]!.id, shareId: id, box: LOCKED, createdAt: ctx.now() }]);
    const other = await pro(ctx);
    expect((await json(await api(ctx, other.token, '/v1/share/asks'))).asks).toEqual([]);
    expect((await api(ctx, other.token, `/v1/share/asks/${rows[0]!.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await json(await api(ctx, u.token, '/v1/share/asks'))).asks).toHaveLength(1); // not theirs: nothing deleted
    expect((await api(ctx, u.token, `/v1/share/asks/${rows[0]!.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await json(await api(ctx, u.token, '/v1/share/asks'))).asks).toEqual([]);
  });

  it('a link that cannot take questions says the same as a dead link: Basic, no account lock, revoked, unknown', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const b = await basic(ctx);
    await addAccountKey(ctx, b);
    const basicLink = await make(ctx, b);
    expect((await json(await open(ctx, `/v1/public/share/${basicLink}/ask-key`))).publicKey).toBeNull();
    expect((await ask(ctx, basicLink)).status).toBe(404);

    const noLock = await pro(ctx);
    const noLockLink = await make(ctx, noLock);
    expect((await json(await open(ctx, `/v1/public/share/${noLockLink}/ask-key`))).publicKey).toBeNull();
    expect((await ask(ctx, noLockLink)).status).toBe(404);

    const p = await pro(ctx);
    await addAccountKey(ctx, p);
    const id = await make(ctx, p);
    await api(ctx, p.token, `/v1/share/${id}`, { method: 'DELETE' });
    expect((await ask(ctx, id)).status).toBe(404);
    expect((await ask(ctx, 'AAAAAAAAAAAAAAAA')).status).toBe(404);
    expect((await ask(ctx, 'nope')).status).toBe(404);
    expect(await ctx.db.all(sql`select id from share_asks`)).toEqual([]);
  });

  it('refuses a question that is not a locked text, caps the inbox (50 per link) and the viewer (8 an hour), and forgets after 90 days', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    await addAccountKey(ctx, u);
    const id = await make(ctx, u);
    expect((await ask(ctx, id, 'what is the price?')).status).toBe(422);
    expect((await ask(ctx, id, `${BOX}.short`)).status).toBe(422);
    expect((await ask(ctx, id, `${BOX}.${'Zm9v'.repeat(2000)}`)).status).toBe(413); // over the body limit
    for (let i = 0; i < 50; i++) expect((await ask(ctx, id, LOCKED, `198.51.100.${i % 200}`)).status, `ask ${i}`).toBe(200);
    const full = await ask(ctx, id, LOCKED, '198.51.100.250');
    expect(full.status).toBe(429);
    expect((await json(full)).error.code).toBe('share_ask_full');
    // one address may ask 8 times an hour
    const limited = await createTestContext({ egyptCatalogue: true });
    const v = await pro(limited);
    await addAccountKey(limited, v);
    const vid = await make(limited, v);
    for (let i = 0; i < 8; i++) expect((await ask(limited, vid, LOCKED, '198.51.100.9')).status).toBe(200);
    expect((await ask(limited, vid, LOCKED, '198.51.100.9')).status).toBe(429);
    // 90 days later (the link kept alive by Pro's no-expiry) the old questions are gone
    await options(ctx, u, id, { noExpiry: true });
    ctx.advance(91 * DAY_MS);
    expect((await json(await api(ctx, u.token, '/v1/share/asks'))).asks).toEqual([]);
  });
});

describe('the answers of the dentist\'s own routes never carry a key or a patient word', () => {
  it('the list holds ids, sizes, times, counts, names of the address and flags only', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const u = await pro(ctx);
    await addHandle(ctx, u);
    const id = await make(ctx, u, { 'x-share-case': randomUUID(), 'x-share-key-box': BOX, 'x-share-scope': 'full', 'x-share-hide-patient': '1' });
    await options(ctx, u, id, { slug: 'class-ii-case', pwBox: PW_BOX, noExpiry: true });
    const body = await list(ctx, u);
    expect(Object.keys(body.shares[0]).sort()).toEqual(
      ['caseRef', 'createdAt', 'diesAt', 'download', 'extraEndsAt', 'firstOpenedAt', 'followers', 'handle', 'hasPassword', 'hidePatient', 'id', 'keyBox', 'lastOpenedAt', 'noExpiry', 'openCount', 'rev', 'scope', 'size', 'slug', 'updatedAt'].sort(),
    );
    expect(JSON.stringify(body)).not.toContain(PW_BOX); // the password lock is for the viewer, not for the list
    expect(body.shares[0]).toMatchObject({ slug: 'class-ii-case', handle: 'yousef', noExpiry: true, hasPassword: true, download: false, extraEndsAt: null });
  });
});

describe('the phone notice of a question', () => {
  it('buzzes the dentist phone with the type and the language only: no text, no number, no case', async () => {
    const service = fakePushService();
    const tasks: Promise<unknown>[] = [];
    const ctx = await createTestContext({ egyptCatalogue: true, fetch: service.fetch, defer: (t) => tasks.push(t) });
    const u = await pro(ctx);
    await addAccountKey(ctx, u);
    const phone = await makePhone('ar');
    expect((await api(ctx, u.token, '/v1/me/push', { method: 'PUT', body: phone.body })).status).toBe(200);
    ctx.advance(7);
    const id = await make(ctx, u);
    const sent = await ctx.app.request(`/v1/public/share/${id}/ask`, {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.20' },
      body: JSON.stringify({ visitor: 'visitor0000000001', box: `${BOX}.${'Zm9v'.repeat(20)}` }),
    });
    expect(sent.status).toBe(200);
    await Promise.all(tasks.splice(0));
    expect(service.sent).toHaveLength(1);
    expect(service.sent[0]!.url).toBe(phone.endpoint);
    expect(await phone.decrypt(service.sent[0]!.body)).toEqual({ type: 'share_ask', lang: 'ar' });
    await ctx.close();
  });
});
