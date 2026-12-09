import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { caseFingerprints, walletLedger } from '../db/schema.js';
import { createTestContext } from '../test/helpers.js';
import { api, json, makeUser, submitPlanRequest } from '../test/adminHelpers.js';
import { createNotification } from './notifications.js';
import { getPulse } from './pulse.js';
import { syncBalanceStmt } from './quota.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request (a whole `batch` counts as ONE), and every open app asks the pulse every ~20 seconds,
 * so what it costs is pinned here through a fake D1 that counts calls (the login is checked from the token, with no database call).
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the live endpoints cost, in Cloudflare D1 calls', () => {
  it('GET /v1/me/pulse is exactly 1 call, for an empty account and for a busy one', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/me/pulse'))).toEqual({ calls: 1, status: 200 });

    // a busy account: preferences, a library, a notification, a wallet movement, cases, a support message, a pending request
    await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'doctor', value: 'Dr A' }, { key: 'theme', value: 'dark' }] } });
    await api(ctx, u.token, '/v1/me/library', { method: 'PUT', body: { v: 1, templates: [], learned: [], pairs: [], corrections: [] } });
    await createNotification(ctx.db, u.id, 'level_reached', { level: 'silver' }, ctx.now());
    await ctx.db.insert(walletLedger).values({ userId: u.id, kind: 'topup', amount: 5000, createdAt: new Date(ctx.now()) });
    await syncBalanceStmt(ctx.db, u.id);
    await ctx.db.insert(caseFingerprints).values({ userId: u.id, caseUuid: randomUUID() });
    await api(ctx, u.token, '/v1/support/messages', { body: { body: 'Hello', clientId: randomUUID() } });
    await submitPlanRequest(ctx, u.token, 'monthly');
    await api(ctx, u.token, '/v1/me/drive-beat', { method: 'POST' });
    ctx.advance(61_000);
    expect(await calls(() => api(ctx, u.token, '/v1/me/pulse'))).toEqual({ calls: 1, status: 200 });
  });

  it('POST /v1/me/drive-beat is exactly 1 call, the first time and the next (the write and the read-back are one batch)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/me/drive-beat', { method: 'POST' }))).toEqual({ calls: 1, status: 200 });
    ctx.advance(1000);
    expect(await calls(() => api(ctx, u.token, '/v1/me/drive-beat', { method: 'POST' }))).toEqual({ calls: 1, status: 200 });
    // a notice that names cases, a library flag and the sending device is still ONE call (the names only travel to the open lines; nothing else is written or read)
    ctx.advance(1000);
    const named = await calls(() =>
      ctx.app.request('/v1/me/drive-beat', {
        method: 'POST',
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ cases: [{ code: randomUUID(), at: 5 }, { code: randomUUID(), at: 6 }], library: true, from: 'abcdef123456' }),
      }),
    );
    expect(named).toEqual({ calls: 1, status: 200 });
    // and the pulse that carries its time is still one call
    ctx.advance(61_000);
    expect(await calls(() => api(ctx, u.token, '/v1/me/pulse'))).toEqual({ calls: 1, status: 200 });
  });

  it('gives the same answer on D1 as on libsql (text fingerprints, counts as numbers)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'doctor', value: 'Dr A' }] } });
    await createNotification(ctx.db, u.id, 'level_reached', { level: 'silver' }, ctx.now());
    await ctx.db.insert(caseFingerprints).values({ userId: u.id, caseUuid: randomUUID() });
    ctx.advance(61_000);
    const viaD1 = await json(await api(ctx, u.token, '/v1/me/pulse'));
    const viaLibsql = await getPulse(ctx.db, u.id, ctx.now(), ctx.config.BUILD_ID);
    expect(viaD1).toEqual(viaLibsql);
    expect(viaD1.casesElsewhere).toBe(1);
    expect(viaD1.bell).toMatch(/^1:\d+:1$/);
  });

  it('the library: saving is 1 call, reading is 1 call, and the preferences answer that shows its fingerprint stays 1 call', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    const body = JSON.stringify({ v: 1, templates: [], learned: [], pairs: [], corrections: [] });
    const send = () => ctx.app.request('/v1/me/library', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body });
    expect(await calls(send)).toEqual({ calls: 1, status: 200 });
    ctx.advance(1000);
    expect(await calls(send)).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => ctx.app.request('/v1/me/library', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, u.token, '/v1/me/prefs'))).toEqual({ calls: 1, status: 200 });
  });

  it('GET /v1/support/summary is 1 call (it shares its queries with the pulse)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/support/summary'))).toEqual({ calls: 1, status: 200 });
  });
});
