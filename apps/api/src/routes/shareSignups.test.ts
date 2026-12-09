import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHARE_ATTRIBUTION_DAILY_CAP, SHARE_ATTRIBUTION_DAYS, SHARE_NOTICE_COOLDOWN_MS, verifyLicence } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { fakePushService, makePhone } from '../test/pushHelpers.js';
import { makeShare, newVisitor, postVisit } from '../test/shareVisitHelpers.js';
import { getPulse } from '../services/pulse.js';
import { attributeShareStmt } from '../services/shareSignups.js';

/**
 * "Colleagues who joined from your shares". A visitor opens a shared case, taps a sign-up button, creates an account and confirms the e-mail; the dentist who
 * shared the case gets a count (never a name), a bell notice (at most one an hour) and a phone notice.
 */
const HOUR = 3_600_000;
const DAY = 86_400_000;

let ctx: TestContext;
let tasks: Promise<unknown>[];
let service: ReturnType<typeof fakePushService>;

beforeEach(async () => {
  tasks = [];
  service = fakePushService();
  ctx = await createTestContext({ simpleCatalogue: true, fetch: service.fetch, defer: (t) => tasks.push(t) });
});
afterEach(async () => {
  await ctx.close();
});

let n = 0;
const jsonHeaders = { 'Content-Type': 'application/json' };

/** A visitor opens `shareId`, then registers (what the sign-up page sends). Returns the new account's id and the mailed token. */
async function register(extra: Record<string, unknown>) {
  n += 1;
  const email = `colleague${n}@example.com`;
  const res = await ctx.app.request('/v1/auth/register', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...jsonHeaders, 'cf-connecting-ip': `203.0.113.${(n % 200) + 1}` },
    body: JSON.stringify({ name: `Dr Secret Name ${n}`, phone: `0101${String(2000000 + n)}`, email, password: 'goodpass1', ...extra }),
  });
  if (res.status !== 201) throw new Error(`register failed ${res.status} ${await res.text()}`);
  const body = await json(res);
  const mail = ctx.mailer.lastTo(email)!;
  const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
  return { id: body.user.id as string, token, email, body };
}

const verify = (token: string) => ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ token }) });
const ownerOf = async (id: string) => (await ctx.db.all<{ o: string | null }>(sql`select signup_share_owner as o from users where id = ${id}`))[0]!.o;
const joinedOf = async (owner: TestUser) => {
  const lic = await verifyLicence((await json(await api(ctx, owner.token, '/v1/licence'))).licence, ctx.config.LICENCE_PUBLIC_JWK!);
  return lic.rewards?.shares?.joined;
};
const notices = async (owner: TestUser) => ((await json(await api(ctx, owner.token, '/v1/notifications'))).notifications as { type: string; data: unknown }[]).filter((x) => x.type === 'share_signup');

async function sharedFrom(owner: TestUser) {
  const shareId = await makeShare(ctx, owner);
  const visitor = newVisitor();
  expect((await postVisit(ctx, shareId, { visitor })).status).toBe(200);
  return { shareId, visitor };
}

describe('crediting the sharer at sign-up', () => {
  it('a sign-up that carries the link id and the browser id is credited to the sharer, and counts only once the e-mail is confirmed', async () => {
    const owner = await makeUser(ctx);
    const { shareId, visitor } = await sharedFrom(owner);
    const joined = await register({ visitor, shareFrom: shareId, src: 'share' });
    expect(await ownerOf(joined.id)).toBe(owner.id);
    expect(await joinedOf(owner)).toBe(0); // not confirmed yet: nothing to count
    expect(await notices(owner)).toEqual([]);
    expect((await verify(joined.token)).status).toBe(200);
    expect(await joinedOf(owner)).toBe(1);
    expect(await notices(owner)).toEqual([expect.objectContaining({ type: 'share_signup', data: {} })]);
    // confirming again (a new link, a second click) changes nothing
    expect((await verify(joined.token)).status).toBe(400);
  });

  it('does not depend on the share link still existing: the link and its file can be gone, the credit holds', async () => {
    const owner = await makeUser(ctx);
    const { shareId, visitor } = await sharedFrom(owner);
    ctx.advance(10 * DAY); // dead and (lazily) purgeable
    await ctx.db.run(sql`delete from share_links where id = ${shareId}`);
    const joined = await register({ visitor, shareFrom: shareId });
    expect(await ownerOf(joined.id)).toBe(owner.id);
    await verify(joined.token);
    expect(await joinedOf(owner)).toBe(1);
  });

  it('credits nobody without a visit of that browser to that link, with the wrong link, or with only one of the two ids', async () => {
    const owner = await makeUser(ctx);
    const other = await makeUser(ctx);
    const { shareId, visitor } = await sharedFrom(owner);
    const otherLink = await makeShare(ctx, other);
    const stranger = newVisitor(); // never opened anything
    expect(await ownerOf((await register({ visitor: stranger, shareFrom: shareId })).id)).toBeNull();
    expect(await ownerOf((await register({ visitor, shareFrom: otherLink })).id)).toBeNull(); // this browser never opened that link
    expect(await ownerOf((await register({ shareFrom: shareId })).id)).toBeNull(); // no browser id
    const { visitor: v2 } = await sharedFrom(owner);
    expect(await ownerOf((await register({ visitor: v2 })).id)).toBeNull(); // no link id
  });

  it('refuses a link id of the wrong shape (422), and never echoes it', async () => {
    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { ...jsonHeaders, 'X-CC-Auth': '1' },
      body: JSON.stringify({ name: 'Dr Mona Ali', phone: '01012345678', email: 'mona@example.com', password: 'goodpass1', visitor: newVisitor(), shareFrom: 'nope-not-a-link-id-at-all!' }),
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(await json(res))).not.toContain('nope-not-a-link-id');
  });

  it('is the FIRST sharer only, and one browser brings in one counted account', async () => {
    const first = await makeUser(ctx);
    const second = await makeUser(ctx);
    const a = await sharedFrom(first);
    const link2 = await makeShare(ctx, second);
    await postVisit(ctx, link2, { visitor: a.visitor });
    const one = await register({ visitor: a.visitor, shareFrom: a.shareId });
    expect(await ownerOf(one.id)).toBe(first.id);
    // the same browser registers again and names the other sharer's link: no second credit, to anyone
    const again = await register({ visitor: a.visitor, shareFrom: link2 });
    expect(await ownerOf(again.id)).toBeNull();
    await verify(one.token);
    await verify(again.token);
    expect(await joinedOf(first)).toBe(1);
    expect(await joinedOf(second)).toBe(0);
  });

  it('never credits a dentist for their own account, a suspended sharer, or one the owner stopped from inviting', async () => {
    const owner = await makeUser(ctx);
    const { shareId, visitor } = await sharedFrom(owner);
    // their own account: the statement itself refuses (the sharer's id is never the new account's id)
    await attributeShareStmt(ctx.db, { userId: owner.id, shareId, visitor, now: ctx.now() });
    expect(await ownerOf(owner.id)).toBeNull();

    await ctx.db.run(sql`update users set referral_blocked = 1 where id = ${owner.id}`);
    expect(await ownerOf((await register({ visitor, shareFrom: shareId })).id)).toBeNull();
    await ctx.db.run(sql`update users set referral_blocked = 0, status = 'suspended' where id = ${owner.id}`);
    expect(await ownerOf((await register({ visitor, shareFrom: shareId })).id)).toBeNull();
  });

  it('a visit older than the window no longer credits; one a day short of it does', async () => {
    const owner = await makeUser(ctx);
    const old = await sharedFrom(owner);
    ctx.advance((SHARE_ATTRIBUTION_DAYS - 1) * DAY);
    expect(await ownerOf((await register({ visitor: old.visitor, shareFrom: old.shareId })).id)).toBe(owner.id);
    const late = await sharedFrom(owner);
    ctx.advance((SHARE_ATTRIBUTION_DAYS + 1) * DAY);
    expect(await ownerOf((await register({ visitor: late.visitor, shareFrom: late.shareId })).id)).toBeNull();
  });

  it(`stops at ${SHARE_ATTRIBUTION_DAILY_CAP} new accounts in 24 hours for one sharer`, async () => {
    const owner = await makeUser(ctx);
    for (let i = 0; i < SHARE_ATTRIBUTION_DAILY_CAP; i++) {
      await makeUser(ctx, 'user', { signupShareOwner: owner.id, createdAt: new Date(ctx.now() - HOUR) });
    }
    const { shareId, visitor } = await sharedFrom(owner);
    expect(await ownerOf((await register({ visitor, shareFrom: shareId })).id)).toBeNull();
    ctx.advance(2 * DAY); // the day is over: a new colleague is credited again
    const fresh = await sharedFrom(owner);
    expect(await ownerOf((await register({ visitor: fresh.visitor, shareFrom: fresh.shareId })).id)).toBe(owner.id);
  });
});

describe('what the sharer is told', () => {
  it('the count and the pulse move at the confirmation, and a suspended colleague stops counting', async () => {
    const owner = await makeUser(ctx);
    const before = (await getPulse(ctx.db, owner.id, ctx.now(), 'b')).licence;
    const { shareId, visitor } = await sharedFrom(owner);
    const joined = await register({ visitor, shareFrom: shareId });
    expect((await getPulse(ctx.db, owner.id, ctx.now(), 'b')).licence).toBe(before); // an unconfirmed account changes nothing
    await verify(joined.token);
    const after = (await getPulse(ctx.db, owner.id, ctx.now(), 'b')).licence;
    expect(after).not.toBe(before);
    await ctx.db.run(sql`update users set status = 'suspended' where id = ${joined.id}`);
    expect((await getPulse(ctx.db, owner.id, ctx.now(), 'b')).licence).toBe(before);
    expect(await joinedOf(owner)).toBe(0);
  });

  it('at most one bell notice per sharer per hour, though every colleague counts', async () => {
    const owner = await makeUser(ctx);
    const joiners = [];
    for (let i = 0; i < 3; i++) {
      const s = await sharedFrom(owner);
      joiners.push(await register({ visitor: s.visitor, shareFrom: s.shareId }));
    }
    await verify(joiners[0]!.token);
    ctx.advance(10 * 60_000);
    await verify(joiners[1]!.token);
    expect(await notices(owner)).toHaveLength(1);
    expect(await joinedOf(owner)).toBe(2);
    ctx.advance(SHARE_NOTICE_COOLDOWN_MS);
    await verify(joiners[2]!.token);
    expect(await notices(owner)).toHaveLength(2);
    expect(await joinedOf(owner)).toBe(3);
  });

  it('a bell notice and a phone notice carry no name, no case and no key: only the type and the language', async () => {
    const owner = await makeUser(ctx);
    const phone = await makePhone('ar');
    expect((await api(ctx, owner.token, '/v1/me/push', { method: 'PUT', body: phone.body })).status).toBe(200);
    ctx.advance(7);
    const { shareId, visitor } = await sharedFrom(owner);
    const joined = await register({ visitor, shareFrom: shareId });
    await verify(joined.token);
    await Promise.all(tasks.splice(0));
    expect(service.sent).toHaveLength(1);
    const payload = await phone.decrypt(service.sent[0]!.body);
    expect(payload).toEqual({ type: 'share_signup', lang: 'ar' });

    // everything the sharer can read about it, in one place: no name, e-mail, phone, browser id, link id or key
    const everything = JSON.stringify([
      await json(await api(ctx, owner.token, '/v1/notifications')),
      await json(await api(ctx, owner.token, '/v1/licence')),
      await verifyLicence((await json(await api(ctx, owner.token, '/v1/licence'))).licence, ctx.config.LICENCE_PUBLIC_JWK!),
      await json(await api(ctx, owner.token, '/v1/me/pulse')),
      payload,
    ]);
    for (const secret of ['Secret Name', joined.email, '0101', visitor, shareId, joined.id]) expect(everything, secret).not.toContain(secret);
  });

  it('no phone, no notice from a suppressed one: when the hour has not passed the phone stays quiet too', async () => {
    const owner = await makeUser(ctx);
    const phone = await makePhone('en');
    await api(ctx, owner.token, '/v1/me/push', { method: 'PUT', body: phone.body });
    ctx.advance(7);
    const a = await sharedFrom(owner);
    const b = await sharedFrom(owner);
    const first = await register({ visitor: a.visitor, shareFrom: a.shareId });
    const second = await register({ visitor: b.visitor, shareFrom: b.shareId });
    await verify(first.token);
    ctx.advance(60_000);
    await verify(second.token);
    await Promise.all(tasks.splice(0));
    expect(service.sent).toHaveLength(1);
  });

  it('the answer to the new dentist names no sharer', async () => {
    const owner = await makeUser(ctx);
    const { shareId, visitor } = await sharedFrom(owner);
    const joined = await register({ visitor, shareFrom: shareId });
    const text = JSON.stringify(joined.body);
    expect(text).not.toContain(owner.id);
    expect(text).not.toContain(owner.email);
  });
});
