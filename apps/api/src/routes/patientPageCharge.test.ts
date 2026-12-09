import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PATIENT_PAGE_WALLET_CYCLE, ledgerBalance } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, type TestUser } from '../test/adminHelpers.js';
import { appSettings, bonusCredits, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * A patient page costs one case, once per case; the dentist's first N pages (owner setting, default 2) are free. It is charged from the same sources, in the
 * same order, as an export: trial, plan allowance, extra pack, wallet (the test context prices a case at 500 piasters).
 */

const pageCharge = (ctx: TestContext, token: string | null, caseRef: string, extra: Record<string, unknown> = {}) =>
  api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'patient_page', ...extra } });
const exportCharge = (ctx: TestContext, token: string, caseRef: string) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

const setFree = (ctx: TestContext, value: number | null) =>
  value === null
    ? ctx.db.delete(appSettings).where(eq(appSettings.key, 'patient_page_free'))
    : ctx.db.insert(appSettings).values({ key: 'patient_page_free', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });

async function subscribe(ctx: TestContext, userId: string, casesPerMonth: number | null) {
  const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
  await ctx.db.update(plans).set({ casesPerMonth }).where(eq(plans.id, basic!.id));
  await ctx.db.insert(subscriptions).values({ userId, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(ctx.now() - DAY_MS), endsAt: new Date(ctx.now() + 29 * DAY_MS), pricePaid: 30_000 });
}

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

const rowsOf = (ctx: TestContext, userId: string) => ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId)).orderBy(sql`rowid`);
const pagesOf = async (ctx: TestContext, userId: string) => (await rowsOf(ctx, userId)).filter((r) => r.kind === 'patient_page');
const balanceOf = async (ctx: TestContext, userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;

/** A dentist whose one free-trial case is already used (so only the wallet, a plan or a pack can pay). */
async function walletDentist(ctx: TestContext) {
  const d = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
  await ctx.db.insert(quotaLedger).values({ userId: d.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now() - 5000), cycle: 1, reason: 'first' });
  return d;
}

/** A dentist with `trial` free-trial cases and nothing else. */
const trialDentist = (ctx: TestContext, trial: number) => makeUser(ctx, 'user', { trialLimitOverride: trial });

const bytes = new Uint8Array(64).fill(5);
const createPage = (ctx: TestContext, u: TestUser, chargeFor?: string) =>
  ctx.app.request('/v1/patient-pages', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream', ...(chargeFor ? { 'X-Charge-For': chargeFor } : {}) },
    body: bytes,
  });

describe('POST /v1/charges with kind "patient_page": the request', () => {
  it('refuses an unknown kind, a page that is not cycle 1, legacy on an export, and extra keys; an old app (no kind) still charges an export', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 1, reason: 'first', kind: 'photos' } })).status).toBe(422);
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 2, reason: 'window_expired', kind: 'patient_page' } })).status).toBe(422);
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 1, reason: 'first', legacy: true } })).status).toBe(422);
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 1, reason: 'first', kind: 'patient_page', legacy: false } })).status).toBe(422);
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 1, reason: 'first', kind: 'patient_page', price: 0 } })).status).toBe(422);
    expect((await pageCharge(ctx, null, c)).status).toBe(401);
    expect(await rowsOf(ctx, d.id)).toHaveLength(0);

    const old = await exportCharge(ctx, d.token, c);
    expect(old.status).toBe(200);
    expect((await rowsOf(ctx, d.id)).map((r) => [r.kind, r.source])).toEqual([['export', 'trial']]);
    await ctx.close();
  });
});

describe('the free first patient pages', () => {
  it('the first 2 pages of a dentist are free (counted, in the ledger), and the answer says how many are left; then the normal sources pay', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 2);
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await pageCharge(ctx, d.token, randomUUID()));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 402]);
    const bodies = await Promise.all(answers.slice(0, 4).map((r) => json(r)));
    expect(bodies.map((b) => [b.source, b.freePagesLeft, b.alreadyCharged, b.cycle, b.charged])).toEqual([
      ['free_page', 1, false, 1, 0],
      ['free_page', 0, false, 1, 0],
      ['trial', 0, false, 1, 0],
      ['trial', 0, false, 1, 0],
    ]);
    expect((await pagesOf(ctx, d.id)).map((r) => [r.source, r.kind, r.cycle, r.charged, r.overage])).toEqual([
      ['free_page', 'patient_page', 1, 0, false],
      ['free_page', 'patient_page', 1, 0, false],
      ['trial', 'patient_page', 1, 0, false],
      ['trial', 'patient_page', 1, 0, false],
    ]);
    // The free ones used no trial case; the others did.
    expect((await licenceOf(ctx, d.token)).quota.trialUsed).toBe(2);
    await ctx.close();
  });

  it('the free pages come before the plan, the packs and the wallet, and a free page touches none of them', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 3);
    await ctx.db.insert(bonusCredits).values({ userId: d.id, cases: 2, source: 'test' });
    await credit(ctx, d.id, 1000);
    const a = await json(await pageCharge(ctx, d.token, randomUUID()));
    const b = await json(await pageCharge(ctx, d.token, randomUUID()));
    expect([a.source, b.source]).toEqual(['free_page', 'free_page']);
    const licence = await licenceOf(ctx, d.token);
    expect(licence.quota.usedThisPeriod).toBe(0);
    expect(licence.quota.bonusRemaining).toBe(2);
    expect(licence.wallet?.balance).toBe(1000);
    expect(licence.patientPages).toEqual({ free: 2, freeLeft: 0 });
    await ctx.close();
  });

  it('is the owner setting: 0 = no free pages, 5 = five; lowering it below what was used leaves none (never negative); a bad stored value means 2', async () => {
    const ctx = await createTestContext();
    const none = await trialDentist(ctx, 3);
    await setFree(ctx, 0);
    const first = await json(await pageCharge(ctx, none.token, randomUUID()));
    expect(first).toMatchObject({ source: 'trial', freePagesLeft: 0 });
    expect((await licenceOf(ctx, none.token)).patientPages).toEqual({ free: 0, freeLeft: 0 });

    await setFree(ctx, 5);
    const five = await trialDentist(ctx, 1);
    const sources: string[] = [];
    for (let i = 0; i < 6; i++) sources.push((await json(await pageCharge(ctx, five.token, randomUUID()))).source);
    expect(sources).toEqual(['free_page', 'free_page', 'free_page', 'free_page', 'free_page', 'trial']);
    expect((await licenceOf(ctx, five.token)).patientPages).toEqual({ free: 5, freeLeft: 0 });

    await setFree(ctx, 1);
    expect((await licenceOf(ctx, five.token)).patientPages).toEqual({ free: 1, freeLeft: 0 });
    const fresh = await trialDentist(ctx, 1);
    expect((await licenceOf(ctx, fresh.token)).patientPages).toEqual({ free: 1, freeLeft: 1 });

    await ctx.db.insert(appSettings).values({ key: 'patient_page_free', value: 99 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 99 } });
    expect((await licenceOf(ctx, fresh.token)).patientPages).toEqual({ free: 2, freeLeft: 2 });
    await setFree(ctx, null);
    expect((await licenceOf(ctx, fresh.token)).patientPages).toEqual({ free: 2, freeLeft: 2 });
    await ctx.close();
  });
});

describe('a patient page costs one case, once per case', () => {
  async function paying() {
    const ctx = await createTestContext();
    await setFree(ctx, 0);
    return ctx;
  }

  it('is charged from the trial, then the plan allowance, then an extra pack, then the wallet, then refused with the export answer (402 no_allowance)', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 1);
    await ctx.db.insert(bonusCredits).values({ userId: d.id, cases: 1, source: 'test' });
    await credit(ctx, d.id, 500);
    const cases = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const answers = [];
    for (const c of cases) answers.push(await pageCharge(ctx, d.token, c));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 402]);
    expect((await pagesOf(ctx, d.id)).map((r) => [r.source, r.charged])).toEqual([
      ['plan', 0],
      ['bonus', 0],
      ['wallet', 500],
    ]);
    expect(await json(answers[2]!)).toMatchObject({ source: 'wallet', charged: 500, alreadyCharged: false });
    expect(await balanceOf(ctx, d.id)).toBe(0);
    const refused = await json(answers[3]!);
    expect(refused.error.code).toBe('no_allowance');
    expect(refused.error.fields).toEqual([
      { path: 'reason', code: 'limit_reached' },
      { path: 'canTopUp', code: 'true' },
    ]);
    // Nothing was written for the refused one.
    expect(await pagesOf(ctx, d.id)).toHaveLength(3);
    await ctx.close();
  });

  it('a trial dentist with no trial case left is refused with trial_exhausted; a page uses one of the trial cases when it has one', async () => {
    const ctx = await paying();
    const d = await trialDentist(ctx, 1);
    expect((await pageCharge(ctx, d.token, randomUUID())).status).toBe(200);
    const refused = await pageCharge(ctx, d.token, randomUUID());
    expect(refused.status).toBe(402);
    expect((await json(refused)).error.fields).toContainEqual({ path: 'reason', code: 'trial_exhausted' });
    await ctx.close();
  });

  it('on a plan the page uses one case of the allowance, shown in the licence', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 5);
    await pageCharge(ctx, d.token, randomUUID());
    await exportCharge(ctx, d.token, randomUUID());
    const q = (await licenceOf(ctx, d.token)).quota;
    expect([q.usedThisPeriod, q.monthlyLimit]).toEqual([2, 5]);
    await ctx.close();
  });

  it('a second charge for the same case (a retry, another device, the page made again after a stop, months later) takes nothing', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 3);
    await credit(ctx, d.id, 1000);
    const c = randomUUID();
    const first = await json(await pageCharge(ctx, d.token, c));
    expect(first).toMatchObject({ source: 'plan', alreadyCharged: false });
    ctx.advance(200 * DAY_MS); // no free window for pages
    const again = await json(await pageCharge(ctx, d.token, c));
    expect(again).toMatchObject({ source: 'plan', alreadyCharged: true, cycle: 1, charged: 0, chargedAt: first.chargedAt });
    expect(await pagesOf(ctx, d.id)).toHaveLength(1);
    expect(await balanceOf(ctx, d.id)).toBe(1000);
    await ctx.close();
  });

  it('the export and the page of one case are two charges that never meet: the export keeps its cycles, the page stays at cycle 1', async () => {
    const ctx = await paying();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 5000);
    const c = randomUUID();
    expect((await json(await exportCharge(ctx, d.token, c))).source).toBe('wallet');
    expect((await json(await pageCharge(ctx, d.token, c))).source).toBe('wallet');
    // A repeat of the export is still "already charged"; the export's next cycle (photos replaced) is a new export charge, the page is untouched.
    expect(await json(await exportCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    const next = await json(await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 2, reason: 'photos_replaced' } }));
    expect(next).toMatchObject({ alreadyCharged: false, cycle: 2 });
    expect(await json(await pageCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    expect((await rowsOf(ctx, d.id)).filter((r) => r.source !== 'trial').map((r) => [r.kind, r.cycle])).toEqual([
      ['export', 1],
      ['patient_page', 1],
      ['export', 2],
    ]);
    // Wallet: the page's own row (cycle 0) next to the export's (cycles 1 and 2); the balance is exactly the ledger.
    const wallet = await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge')));
    expect(wallet.map((w) => [w.caseRef === c, w.cycle, w.amount]).sort()).toEqual([
      [true, 0, -500],
      [true, 1, -500],
      [true, 2, -500],
    ]);
    expect(wallet.find((w) => w.cycle === PATIENT_PAGE_WALLET_CYCLE)).toBeTruthy();
    expect(await balanceOf(ctx, d.id)).toBe(3500);
    expect(ledgerBalance(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, d.id)))).toBe(3500);
    await ctx.close();
  });

  it('a double tap (two requests at the same moment for the same case) charges once; both get a 200, exactly one says it charged', async () => {
    const ctx = await paying();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const c = randomUUID();
    const [a, b] = await Promise.all([pageCharge(ctx, d.token, c), pageCharge(ctx, d.token, c)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const bodies = [await json(a), await json(b)];
    expect(bodies.filter((x) => x.alreadyCharged === false)).toHaveLength(1);
    expect(await pagesOf(ctx, d.id)).toHaveLength(1);
    expect(await balanceOf(ctx, d.id)).toBe(0);
    expect(await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge')))).toHaveLength(1);
    await ctx.close();
  });

  it('two requests for two cases with ONE wallet credit left: exactly one pays, the balance never goes below zero', async () => {
    const ctx = await paying();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const results = await Promise.all([pageCharge(ctx, d.token, randomUUID()), pageCharge(ctx, d.token, randomUUID())]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(await balanceOf(ctx, d.id)).toBe(0);
    await ctx.close();
  });

  it('two requests for two cases at the very last free page: exactly one is free, the other goes to the next source', async () => {
    const ctx = await createTestContext();
    await setFree(ctx, 1);
    const d = await trialDentist(ctx, 5);
    const results = await Promise.all([pageCharge(ctx, d.token, randomUUID()), pageCharge(ctx, d.token, randomUUID())]);
    const sources = (await Promise.all(results.map((r) => json(r)))).map((b) => b.source).sort();
    expect(sources).toEqual(['free_page', 'trial']);
    await ctx.close();
  });

  it('one dentist cannot use another dentist\'s page charge (the proof is per account)', async () => {
    const ctx = await paying();
    const a = await trialDentist(ctx, 3);
    const b = await trialDentist(ctx, 3);
    const c = randomUUID();
    await pageCharge(ctx, a.token, c);
    expect(await json(await pageCharge(ctx, b.token, c))).toMatchObject({ alreadyCharged: false });
    expect(await pagesOf(ctx, b.id)).toHaveLength(1);
    await ctx.close();
  });

  it('a page charge earns no weekly-goal progress, level case or invite reward (only exports do)', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 10);
    await pageCharge(ctx, d.token, randomUUID());
    await pageCharge(ctx, d.token, randomUUID());
    const before = await licenceOf(ctx, d.token);
    expect(before.rewards?.weekly.cases).toBe(0);
    expect(await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'bonus')))).toHaveLength(0);
    await exportCharge(ctx, d.token, randomUUID());
    expect((await licenceOf(ctx, d.token)).rewards?.weekly.cases).toBe(1);
    await ctx.close();
  });

  it('a suspended account is refused, like for an export', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user', { status: 'suspended' });
    expect((await pageCharge(ctx, d.token, randomUUID())).status).toBe(403);
    await ctx.close();
  });
});

describe('pages made before pages cost a case (legacy tokens)', () => {
  const token = (ctx: TestContext, userId: string, n: number) =>
    ctx.db.insert(quotaLedger).values({ userId, caseUuid: `legacy:pg${n}`, eventId: randomUUID(), source: 'grandfathered', countedAt: new Date(ctx.now()), cycle: 1, reason: 'first', kind: 'patient_page' });

  it('a legacy claim turns ONE token into the case\'s charge at no cost; a repeat is already charged; with no token left the page is charged like any other', async () => {
    const ctx = await createTestContext();
    await setFree(ctx, 0);
    const d = await trialDentist(ctx, 1);
    await token(ctx, d.id, 1);
    const c1 = randomUUID();
    const c2 = randomUUID();
    const first = await json(await pageCharge(ctx, d.token, c1, { legacy: true }));
    expect(first).toMatchObject({ source: 'grandfathered', charged: 0, alreadyCharged: false });
    expect(await json(await pageCharge(ctx, d.token, c1, { legacy: true }))).toMatchObject({ source: 'grandfathered', alreadyCharged: true });
    // The token is used: another case claiming "legacy" is charged normally (here the one trial case), the next is refused.
    expect(await json(await pageCharge(ctx, d.token, c2, { legacy: true }))).toMatchObject({ source: 'trial' });
    expect((await pageCharge(ctx, d.token, randomUUID(), { legacy: true })).status).toBe(402);
    expect((await pagesOf(ctx, d.id)).map((r) => [r.source, r.caseUuid.startsWith('legacy:')])).toEqual([
      ['grandfathered', false],
      ['trial', false],
    ]);
    // The token cost nothing: no trial case, no wallet, no free page.
    const licence = await licenceOf(ctx, d.token);
    expect(licence.quota.trialUsed).toBe(1);
    await ctx.close();
  });

  it('a claim for a case that is already charged keeps the token; tokens belong to one dentist', async () => {
    const ctx = await createTestContext();
    await setFree(ctx, 2);
    const a = await trialDentist(ctx, 3);
    const b = await trialDentist(ctx, 3);
    await token(ctx, a.id, 1);
    const c = randomUUID();
    await pageCharge(ctx, a.token, c); // a free page
    expect(await json(await pageCharge(ctx, a.token, c, { legacy: true }))).toMatchObject({ source: 'free_page', alreadyCharged: true });
    expect((await pagesOf(ctx, a.id)).filter((r) => r.source === 'grandfathered').map((r) => r.caseUuid)).toEqual(['legacy:pg1']);
    // b has no token: its claim is an ordinary (free) page.
    expect(await json(await pageCharge(ctx, b.token, randomUUID(), { legacy: true }))).toMatchObject({ source: 'free_page' });
    await ctx.close();
  });

  it('a token is not a free page: it does not count towards the dentist\'s free pages', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    await token(ctx, d.id, 1);
    expect((await licenceOf(ctx, d.token)).patientPages).toEqual({ free: 2, freeLeft: 2 });
    await ctx.close();
  });
});

describe('POST /v1/patient-pages is tied to the charge', () => {
  it('is refused (402 patient_page_unpaid) without the proof header, with a malformed or unknown case, and with another dentist\'s case; nothing is stored', async () => {
    const ctx = await createTestContext();
    const a = await trialDentist(ctx, 3);
    const b = await trialDentist(ctx, 3);
    const c = randomUUID();
    await pageCharge(ctx, a.token, c);
    for (const proof of [undefined, 'nope', randomUUID(), c]) {
      const res = await createPage(ctx, b, proof);
      expect([proof === c ? 'other' : proof ?? 'none', res.status, (await json(res)).error.code]).toEqual([proof === c ? 'other' : proof ?? 'none', 402, 'patient_page_unpaid']);
    }
    expect(await ctx.db.all(sql`select id from patient_pages`)).toEqual([]);
    expect(ctx.storage.files.size).toBe(0);
    await ctx.close();
  });

  it('is allowed once the case is charged; making it again for the same case (after a stop) answers 409 with the SAME page, which an update brings back; the row holds the case reference and nothing else about the case', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    expect((await createPage(ctx, d, c)).status).toBe(402);
    await pageCharge(ctx, d.token, c);
    const one = await createPage(ctx, d, c);
    expect(one.status).toBe(201);
    const { page } = await json(one);
    expect((await ctx.app.request(`/v1/patient-pages/${page.id}`, { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${d.token}` } })).status).toBe(200);
    const again = await createPage(ctx, d, c);
    expect(again.status).toBe(409);
    expect(await json(again)).toMatchObject({ error: { code: 'page_exists' }, id: page.id, keyBox: null });
    const back = await ctx.app.request(`/v1/patient-pages/${page.id}`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${d.token}`, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(32).fill(2) });
    expect(back.status).toBe(200);
    expect((await json(back)).page).toMatchObject({ id: page.id, alive: true });
    expect(await pagesOf(ctx, d.id)).toHaveLength(1);
    const stored = await ctx.db.all<Record<string, unknown>>(sql`select * from patient_pages`);
    expect(stored).toHaveLength(1);
    // The case reference is the case's anonymous sync id and is the only place it appears.
    expect(Object.entries(stored[0]!).filter(([, v]) => typeof v === 'string' && v.includes(c)).map(([k]) => k)).toEqual(['case_ref']);
    const columns = (await ctx.db.all<{ name: string }>(sql`select name from pragma_table_info('patient_pages')`)).map((x) => x.name);
    expect(columns).toEqual(['id', 'user_id', 'storage_key', 'size', 'created_at', 'updated_at', 'revoked_at', 'open_count', 'last_opened_at', 'case_ref', 'key_box', 'notified_at', 'aftercare_from', 'aftercare_n', 'engine_at', 'preview_title', 'preview_desc', 'preview_ribbon', 'preview_by', 'preview_lang', 'preview_card', 'preview_image_key', 'preview_at']);
    await ctx.close();
  });

  it('an update and a stop need no proof and no charge', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    await pageCharge(ctx, d.token, c);
    const { page } = await json(await createPage(ctx, d, c));
    const before = (await rowsOf(ctx, d.id)).length;
    const put = await ctx.app.request(`/v1/patient-pages/${page.id}`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${d.token}`, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(32).fill(2) });
    expect(put.status).toBe(200);
    expect((await ctx.app.request(`/v1/patient-pages/${page.id}`, { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${d.token}` } })).status).toBe(200);
    expect((await rowsOf(ctx, d.id)).length).toBe(before);
    await ctx.close();
  });

  it('a grandfathered case can make its page again with the converted token as proof', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    await ctx.db.insert(quotaLedger).values({ userId: d.id, caseUuid: 'legacy:pgx', eventId: randomUUID(), source: 'grandfathered', countedAt: new Date(ctx.now()), cycle: 1, reason: 'first', kind: 'patient_page' });
    const c = randomUUID();
    expect((await createPage(ctx, d, c)).status).toBe(402);
    expect((await pageCharge(ctx, d.token, c, { legacy: true })).status).toBe(200);
    expect((await createPage(ctx, d, c)).status).toBe(201);
    expect((await licenceOf(ctx, d.token)).quota.trialUsed).toBe(0);
    await ctx.close();
  });

  it('the owner\'s cap on live pages is still enforced (429) and costs the dentist nothing more', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    await ctx.db.insert(appSettings).values({ key: 'patient_pages_max', value: 1 });
    const c = randomUUID();
    await pageCharge(ctx, d.token, c);
    expect((await createPage(ctx, d, c)).status).toBe(201);
    const second = randomUUID();
    await pageCharge(ctx, d.token, second);
    const refused = await createPage(ctx, d, second);
    expect([refused.status, (await json(refused)).error.code]).toEqual([429, 'patient_page_limit']);
    // Once they stop the first page the second case can have its (already paid) page.
    const { id } = (await ctx.db.all<{ id: string }>(sql`select id from patient_pages`))[0]!;
    await ctx.app.request(`/v1/patient-pages/${id}`, { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${d.token}` } });
    expect((await createPage(ctx, d, second)).status).toBe(201);
    expect(await pagesOf(ctx, d.id)).toHaveLength(2);
    await ctx.close();
  });
});

describe('what the rest of the app sees of a page charge', () => {
  it('the pulse licence fingerprint moves with a page charge, free or paid, and not otherwise', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const pulse = async () => {
      ctx.advance(61_000);
      return (await json(await api(ctx, d.token, '/v1/me/pulse'))).licence as string;
    };
    const start = await pulse();
    expect(await pulse()).toBe(start);
    await pageCharge(ctx, d.token, randomUUID());
    const afterFree = await pulse();
    expect(afterFree).not.toBe(start);
    await pageCharge(ctx, d.token, randomUUID());
    const afterSecond = await pulse();
    expect(afterSecond).not.toBe(afterFree);
    expect(await pulse()).toBe(afterSecond);
    await ctx.close();
  });

  it('GET /v1/wallet lists the pages that cost no credits (free, trial, plan, pack) and the wallet-paid ones as a charge with cycle 0; tokens are not listed', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    await setFree(ctx, 1);
    await credit(ctx, d.id, 500);
    await ctx.db.insert(quotaLedger).values({ userId: d.id, caseUuid: 'legacy:pg1', eventId: randomUUID(), source: 'grandfathered', countedAt: new Date(ctx.now()), cycle: 1, reason: 'first', kind: 'patient_page' });
    await pageCharge(ctx, d.token, randomUUID()); // free
    ctx.advance(1000);
    await pageCharge(ctx, d.token, randomUUID()); // trial
    const wallet = await json(await api(ctx, d.token, '/v1/wallet'));
    expect(wallet.pages.map((p: { source: string }) => p.source)).toEqual(['trial', 'free_page']);
    expect(Object.keys(wallet.pages[0]).sort()).toEqual(['at', 'id', 'kind', 'source']);
    expect(wallet.ledger.filter((e: { kind: string }) => e.kind === 'charge')).toEqual([]);
    await ctx.close();
  });

  it('a wallet-paid page shows in the wallet ledger as a charge with the page cycle', async () => {
    const ctx = await createTestContext();
    await setFree(ctx, 0);
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const c = randomUUID();
    await pageCharge(ctx, d.token, c);
    const wallet = await json(await api(ctx, d.token, '/v1/wallet'));
    expect(wallet.ledger.filter((e: { kind: string }) => e.kind === 'charge')).toMatchObject([{ kind: 'charge', amount: -500, caseRef: c, cycle: PATIENT_PAGE_WALLET_CYCLE }]);
    expect(wallet.pages).toEqual([]);
    await ctx.close();
  });
});
