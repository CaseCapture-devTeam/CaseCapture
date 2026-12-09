import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { FEATURES, STAFF_ROLES, adminInsightsResponseSchema, type AdminInsightsResponse, type AdminUserFeaturesResponse, type ShareCta, type StaffRole } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { addApprovedPayment, addCaseCreated, addFeature, insertVisit, makeShare, newVisitor, postBeacon, postVisit, visitRows } from '../test/shareVisitHelpers.js';

const DAY = 86_400_000;
const EMPTY_FUNNEL = {
  linksCreated: 0,
  linksOpened: 0,
  visits: 0,
  uniqueVisitors: 0,
  medianSeconds: 0,
  scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 },
  ctaSignup: 0,
  ctaSignupEnd: 0,
  ctaSignupNudge: 0,
  ctaLogin: 0,
  ctaForward: 0,
  signedUp: 0,
  firstCase: 0,
  paid: 0,
};

async function world() {
  const ctx = await createTestContext({ simpleCatalogue: true });
  const staff = {} as Record<StaffRole, string>;
  for (const role of STAFF_ROLES) staff[role] = (await makeUser(ctx, role)).token;
  const insights = async (range = 30): Promise<AdminInsightsResponse> => {
    const res = await api(ctx, staff.owner, `/v1/admin/insights?range=${range}&refresh=1`);
    expect(res.status).toBe(200);
    return json<AdminInsightsResponse>(res);
  };
  return { ctx, staff, insights };
}

/** A real visit through the public endpoints, with the beacon the page would send. */
async function visit(ctx: TestContext, shareId: string, visitor: string, beacon?: { seconds: number; scroll: number; cta?: ShareCta }) {
  expect((await postVisit(ctx, shareId, { visitor })).status).toBe(200);
  if (beacon) expect((await postBeacon(ctx, shareId, { visitor, ...beacon })).status).toBe(204);
}

describe('Insights: the share-link funnel of outsiders', () => {
  it('counts a seeded scenario: two links, three visitors, one signs up, makes a case and pays; the previous range is empty', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    const l1 = await makeShare(ctx, dentist);
    const l2 = await makeShare(ctx, dentist);
    const [v1, v2, v3] = [newVisitor(), newVisitor(), newVisitor()];
    await visit(ctx, l1, v1, { seconds: 120, scroll: 90, cta: 'signup' });
    await visit(ctx, l1, v2, { seconds: 10, scroll: 20 });
    await visit(ctx, l2, v3, { seconds: 40, scroll: 60, cta: 'login' });

    // v1 signs up from that browser, creates a case, pays
    const reg = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify({ name: 'Dr New', phone: '01012345001', email: 'new@example.com', password: 'goodpass1', src: 'share', visitor: v1 }),
    });
    expect(reg.status).toBe(201);
    const newId = (await json(reg)).user.id as string;
    await addCaseCreated(ctx, newId, ctx.now() + 1000);
    await addApprovedPayment(ctx, newId);

    const body = await insights(30);
    expect(adminInsightsResponseSchema.safeParse({ ...body, fromCache: false }).success).toBe(true);
    expect(body.shareFunnel).toEqual({
      linksCreated: 2,
      linksOpened: 2,
      visits: 3,
      uniqueVisitors: 3,
      medianSeconds: 40,
      scrollBuckets: { under25: 1, under50: 0, under75: 1, over75: 1 },
      ctaSignup: 1,
      ctaSignupEnd: 0,
      ctaSignupNudge: 0,
      ctaLogin: 1,
      ctaForward: 0,
      signedUp: 1,
      firstCase: 1,
      paid: 1,
      prev: EMPTY_FUNNEL,
    });
    // every longer range sees the same visits; the previous range of the 90-day view is still empty
    expect((await insights(90)).shareFunnel).toMatchObject({ visits: 3, signedUp: 1, prev: EMPTY_FUNNEL });
    ctx.close();
  });

  it('the sign-up tile counts all three places: the top bar, the card at the end of the case and the slide-up bar and says how many came from the last two', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    const l1 = await makeShare(ctx, dentist);
    await visit(ctx, l1, newVisitor(), { seconds: 30, scroll: 80, cta: 'signup' });
    await visit(ctx, l1, newVisitor(), { seconds: 50, scroll: 100, cta: 'signup_end' });
    await visit(ctx, l1, newVisitor(), { seconds: 40, scroll: 60, cta: 'signup_nudge' });
    await visit(ctx, l1, newVisitor(), { seconds: 20, scroll: 10, cta: 'login' });
    await visit(ctx, l1, newVisitor(), { seconds: 5, scroll: 5 });
    const { shareFunnel } = await insights(30);
    expect(shareFunnel).toMatchObject({ visits: 5, ctaSignup: 3, ctaSignupEnd: 1, ctaSignupNudge: 1, ctaLogin: 1 });
    expect(adminInsightsResponseSchema.safeParse({ ...(await insights(30)), fromCache: false }).success).toBe(true);
    ctx.close();
  });

  it('counts "Forward" on its own: never as a sign-up tap, and the last button a visitor tapped decides', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    const l1 = await makeShare(ctx, dentist);
    await visit(ctx, l1, newVisitor(), { seconds: 30, scroll: 80, cta: 'forward' });
    await visit(ctx, l1, newVisitor(), { seconds: 31, scroll: 80, cta: 'forward' });
    await visit(ctx, l1, newVisitor(), { seconds: 32, scroll: 80, cta: 'signup' });
    await visit(ctx, l1, newVisitor(), { seconds: 33, scroll: 80 });
    const both = newVisitor(); // passed it on, then went on to sign up: counted at the sign-up button (the last button wins, as for every button)
    await visit(ctx, l1, both, { seconds: 10, scroll: 10, cta: 'forward' });
    expect((await postBeacon(ctx, l1, { visitor: both, seconds: 12, scroll: 12, cta: 'signup' })).status).toBe(204);
    const { shareFunnel } = await insights(30);
    expect(shareFunnel).toMatchObject({ visits: 5, ctaForward: 2, ctaSignup: 2, ctaSignupEnd: 0, ctaSignupNudge: 0, ctaLogin: 0 });
    expect(shareFunnel.prev).toMatchObject({ visits: 0, ctaForward: 0 });
    expect(adminInsightsResponseSchema.safeParse({ ...(await insights(30)), fromCache: false }).success).toBe(true);
    ctx.close();
  });

  it('splits the sign-up taps by place in each period on its own: rows from before the migration (plain signup) stay in the total and in the top-button share', async () => {
    const { ctx, insights } = await world();
    const now = ctx.now();
    // current 30 days: 2 plain signup (the top bar, or old rows), 3 end card, 1 slide-up bar, 1 login
    for (const cta of ['signup', 'signup', 'signup_end', 'signup_end', 'signup_end', 'signup_nudge', 'login'] as const) await insertVisit(ctx, { openedAt: now - 2 * DAY, cta });
    // previous 30 days: 1 slide-up bar only
    await insertVisit(ctx, { openedAt: now - 40 * DAY, cta: 'signup_nudge' });
    const thirty = (await insights(30)).shareFunnel;
    expect(thirty).toMatchObject({ visits: 7, ctaSignup: 6, ctaSignupEnd: 3, ctaSignupNudge: 1, ctaLogin: 1 });
    expect(thirty.prev).toMatchObject({ visits: 1, ctaSignup: 1, ctaSignupEnd: 0, ctaSignupNudge: 1, ctaLogin: 0 });
    ctx.close();
  });

  it('counts "first case" and "paid" only for the account that came from the browser, not just for any account', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    const l1 = await makeShare(ctx, dentist);
    const stranger = await makeUser(ctx); // has a case and a payment, never visited
    await addCaseCreated(ctx, stranger.id);
    await addApprovedPayment(ctx, stranger.id);
    const v = newVisitor();
    await visit(ctx, l1, v, { seconds: 5, scroll: 5 });
    const joiner = await makeUser(ctx);
    await ctx.db.run(sql`update share_visits set signup_user_id = ${joiner.id} where visitor = ${v}`);

    const { shareFunnel } = await insights(30);
    expect(shareFunnel).toMatchObject({ visits: 1, signedUp: 1, firstCase: 0, paid: 0 });
    await addCaseCreated(ctx, joiner.id);
    expect((await insights(30)).shareFunnel).toMatchObject({ signedUp: 1, firstCase: 1, paid: 0 });
    // a pending or rejected payment is not "paid"
    await ctx.db.run(sql`update payment_requests set status = 'pending' where user_id = ${stranger.id}`);
    await addApprovedPayment(ctx, joiner.id);
    await ctx.db.run(sql`update payment_requests set status = 'rejected' where user_id = ${joiner.id}`);
    expect((await insights(30)).shareFunnel.paid).toBe(0);
    await ctx.db.run(sql`update payment_requests set status = 'approved' where user_id = ${joiner.id}`);
    expect((await insights(30)).shareFunnel.paid).toBe(1);
    ctx.close();
  });

  it('puts every visit in exactly one scroll bucket (under 25, 25-49, 50-74, 75 or more), edges included', async () => {
    const { ctx, insights } = await world();
    const now = ctx.now();
    for (const scroll of [0, 24, 25, 49, 50, 74, 75, 100, 100]) await insertVisit(ctx, { openedAt: now - DAY, scroll });
    const { shareFunnel } = await insights(30);
    expect(shareFunnel.scrollBuckets).toEqual({ under25: 2, under50: 2, under75: 2, over75: 3 });
    expect(Object.values(shareFunnel.scrollBuckets).reduce((a, b) => a + b, 0)).toBe(shareFunnel.visits);
    ctx.close();
  });

  it('takes the median seconds on the page (the middle one; the mean of the middle two when the count is even; 0 when nobody visited)', async () => {
    const { ctx, insights } = await world();
    expect((await insights(30)).shareFunnel.medianSeconds).toBe(0);
    const now = ctx.now();
    for (const seconds of [300, 0, 20]) await insertVisit(ctx, { openedAt: now - DAY, seconds });
    expect((await insights(30)).shareFunnel.medianSeconds).toBe(20);
    await insertVisit(ctx, { openedAt: now - DAY, seconds: 30 });
    expect((await insights(30)).shareFunnel.medianSeconds).toBe(25); // 0 20 30 300 -> (20 + 30) / 2
    await insertVisit(ctx, { openedAt: now - DAY, seconds: 31 });
    expect((await insights(30)).shareFunnel.medianSeconds).toBe(30);
    // visits of another period never move it
    await insertVisit(ctx, { openedAt: now - 45 * DAY, seconds: 9000 });
    expect((await insights(30)).shareFunnel.medianSeconds).toBe(30);
    ctx.close();
  });

  it('rounds a half-second median to the nearest whole second', async () => {
    const { ctx, insights } = await world();
    for (const seconds of [10, 11]) await insertVisit(ctx, { openedAt: ctx.now() - DAY, seconds });
    expect((await insights(30)).shareFunnel.medianSeconds).toBe(11); // 10.5 rounds up
    ctx.close();
  });

  it('counts a browser that opened two links as 2 visits but 1 unique visitor, and 2 links opened', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    const l1 = await makeShare(ctx, dentist);
    const l2 = await makeShare(ctx, dentist);
    const v = newVisitor();
    await visit(ctx, l1, v);
    await visit(ctx, l2, v);
    expect((await insights(30)).shareFunnel).toMatchObject({ visits: 2, uniqueVisitors: 1, linksOpened: 2, linksCreated: 2 });
    ctx.close();
  });

  it('puts a visit in the period it was OPENED in, and compares with the previous period of the same length', async () => {
    const { ctx, insights } = await world();
    const now = ctx.now();
    const dentist = await makeUser(ctx);
    // current 30 days: 1 visit; previous 30 days (31..60 days ago): 2 visits, one signed up; older than 60 days: only the 90-day range sees it
    await insertVisit(ctx, { openedAt: now - 3 * DAY, seconds: 8 });
    const early = await insertVisit(ctx, { openedAt: now - 31 * DAY, seconds: 60, scroll: 80, cta: 'signup', signupUserId: dentist.id });
    await insertVisit(ctx, { openedAt: now - 60 * DAY, seconds: 20 });
    await insertVisit(ctx, { openedAt: now - 61 * DAY, seconds: 99 });
    expect(early).toBeTruthy();

    const thirty = (await insights(30)).shareFunnel;
    expect(thirty).toMatchObject({ visits: 1, medianSeconds: 8, signedUp: 0 });
    expect(thirty.prev).toMatchObject({ visits: 2, medianSeconds: 40, signedUp: 1, ctaSignup: 1, uniqueVisitors: 2 });
    expect(thirty.prev.scrollBuckets).toEqual({ under25: 1, under50: 0, under75: 0, over75: 1 });

    const ninety = (await insights(90)).shareFunnel;
    expect(ninety.visits).toBe(4);
    expect(ninety.prev).toEqual(EMPTY_FUNNEL);
    ctx.close();
  });

  it('takes the boundary exactly: a visit at "now minus the range" is in the range, one millisecond earlier is in the previous one', async () => {
    const { ctx, insights } = await world();
    const now = ctx.now();
    await insertVisit(ctx, { openedAt: now - 30 * DAY });
    await insertVisit(ctx, { openedAt: now - 30 * DAY - 1 });
    const { shareFunnel } = await insights(30);
    expect(shareFunnel.visits).toBe(1);
    expect(shareFunnel.prev.visits).toBe(1);
    ctx.close();
  });

  it('counts links created from the larger of the devices\' "share link made" events and the links still on the server, per period', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    await makeShare(ctx, dentist);
    await makeShare(ctx, dentist);
    expect((await insights(30)).shareFunnel.linksCreated).toBe(2);
    // three events synced (one link already purged): the durable count wins
    for (let i = 0; i < 3; i++) await addFeature(ctx, dentist.id, 'share_link');
    await addFeature(ctx, dentist.id, 'share_link', ctx.now() - 45 * DAY);
    const { shareFunnel } = await insights(30);
    expect(shareFunnel.linksCreated).toBe(3);
    expect(shareFunnel.prev.linksCreated).toBe(1);
    // a staff member's events are not dentists' links
    const owner = await makeUser(ctx, 'owner');
    for (let i = 0; i < 5; i++) await addFeature(ctx, owner.id, 'share_link');
    expect((await insights(30)).shareFunnel.linksCreated).toBe(3);
    ctx.close();
  });

  it('deletes visit rows older than 180 days inside the insights read, and keeps the others', async () => {
    const { ctx, insights } = await world();
    const now = ctx.now();
    await insertVisit(ctx, { openedAt: now - 181 * DAY, shareId: 'OLDOLDOLDOLDOLD1' });
    await insertVisit(ctx, { openedAt: now - 180 * DAY + 1000, shareId: 'EDGEEDGEEDGEEDG1' });
    await insertVisit(ctx, { openedAt: now - 10 * DAY, shareId: 'NEWNEWNEWNEWNEW1' });
    const body = await insights(365);
    expect(body.shareFunnel.visits).toBe(3); // the reads in this call happen before the delete
    expect((await visitRows(ctx)).map((r) => r.share_id)).toEqual(['EDGEEDGEEDGEEDG1', 'NEWNEWNEWNEWNEW1']);
    expect((await insights(365)).shareFunnel.visits).toBe(2);
    ctx.close();
  });

  it('is served from the 10-minute cache like the rest of the page (the purge does not run on a cache hit)', async () => {
    const { ctx, staff } = await world();
    await insertVisit(ctx, { openedAt: ctx.now() - 200 * DAY });
    const first = await json<AdminInsightsResponse>(await api(ctx, staff.owner, '/v1/admin/insights?range=30'));
    expect(first.fromCache).toBe(false);
    const second = await json<AdminInsightsResponse>(await api(ctx, staff.owner, '/v1/admin/insights?range=30'));
    expect(second.fromCache).toBe(true);
    expect(second.shareFunnel).toEqual(first.shareFunnel);
    ctx.close();
  });

  it('holds nothing about a person or a case: only counts', async () => {
    const { ctx, insights } = await world();
    const dentist = await makeUser(ctx);
    const l1 = await makeShare(ctx, dentist);
    const v = newVisitor();
    await visit(ctx, l1, v, { seconds: 30, scroll: 50, cta: 'signup' });
    const text = JSON.stringify((await insights(30)).shareFunnel);
    for (const needle of [v, l1, dentist.email, dentist.id, '@']) expect(text, needle).not.toContain(needle);
    // every value is a number (or the nested prev / buckets objects of numbers)
    const walk = (o: unknown): void => {
      if (typeof o === 'number') return;
      expect(typeof o).toBe('object');
      for (const x of Object.values(o as object)) walk(x);
    };
    walk(JSON.parse(text));
    ctx.close();
  });
});

describe('Insights: feature adoption', () => {
  it('lists every feature with dentists and uses for the range and for the previous range of the same length', async () => {
    const { ctx, insights } = await world();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    const staff = await makeUser(ctx, 'support');
    const now = ctx.now();
    // current 30 days
    await addFeature(ctx, a.id, 'share_link_copy', now - DAY);
    await addFeature(ctx, a.id, 'share_link_copy', now - 2 * DAY);
    await addFeature(ctx, b.id, 'share_link_copy', now - 3 * DAY);
    await addFeature(ctx, a.id, 'plan_chart', now - 3 * DAY);
    // previous 30 days
    await addFeature(ctx, a.id, 'share_link_copy', now - 35 * DAY);
    await addFeature(ctx, b.id, 'rewards_open', now - 40 * DAY);
    await addFeature(ctx, b.id, 'rewards_open', now - 41 * DAY);
    // older than both, and staff: never counted
    await addFeature(ctx, a.id, 'plan_chart', now - 61 * DAY);
    await addFeature(ctx, staff.id, 'plan_chart', now - DAY);

    const body = await insights(30);
    const items = body.featureAdoption.items;
    expect(items.map((i) => i.feature).sort()).toEqual([...FEATURES].sort());
    expect(items.find((i) => i.feature === 'share_link_copy')).toEqual({ feature: 'share_link_copy', dentists: 2, uses: 3, prevDentists: 1, prevUses: 1 });
    expect(items.find((i) => i.feature === 'plan_chart')).toEqual({ feature: 'plan_chart', dentists: 1, uses: 1, prevDentists: 0, prevUses: 0 });
    expect(items.find((i) => i.feature === 'rewards_open')).toEqual({ feature: 'rewards_open', dentists: 0, uses: 0, prevDentists: 1, prevUses: 2 });
    expect(items.find((i) => i.feature === 'ocr')).toEqual({ feature: 'ocr', dentists: 0, uses: 0, prevDentists: 0, prevUses: 0 });
    // most used first
    expect(items.slice(0, 2).map((i) => i.feature)).toEqual(['share_link_copy', 'plan_chart']);
    // the older list keeps its shape (range only)
    expect(body.features.find((f) => f.feature === 'share_link_copy')).toEqual({ feature: 'share_link_copy', uses: 3, dentists: 2 });
    expect(body.features.find((f) => f.feature === 'rewards_open')).toEqual({ feature: 'rewards_open', uses: 0, dentists: 0 });
    ctx.close();
  });

  it('puts the boundary between the periods at "now minus the range"', async () => {
    const { ctx, insights } = await world();
    const a = await makeUser(ctx);
    await addFeature(ctx, a.id, 'ceph_read', ctx.now() - 30 * DAY);
    await addFeature(ctx, a.id, 'ceph_read', ctx.now() - 30 * DAY - 1);
    expect((await insights(30)).featureAdoption.items.find((i) => i.feature === 'ceph_read')).toEqual({ feature: 'ceph_read', dentists: 1, uses: 1, prevDentists: 1, prevUses: 1 });
    ctx.close();
  });
});

describe('GET /v1/admin/users/:id/features', () => {
  async function setup() {
    const w = await world();
    const dentist = await makeUser(w.ctx);
    return { ...w, dentist, get: (token: string | null, id = dentist.id) => api(w.ctx, token, `/v1/admin/users/${id}/features`) };
  }

  it('lists the features this dentist used, most used first, with how many times and the last time, plus how their share links did', async () => {
    const { ctx, staff, dentist, get } = await setup();
    const other = await makeUser(ctx);
    const now = ctx.now();
    await addFeature(ctx, dentist.id, 'ocr', now - 5 * DAY);
    await addFeature(ctx, dentist.id, 'ocr', now - 2 * DAY);
    await addFeature(ctx, dentist.id, 'ocr', now - 9 * DAY);
    await addFeature(ctx, dentist.id, 'drive_connect', now - DAY);
    await addFeature(ctx, dentist.id, 'plan_chart', now - 400 * DAY); // all time
    await addFeature(ctx, other.id, 'ocr', now); // someone else's: never shows

    const share1 = await makeShare(ctx, dentist);
    await makeShare(ctx, dentist);
    for (const [i, scroll] of [10, 60].entries()) await insertVisit(ctx, { shareId: share1, ownerUserId: dentist.id, openedAt: now - i * DAY, scroll });
    const joiner = await makeUser(ctx);
    await insertVisit(ctx, { shareId: share1, ownerUserId: dentist.id, openedAt: now - DAY, signupUserId: joiner.id });
    await insertVisit(ctx, { shareId: 'ZZZZZZZZZZZZZZZZ', ownerUserId: other.id, openedAt: now }); // someone else's link

    const res = await get(staff.owner);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await json<AdminUserFeaturesResponse>(res);
    expect(body.items).toEqual([
      { feature: 'ocr', uses: 3, lastAt: now - 2 * DAY },
      { feature: 'drive_connect', uses: 1, lastAt: now - DAY },
      { feature: 'plan_chart', uses: 1, lastAt: now - 400 * DAY },
    ]);
    expect(body.shareStats).toEqual({ links: 2, opens: 1, visits: 3, signups: 1 });
    ctx.close();
  });

  it('is empty for a dentist who used nothing, 404 for an unknown or malformed id', async () => {
    const { ctx, staff, get } = await setup();
    const quiet = await makeUser(ctx);
    expect(await json(await get(staff.owner, quiet.id))).toEqual({ items: [], shareStats: { links: 0, opens: 0, visits: 0, signups: 0 } });
    expect((await get(staff.owner, '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b')).status).toBe(404);
    expect((await get(staff.owner, 'not-a-uuid')).status).toBe(404);
    ctx.close();
  });

  it('keeps the visits of a purged link in the numbers, and ignores a feature word it no longer knows', async () => {
    const { ctx, staff, dentist, get } = await setup();
    await insertVisit(ctx, { shareId: 'PURGEDPURGEDPURG', ownerUserId: dentist.id, openedAt: ctx.now() - 50 * DAY });
    await addFeature(ctx, dentist.id, 'a_word_from_an_old_version');
    const body = await json<AdminUserFeaturesResponse>(await get(staff.owner));
    expect(body.items).toEqual([]);
    expect(body.shareStats).toMatchObject({ links: 0, opens: 1, visits: 1, signups: 0 });
    ctx.close();
  });

  it('needs users.view: owner, manager, payments, support, marketing and viewer may; content may not; a dentist gets 403 and a visitor 401', async () => {
    const { ctx, staff, dentist, get } = await setup();
    for (const role of ['owner', 'manager', 'payments', 'support', 'marketing', 'viewer'] as StaffRole[]) expect((await get(staff[role])).status, role).toBe(200);
    expect((await get(staff.content)).status).toBe(403);
    expect((await get(dentist.token)).status).toBe(403);
    expect((await get(null)).status).toBe(401);
    ctx.close();
  });

  it('holds nothing but feature words, counts and times', async () => {
    const { ctx, staff, dentist, get } = await setup();
    await addFeature(ctx, dentist.id, 'share_link_whatsapp');
    const text = JSON.stringify(await json(await get(staff.owner)));
    for (const needle of [dentist.email, '@', dentist.phone, 'Dr ']) expect(text, needle).not.toContain(needle);
    ctx.close();
  });
});
