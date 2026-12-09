import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, SHARE_CTAS } from '@casecapture/shared';
import { ADMIN_EMAIL, createTestContext, type TestContext } from '../test/helpers.js';
import { BOTH_SIDES_PAID, api, json, makeUser } from '../test/adminHelpers.js';
import { makeShare, newVisitor, postBeacon, postVisit, visitRows } from '../test/shareVisitHelpers.js';
import { ensureReferralCode } from '../services/referrals.js';

const MIN = 60_000;
const DAY = 86_400_000;
const GONE = { error: { code: 'share_gone', message: 'This link is no longer available.' } };

async function setup() {
  const ctx = await createTestContext({ simpleCatalogue: true });
  const owner = await makeUser(ctx);
  const shareId = await makeShare(ctx, owner);
  return { ctx, owner, shareId };
}

describe('POST /v1/public/share/:id/visit', () => {
  it('records the first visit of a browser: the link owner is copied, the numbers start at zero, only { ok: true } comes back', async () => {
    const { ctx, owner, shareId } = await setup();
    const visitor = newVisitor();
    const res = await postVisit(ctx, shareId, { visitor });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await json(res)).toEqual({ ok: true });
    const rows = await visitRows(ctx);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ share_id: shareId, visitor, owner_user_id: owner.id, opened_at: ctx.now(), last_seen_at: ctx.now(), seconds: 0, scroll_pct: 0, cta: null, signup_user_id: null });
    ctx.close();
  });

  it('is idempotent per (link, browser): a reload keeps the first time; another browser or another link is its own row', async () => {
    const { ctx, owner, shareId } = await setup();
    const second = await makeShare(ctx, owner);
    const a = newVisitor();
    const b = newVisitor();
    const firstAt = ctx.now();
    expect((await postVisit(ctx, shareId, { visitor: a })).status).toBe(200);
    ctx.advance(5 * MIN);
    expect((await postVisit(ctx, shareId, { visitor: a })).status).toBe(200);
    expect(await visitRows(ctx)).toHaveLength(1);
    expect((await visitRows(ctx))[0]!.opened_at).toBe(firstAt);
    expect((await postVisit(ctx, shareId, { visitor: b })).status).toBe(200);
    expect((await postVisit(ctx, second, { visitor: a })).status).toBe(200);
    expect(await visitRows(ctx)).toHaveLength(3);
    ctx.close();
  });

  it('answers the same 404 share_gone for an unknown, a malformed, an expired and a revoked link, and records nothing', async () => {
    const { ctx, owner, shareId } = await setup();
    const revoked = await makeShare(ctx, owner);
    expect((await ctx.app.request(`/v1/share/${revoked}`, { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
    const visitor = newVisitor();
    for (const id of ['AAAAAAAAAAAAAAAA', 'nope', 'x'.repeat(17), revoked]) {
      const res = await postVisit(ctx, id, { visitor });
      expect(res.status, id).toBe(404);
      expect(await json(res), id).toEqual(GONE);
    }
    ctx.advance(8 * DAY);
    const expired = await postVisit(ctx, shareId, { visitor });
    expect(expired.status).toBe(404);
    expect(await json(expired)).toEqual(GONE);
    expect(await visitRows(ctx)).toEqual([]);
    ctx.close();
  });

  it('refuses a bad body with 422 and never repeats what was sent', async () => {
    const { ctx, shareId } = await setup();
    const secret = 'dr.ali.hassan@example.com';
    const bad: unknown[] = [{}, { visitor: 'short' }, { visitor: 'x'.repeat(33) }, { visitor: secret }, { visitor: newVisitor(), extra: secret }, { visitor: 7 }, [], 'not json', '{"visitor":'];
    for (const body of bad) {
      const res = await postVisit(ctx, shareId, body);
      const text = await res.text();
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(text).not.toContain(secret);
      expect(text).not.toContain('Ali');
    }
    expect(await visitRows(ctx)).toEqual([]);
    ctx.close();
  });

  it('refuses a body larger than 1 KB with 413', async () => {
    const { ctx, shareId } = await setup();
    const res = await postVisit(ctx, shareId, JSON.stringify({ visitor: newVisitor(), pad: 'x'.repeat(2000) }));
    expect(res.status).toBe(413);
    expect(await visitRows(ctx)).toEqual([]);
    ctx.close();
  });

  it('is limited to 120 per address per 10 minutes (429), other addresses are not affected, and the window slides', async () => {
    const { ctx, shareId } = await setup();
    for (let i = 0; i < 120; i++) expect((await postVisit(ctx, shareId, { visitor: newVisitor() }, '198.51.100.7')).status).toBe(200);
    const limited = await postVisit(ctx, shareId, { visitor: newVisitor() }, '198.51.100.7');
    expect(limited.status).toBe(429);
    expect((await json(limited)).error.code).toBe('rate_limited');
    expect((await postVisit(ctx, shareId, { visitor: newVisitor() }, '198.51.100.8')).status).toBe(200);
    ctx.advance(10 * MIN + 1);
    expect((await postVisit(ctx, shareId, { visitor: newVisitor() }, '198.51.100.7')).status).toBe(200);
    ctx.close();
  });

  it('keeps the owner and the visit after the link itself is purged (the funnel outlives the share)', async () => {
    const { ctx, owner, shareId } = await setup();
    await postVisit(ctx, shareId, { visitor: newVisitor() });
    ctx.advance(9 * DAY);
    // the owner lists their links: the dead one (and its bytes) is purged
    expect((await ctx.app.request('/v1/share', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
    expect(await ctx.db.all(sql`select id from share_links`)).toEqual([]);
    expect(await visitRows(ctx)).toHaveLength(1);
    expect((await visitRows(ctx))[0]).toMatchObject({ share_id: shareId, owner_user_id: owner.id });
    ctx.close();
  });
});

describe('POST /v1/public/share/:id/beacon', () => {
  async function visited() {
    const base = await setup();
    const visitor = newVisitor();
    await postVisit(base.ctx, base.shareId, { visitor });
    return { ...base, visitor };
  }
  const only = async (ctx: TestContext) => (await visitRows(ctx))[0]!;

  it('raises the time and the scroll and never lowers them (max), whatever order the beacons arrive in', async () => {
    const { ctx, shareId, visitor } = await visited();
    expect((await postBeacon(ctx, shareId, { visitor, seconds: 30, scroll: 40 })).status).toBe(204);
    expect(await only(ctx)).toMatchObject({ seconds: 30, scroll_pct: 40 });
    await postBeacon(ctx, shareId, { visitor, seconds: 10, scroll: 20 });
    expect(await only(ctx)).toMatchObject({ seconds: 30, scroll_pct: 40 });
    await postBeacon(ctx, shareId, { visitor, seconds: 50, scroll: 10 });
    expect(await only(ctx)).toMatchObject({ seconds: 50, scroll_pct: 40 });
    await postBeacon(ctx, shareId, { visitor, seconds: 0, scroll: 100 });
    expect(await only(ctx)).toMatchObject({ seconds: 50, scroll_pct: 100 });
    ctx.close();
  });

  it('remembers the LAST button tapped: absent keeps it, a later tap (another place, or Log in) replaces it (coalesce(new, cta))', async () => {
    const { ctx, shareId, visitor } = await visited();
    await postBeacon(ctx, shareId, { visitor, seconds: 1, scroll: 1 });
    expect((await only(ctx)).cta).toBeNull();
    await postBeacon(ctx, shareId, { visitor, seconds: 2, scroll: 2, cta: 'signup' });
    expect((await only(ctx)).cta).toBe('signup');
    await postBeacon(ctx, shareId, { visitor, seconds: 3, scroll: 3 });
    expect((await only(ctx)).cta).toBe('signup');
    await postBeacon(ctx, shareId, { visitor, seconds: 4, scroll: 4, cta: 'login' });
    expect((await only(ctx)).cta).toBe('login');
    await postBeacon(ctx, shareId, { visitor, seconds: 5, scroll: 5, cta: 'signup_end' });
    expect(await only(ctx)).toMatchObject({ cta: 'signup_end', seconds: 5, scroll_pct: 5 });
    await postBeacon(ctx, shareId, { visitor, seconds: 6, scroll: 6, cta: 'signup_nudge' });
    expect((await only(ctx)).cta).toBe('signup_nudge');
    await postBeacon(ctx, shareId, { visitor, seconds: 7, scroll: 7 });
    expect((await only(ctx)).cta).toBe('signup_nudge'); // a beacon without a button changes nothing
    await postBeacon(ctx, shareId, { visitor, seconds: 8, scroll: 8, cta: 'forward' });
    expect((await only(ctx)).cta).toBe('forward'); // the quiet "Forward" button is a button like the others
    ctx.close();
  });

  it('every place is stored as it is: signup (top bar), signup_end (end card), signup_nudge (slide-up bar), login and forward', async () => {
    expect([...SHARE_CTAS]).toEqual(['signup', 'login', 'signup_end', 'signup_nudge', 'forward', 'ask', 'download']);
    for (const cta of SHARE_CTAS) {
      const { ctx, shareId, visitor } = await visited();
      expect((await postBeacon(ctx, shareId, { visitor, seconds: 1, scroll: 1, cta })).status, cta).toBe(204);
      expect((await only(ctx)).cta, cta).toBe(cta);
      ctx.close();
    }
  });

  it('an unknown button name is refused with 422 and the stored button is left alone', async () => {
    const { ctx, shareId, visitor } = await visited();
    await postBeacon(ctx, shareId, { visitor, seconds: 1, scroll: 1, cta: 'signup_nudge' });
    for (const cta of ['signup_top', 'Signup_End', 'Forward', 'forward ', 'share', '', 'x'.repeat(40)]) {
      expect((await postBeacon(ctx, shareId, { visitor, seconds: 9, scroll: 9, cta })).status, cta).toBe(422);
    }
    expect(await only(ctx)).toMatchObject({ cta: 'signup_nudge', seconds: 1, scroll_pct: 1 });
    ctx.close();
  });

  it('stamps the last time it heard from the page', async () => {
    const { ctx, shareId, visitor } = await visited();
    const opened = ctx.now();
    ctx.advance(2 * MIN);
    await postBeacon(ctx, shareId, { visitor, seconds: 120, scroll: 10 });
    expect(await only(ctx)).toMatchObject({ opened_at: opened, last_seen_at: opened + 2 * MIN });
    ctx.close();
  });

  it('takes a text/plain body (what navigator.sendBeacon sends), JSON, and no content type at all; always 204 with an empty body', async () => {
    const { ctx, shareId, visitor } = await visited();
    for (const [i, contentType] of ['text/plain;charset=UTF-8', 'application/json', null].entries()) {
      const res = await postBeacon(ctx, shareId, { visitor, seconds: 10 + i, scroll: 5 + i }, { contentType });
      expect(res.status, String(contentType)).toBe(204);
      expect(await res.text()).toBe('');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(await only(ctx)).toMatchObject({ seconds: 12, scroll_pct: 7 });
    ctx.close();
  });

  it('answers 204 for a browser or a link it never saw, creates no row, and says nothing different', async () => {
    const { ctx, shareId, visitor } = await visited();
    const stranger = await postBeacon(ctx, shareId, { visitor: newVisitor(), seconds: 9, scroll: 9, cta: 'signup' });
    const noLink = await postBeacon(ctx, 'AAAAAAAAAAAAAAAA', { visitor, seconds: 9, scroll: 9 });
    expect(stranger.status).toBe(204);
    expect(noLink.status).toBe(204);
    expect(await stranger.text()).toBe('');
    expect(await visitRows(ctx)).toHaveLength(1);
    expect(await only(ctx)).toMatchObject({ seconds: 0, scroll_pct: 0, cta: null });
    ctx.close();
  });

  it('refuses a malformed link id with 404 and a bad body with 422 (the row is left alone, nothing is echoed)', async () => {
    const { ctx, shareId, visitor } = await visited();
    expect((await postBeacon(ctx, 'nope', { visitor, seconds: 1, scroll: 1 })).status).toBe(404);
    const secret = 'dr.ali.hassan@example.com';
    const bad: unknown[] = [
      { visitor, seconds: -1, scroll: 1 },
      { visitor, seconds: 86_401, scroll: 1 },
      { visitor, seconds: 1.5, scroll: 1 },
      { visitor, seconds: 1, scroll: 101 },
      { visitor, seconds: 1, scroll: -1 },
      { visitor, seconds: 1, scroll: 2.5 },
      { visitor, seconds: '5', scroll: 1 },
      { visitor, seconds: 1, scroll: 1, cta: 'buy' },
      { visitor, seconds: 1, scroll: 1, cta: 'signup_other' },
      { visitor, seconds: 1, scroll: 1, cta: null },
      { visitor, seconds: 1, scroll: 1, email: secret },
      { visitor: secret, seconds: 1, scroll: 1 },
      { seconds: 1, scroll: 1 },
      'not json',
      '',
    ];
    for (const body of bad) {
      const res = await postBeacon(ctx, shareId, body);
      const text = await res.text();
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(text).not.toContain(secret);
    }
    expect(await only(ctx)).toMatchObject({ seconds: 0, scroll_pct: 0, cta: null });
    ctx.close();
  });

  it('accepts the exact limits (24 hours, 100 %)', async () => {
    const { ctx, shareId, visitor } = await visited();
    expect((await postBeacon(ctx, shareId, { visitor, seconds: 86_400, scroll: 100 })).status).toBe(204);
    expect(await only(ctx)).toMatchObject({ seconds: 86_400, scroll_pct: 100 });
    ctx.close();
  });

  it('refuses a body larger than 1 KB with 413', async () => {
    const { ctx, shareId, visitor } = await visited();
    const res = await postBeacon(ctx, shareId, JSON.stringify({ visitor, seconds: 1, scroll: 1, pad: 'x'.repeat(2000) }));
    expect(res.status).toBe(413);
    ctx.close();
  });

  it('is limited to 600 per address per 10 minutes (beacons repeat), separately from the visit limit', async () => {
    const { ctx, shareId, visitor } = await visited();
    for (let i = 0; i < 600; i++) expect((await postBeacon(ctx, shareId, { visitor, seconds: 1, scroll: 1 }, { ip: '198.51.100.7' })).status).toBe(204);
    const limited = await postBeacon(ctx, shareId, { visitor, seconds: 1, scroll: 1 }, { ip: '198.51.100.7' });
    expect(limited.status).toBe(429);
    expect((await postBeacon(ctx, shareId, { visitor, seconds: 1, scroll: 1 }, { ip: '198.51.100.8' })).status).toBe(204);
    // the visit limit of the same address is untouched
    expect((await postVisit(ctx, shareId, { visitor: newVisitor() }, '198.51.100.7')).status).toBe(200);
    ctx.close();
  });
});

describe('privacy of the visit funnel', () => {
  it('stores no address, name, e-mail or case: the row has exactly the documented columns and the answers hold nothing of the request', async () => {
    const { ctx, shareId } = await setup();
    const visitor = newVisitor();
    const ip = '198.51.100.77';
    const headers = { 'cf-connecting-ip': ip, 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0 (secret-agent)', referer: 'https://wa.me/20100000000', origin: 'http://localhost:5173' };
    const visit = await ctx.app.request(`/v1/public/share/${shareId}/visit`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ visitor }) });
    const beacon = await ctx.app.request(`/v1/public/share/${shareId}/beacon`, { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'text/plain', ...headers }, body: JSON.stringify({ visitor, seconds: 5, scroll: 5, cta: 'signup' }) });
    const answers = JSON.stringify([visit.status, await visit.text(), beacon.status, await beacon.text()]);
    for (const needle of [ip, 'secret-agent', 'wa.me', visitor, shareId, '@']) expect(answers, needle).not.toContain(needle);
    const headerDump = JSON.stringify([...visit.headers, ...beacon.headers]);
    for (const needle of [ip, 'secret-agent', 'wa.me', visitor, shareId]) expect(headerDump, needle).not.toContain(needle);

    const [row] = await visitRows(ctx);
    // besides the funnel's own columns: the kind of screen, Cloudflare's country / region / city (never an address) and two flags (asked, downloaded)
    expect(Object.keys(row!).sort()).toEqual(['asked', 'city', 'country', 'cta', 'device', 'downloaded', 'id', 'last_seen_at', 'opened_at', 'owner_user_id', 'region', 'scroll_pct', 'seconds', 'share_id', 'signup_user_id', 'visitor']);
    const dump = JSON.stringify(row);
    for (const needle of [ip, 'secret-agent', 'wa.me', '@', 'example.com']) expect(dump, needle).not.toContain(needle);
    ctx.close();
  });
});

describe('registering from a shared page (POST /v1/auth/register with a visit id)', () => {
  const body = (n: number, extra: object = {}) => ({ name: `Dr Visitor ${n}`, phone: `0101234570${n}`, email: `visitor${n}@example.com`, password: 'goodpass1', ...extra });
  const register = (ctx: TestContext, b: unknown) => ctx.app.request('/v1/auth/register', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify(b) });
  const userRow = async (ctx: TestContext, email: string) => (await ctx.db.all<Record<string, unknown>>(sql`select id, signup_visitor, signup_source from users where email = ${email}`))[0]!;

  it('links every visit row of that browser to the new account and remembers the visit id on the account', async () => {
    const { ctx, owner, shareId } = await setup();
    const other = await makeShare(ctx, owner);
    const visitor = newVisitor();
    const bystander = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    await postVisit(ctx, other, { visitor });
    await postVisit(ctx, shareId, { visitor: bystander });

    const res = await register(ctx, body(1, { src: 'share', visitor }));
    expect(res.status).toBe(201);
    const me = await userRow(ctx, 'visitor1@example.com');
    expect(me).toMatchObject({ signup_visitor: visitor, signup_source: 'share' });
    const rows = await visitRows(ctx);
    expect(rows.filter((r) => r.visitor === visitor).map((r) => r.signup_user_id)).toEqual([me.id, me.id]);
    expect(rows.find((r) => r.visitor === bystander)!.signup_user_id).toBeNull();
    ctx.close();
  });

  it('never overwrites a link that is already there: a second account from the same browser keeps its visit id but takes nothing over', async () => {
    const { ctx, shareId } = await setup();
    const visitor = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    expect((await register(ctx, body(1, { visitor }))).status).toBe(201);
    const first = await userRow(ctx, 'visitor1@example.com');
    expect((await register(ctx, body(2, { visitor }))).status).toBe(201);
    const second = await userRow(ctx, 'visitor2@example.com');
    expect(second.signup_visitor).toBe(visitor);
    expect((await visitRows(ctx))[0]!.signup_user_id).toBe(first.id);
    ctx.close();
  });

  it('still registers when the browser has no visit row (the link was purged long ago, or the id is made up)', async () => {
    const { ctx } = await setup();
    const visitor = newVisitor();
    expect((await register(ctx, body(1, { visitor }))).status).toBe(201);
    expect((await userRow(ctx, 'visitor1@example.com')).signup_visitor).toBe(visitor);
    expect(await visitRows(ctx)).toEqual([]);
    ctx.close();
  });

  it('refuses a malformed visit id with 422 and creates no account; no id means no link and nothing stored', async () => {
    const { ctx, shareId } = await setup();
    for (const visitor of ['short', 'has space 1234567890', 'x'.repeat(33), 5]) {
      expect((await register(ctx, body(1, { visitor }))).status, String(visitor)).toBe(422);
    }
    expect(await ctx.db.all(sql`select id from users where email like 'visitor%'`)).toEqual([]);
    await postVisit(ctx, shareId, { visitor: newVisitor() });
    expect((await register(ctx, body(2))).status).toBe(201);
    expect((await userRow(ctx, 'visitor2@example.com')).signup_visitor).toBeNull();
    expect((await visitRows(ctx))[0]!.signup_user_id).toBeNull();
    ctx.close();
  });

  it('works together with an invite reward paid on sign-up (the link rides in the same batch)', async () => {
    const { ctx, shareId } = await setup();
    const owner = await makeUser(ctx, 'owner');
    const inviter = await makeUser(ctx);
    const code = await ensureReferralCode(ctx.db, inviter.id);
    const set = await api(ctx, owner.token, '/v1/admin/settings/engagement', {
      method: 'PUT',
      body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...BOTH_SIDES_PAID, trigger: 'register' } },
    });
    expect(set.status).toBe(200);
    const visitor = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    expect((await register(ctx, body(1, { visitor, ref: code }))).status).toBe(201);
    const me = await userRow(ctx, 'visitor1@example.com');
    expect((await visitRows(ctx))[0]!.signup_user_id).toBe(me.id);
    expect(await ctx.db.all(sql`select id from referral_rewards where invitee_id = ${me.id}`)).toHaveLength(1);
    ctx.close();
  });

  it('does not tie a staff account (the owner address) to a visit, and the account itself never shows the visit id', async () => {
    const { ctx, shareId } = await setup();
    const visitor = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    expect((await register(ctx, body(1, { email: ADMIN_EMAIL, visitor }))).status).toBe(201);
    expect((await userRow(ctx, ADMIN_EMAIL)).signup_visitor).toBeNull();
    expect((await visitRows(ctx))[0]!.signup_user_id).toBeNull();

    const v2 = newVisitor();
    await postVisit(ctx, shareId, { visitor: v2 });
    const res = await register(ctx, body(2, { visitor: v2 }));
    const auth = await json(res);
    expect(JSON.stringify(auth)).not.toContain(v2);
    const meText = JSON.stringify(await json(await api(ctx, auth.accessToken, '/v1/me')));
    expect(meText).not.toContain(v2);
    ctx.close();
  });

  it('deleting the account keeps the anonymous visit (the link to the account is simply emptied)', async () => {
    const { ctx, shareId } = await setup();
    const visitor = newVisitor();
    await postVisit(ctx, shareId, { visitor });
    await register(ctx, body(1, { visitor }));
    const me = await userRow(ctx, 'visitor1@example.com');
    await ctx.db.run(sql`delete from users where id = ${me.id}`);
    expect(await visitRows(ctx)).toHaveLength(1);
    expect((await visitRows(ctx))[0]!.signup_user_id).toBeNull();
    ctx.close();
  });
});
