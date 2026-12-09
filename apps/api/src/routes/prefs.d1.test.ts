import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` counts as ONE call. The preference endpoints are hit by every
 * device at start, on reconnect and on return to the foreground, so what they cost is pinned here through a fake D1 that counts calls
 * (the logins are checked from the token, with no database call).
 */
const meter: D1Meter = { calls: 0 };

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the account-mirror endpoints cost, in Cloudflare D1 calls', () => {
  it('GET /v1/me/prefs is 1 call, empty or full', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/me/prefs'))).toEqual({ calls: 1, status: 200 });
    await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'doctor', value: 'Dr A' }] } });
    expect(await calls(() => api(ctx, u.token, '/v1/me/prefs'))).toEqual({ calls: 1, status: 200 });
  });

  it('PUT /v1/me/prefs is 1 call for one change and for twenty, a win and a loss', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    const one = [{ key: 'doctor', value: 'Dr A' }];
    expect(await calls(() => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: one } }))).toEqual({ calls: 1, status: 200 });
    const loser = [{ key: 'doctor', value: 'Dr B', agoMs: 3_600_000 }];
    expect(await calls(() => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: loser } }))).toEqual({ calls: 1, status: 200 });
    const many = [
      { key: 'doctor', value: 'Dr C' },
      { key: 'clinic', value: 'Clinic' },
      { key: 'defaultSpecialty', value: null },
      { key: 'defaultFormats', value: ['pdf'] },
      { key: 'recentSpecialties', value: [] },
      { key: 'onboarded', value: true },
      { key: 'driveSaveExports', value: true },
      { key: 'driveExportFormats', value: ['pdf', 'html'] },
      { key: 'driveSyncMode', value: 'faster' },
      { key: 'lang', value: 'ar' },
      { key: 'toothNumbering', value: 'FDI' },
    ];
    expect(await calls(() => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: many } }))).toEqual({ calls: 1, status: 200 });
  });

  it('the Drive hint is 1 call to set and 1 to clear, and GET /v1/me stays 1 call', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    expect(await calls(() => api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co' } }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, u.token, '/v1/me/drive', { method: 'DELETE' }))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => api(ctx, u.token, '/v1/me'))).toEqual({ calls: 1, status: 200 });
  });

  it('the logo upload is one database call (read the old one, write, read back) and the download is one', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    const bytes = new Uint8Array(40);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(bytes.buffer).setUint32(16, 100);
    new DataView(bytes.buffer).setUint32(20, 100);
    meter.calls = 0;
    const put = await ctx.app.request('/v1/me/logo', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'image/png' }, body: bytes });
    expect({ calls: meter.calls, status: put.status }).toEqual({ calls: 1, status: 200 });
    meter.calls = 0;
    const get = await ctx.app.request('/v1/me/logo', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
    expect({ calls: meter.calls, status: get.status }).toEqual({ calls: 1, status: 200 });
  });
});
