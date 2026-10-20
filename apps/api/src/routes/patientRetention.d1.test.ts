import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';
import { call } from '../test/teamHelpers.js';
import { fakePushService, makePhone } from '../test/pushHelpers.js';
import { answerBox, giveAccountKey, makePage, newPageId, publicCall } from '../test/patientRetentionHelpers.js';

/**
 * What the routes of the patient page that brings patients back cost in Cloudflare D1 calls (the free plan allows about 50 per request, a whole `batch` counts as ONE).
 * In the steady state every route is ONE call: the answer's insert, trims, caps and the dentist's phones are one batch; a phone is saved in one batch; notify claims the week and reads the
 * phones in one batch (the sends and their housekeeping come after the answer is decided and cost nothing when every send works).
 */
const meter: D1Meter = { calls: 0 };

async function counted(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

async function setup() {
  const tasks: Promise<unknown>[] = [];
  const service = fakePushService();
  const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter, fetch: service.fetch, defer: (t) => tasks.push(t) });
  const owner = await makeUser(ctx, 'user');
  await giveAccountKey(ctx, owner);
  const page = await makePage(ctx, owner);
  return { ctx, owner, page, service, settle: async () => void (await Promise.all(tasks.splice(0))) };
}

describe('what the patient-retention routes cost, in Cloudflare D1 calls', () => {
  it('owner-key is 1 call (also for a dead page or a dentist without a key), a bad page id is 0', async () => {
    const { ctx, page } = await setup();
    expect(await counted(() => publicCall(ctx, 'GET', `/v1/public/patient-page/${page}/owner-key`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'GET', `/v1/public/patient-page/${newPageId()}/owner-key`))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => publicCall(ctx, 'GET', '/v1/public/patient-page/nope/owner-key'))).toEqual({ calls: 0, status: 404 });
    await ctx.close();
  });

  it('an answer is 1 call whatever happens (stored, refused for the day, dead page), with the dentist\'s phones read in the same batch; a malformed one is 0', async () => {
    const { ctx, owner, page, settle } = await setup();
    const phone = await makePhone();
    expect((await call(ctx, owner.token, 'PUT', '/v1/me/push', phone.body)).status).toBe(200);
    // The server's push key is read once per isolate by the first send (a cold isolate pays 1-3 calls AFTER the answer); warm it so this is the steady state.
    await publicCall(ctx, 'GET', '/v1/public/push-key');
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox() }))).toEqual({ calls: 1, status: 200 });
    await settle();
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox(), urgent: true }, '198.51.100.2'))).toEqual({ calls: 1, status: 200 });
    await settle();
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${newPageId()}/answer`, { box: answerBox() }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: 'nope' }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => publicCall(ctx, 'POST', '/v1/public/patient-page/nope/answer', { box: answerBox() }))).toEqual({ calls: 0, status: 404 });
    await ctx.close();
  });

  it('a daily-limit refusal is 1 call too', async () => {
    const { ctx, page } = await setup();
    for (let i = 0; i < 30; i++) await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox() }, `198.51.100.${i + 1}`);
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox() }, '198.51.100.99'))).toEqual({ calls: 1, status: 429 });
    await ctx.close();
  });

  it('the push key is 3 calls the first time ever and none afterwards; saving and forgetting a phone are 1 call each, validation 0', async () => {
    const { ctx, page } = await setup();
    const phone = await makePhone();
    expect(await counted(() => publicCall(ctx, 'GET', '/v1/public/push-key'))).toEqual({ calls: 3, status: 200 });
    expect(await counted(() => publicCall(ctx, 'GET', '/v1/public/push-key'))).toEqual({ calls: 0, status: 200 });
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, phone.body))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, phone.body))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${newPageId()}/push`, phone.body))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, { ...phone.body, endpoint: 'http://push.example.net/x' }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => publicCall(ctx, 'DELETE', `/v1/public/patient-page/${page}/push`, { endpoint: phone.endpoint }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'DELETE', `/v1/public/patient-page/${page}/push`, { endpoint: phone.endpoint }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => publicCall(ctx, 'DELETE', `/v1/public/patient-page/${page}/push`, {}))).toEqual({ calls: 0, status: 422 });
    await ctx.close();
  });

  it('the dentist\'s list and handled marks are 1 call each', async () => {
    const { ctx, owner, page } = await setup();
    await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/answer`, { box: answerBox() });
    expect(await counted(() => api(ctx, owner.token, '/v1/patient-answers'))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => api(ctx, owner.token, '/v1/patient-answers/handled', { body: { ids: ['0'.repeat(36)], handled: true } }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => api(ctx, owner.token, '/v1/patient-answers/handled', { body: { ids: [], handled: true } }))).toEqual({ calls: 0, status: 422 });
    await ctx.close();
  });

  it('notify is 1 call when there is nobody, when the week is used and for a dead page; with phones and working sends it is 1 call too (the sends cost none)', async () => {
    const { ctx, owner, page } = await setup();
    const stranger = await makeUser(ctx, 'user');
    expect(await counted(() => api(ctx, owner.token, `/v1/patient-pages/${page}/notify`, { method: 'POST' }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => api(ctx, stranger.token, `/v1/patient-pages/${page}/notify`, { method: 'POST' }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => api(ctx, owner.token, '/v1/patient-pages/nope/notify', { method: 'POST' }))).toEqual({ calls: 0, status: 404 });
    // Warm the server's push key (3 calls once per isolate) so the count below is the steady state.
    await publicCall(ctx, 'GET', '/v1/public/push-key');
    for (const lang of ['en', 'ar'] as const) await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, (await makePhone(lang)).body);
    expect(await counted(() => api(ctx, owner.token, `/v1/patient-pages/${page}/notify`, { method: 'POST' }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => api(ctx, owner.token, `/v1/patient-pages/${page}/notify`, { method: 'POST' }))).toEqual({ calls: 1, status: 429 });
    await ctx.close();
  });

  it('stopping a page is still 1 call', async () => {
    const { ctx, owner, page } = await setup();
    expect(await counted(() => api(ctx, owner.token, `/v1/patient-pages/${page}`, { method: 'DELETE' }))).toEqual({ calls: 1, status: 200 });
    await ctx.close();
  });
});
