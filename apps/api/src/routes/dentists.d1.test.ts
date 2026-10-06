import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request. The colleague search runs while a dentist types (every 300 ms pause), so what it
 * costs is pinned here through a fake D1 that counts calls (logins are checked from the token, with no database call).
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the colleague search costs, in Cloudflare D1 calls', () => {
  it('a search is 1 call, with matches or none; a refused one (bad text, no login) is 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const me = await makeUser(ctx, 'user');
    await makeUser(ctx, 'user', { name: 'Sara Hassan' });
    expect(await calls(() => api(ctx, me.token, '/v1/dentists/search?q=sara'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, me.token, '/v1/dentists/search?q=nobody'))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, me.token, '/v1/dentists/search?q=s'))).toEqual({ calls: 0, status: 422 });
    expect(await calls(() => api(ctx, null, '/v1/dentists/search?q=sara'))).toEqual({ calls: 0, status: 401 });
  });
});

describe('what "Notify" costs, in Cloudflare D1 calls', () => {
  it('a notice is ONE call (the select and the insert are one batch), and so is a repeat, a refusal for the colleague and the daily cap; a refused body, a rate-limited tap and no login are 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const me = await makeUser(ctx, 'user', { name: 'Dr Mona' });
    const sara = await makeUser(ctx, 'user', { name: 'Sara Hassan' });
    const staff = await makeUser(ctx, 'owner');
    const notice = (token: string | null, id: string, body: unknown = { stageTitle: 'Endodontics' }) => () => api(ctx, token, `/v1/dentists/${id}/stage-notice`, { body });
    expect(await calls(notice(me.token, sara.id))).toEqual({ calls: 1, status: 200 });
    expect(await calls(notice(me.token, sara.id))).toEqual({ calls: 1, status: 200 }); // already notified today: nothing written
    expect(await calls(notice(me.token, staff.id))).toEqual({ calls: 1, status: 404 });
    expect(await calls(notice(me.token, me.id))).toEqual({ calls: 1, status: 404 });
    expect(await calls(notice(me.token, sara.id, { stageTitle: '' }))).toEqual({ calls: 0, status: 422 });
    expect(await calls(notice(me.token, 'not-a-uuid'))).toEqual({ calls: 0, status: 404 });
    expect(await calls(notice(null, sara.id))).toEqual({ calls: 0, status: 401 });
    for (let i = 0; i < 20; i += 1) await api(ctx, me.token, `/v1/dentists/${sara.id}/stage-notice`, { body: { stageTitle: 'Endodontics' } });
    expect(await calls(notice(me.token, sara.id))).toEqual({ calls: 0, status: 429 }); // over 10 taps a minute: stopped before the database
  });

  it('the daily cap answer is also ONE call', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const me = await makeUser(ctx, 'user', { name: 'Dr Mona' });
    const target = await makeUser(ctx, 'user', { name: 'Last One' });
    const now = ctx.now();
    for (let i = 0; i < 20; i += 1) {
      const colleague = await makeUser(ctx, 'user', { name: `Colleague ${i}` });
      await ctx.db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id) values (${`n${i}`}, ${colleague.id}, 'stage_specialist', '{}', ${now - 1000}, ${me.id})`);
    }
    const result = await calls(() => api(ctx, me.token, `/v1/dentists/${target.id}/stage-notice`, { body: { stageTitle: 'Endodontics' } }));
    expect(result).toEqual({ calls: 1, status: 429 });
  });
});
