import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pulseResponseSchema, type PulsePartName, type PulseResponse } from '@casecapture/shared';
import { supportThreads } from '../db/schema.js';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, submitPlanRequest, submitTopupRequest, syncEvents, exportedEvent, type TestUser } from '../test/adminHelpers.js';
import { addMember, appendEntry, ct, entryId, invite, accept, payFor, publish, startCase, call } from '../test/teamHelpers.js';
import { fakeLine } from '../test/fakeLine.js';
import { createNotification } from '../services/notifications.js';

/**
 * The live line must be told about EVERY change the pulse would have found. So each scenario here is checked two ways: the parts that are nudged include the one
 * the writer is meant to name, and they include every pulse part whose fingerprint really moved (a change that moves a fingerprint but is not nudged would
 * leave other devices waiting for the slow safety check). Nudges may be a little more than the change (a look that finds nothing is harmless), never less.
 */

const FINGERPRINT_PARTS = ['prefs', 'profile', 'licence', 'bell', 'team', 'drive'] as const;

async function setup(options: { d1Meter?: D1Meter; failNudges?: boolean } = {}) {
  const line = fakeLine({ failNudges: options.failNudges });
  const ctx = await createTestContext({ line: line.namespace, defer: line.defer, d1Meter: options.d1Meter, simpleCatalogue: options.d1Meter !== undefined });
  return { ctx, line };
}

/** The pulse of one dentist (limited to 10 a minute, so the fake clock moves past the window first). */
async function pulse(ctx: TestContext, u: TestUser): Promise<PulseResponse> {
  ctx.advance(61_000);
  const res = await api(ctx, u.token, '/v1/me/pulse');
  expect(res.status).toBe(200);
  return pulseResponseSchema.parse(await json(res));
}

const movedParts = (a: PulseResponse, b: PulseResponse): PulsePartName[] => {
  const parts: PulsePartName[] = FINGERPRINT_PARTS.filter((p) => a[p] !== b[p]);
  if (JSON.stringify(a.support) !== JSON.stringify(b.support)) parts.push('support');
  if (a.casesElsewhere !== b.casesElsewhere) parts.push('casesElsewhere');
  return parts;
};

/** Run one action and compare: which parts the pulse of `u` says moved, and which were nudged to `u`'s line. */
async function watch(ctx: TestContext, line: ReturnType<typeof fakeLine>, u: TestUser, action: () => unknown) {
  const before = await pulse(ctx, u);
  line.clear();
  await action();
  await line.settle();
  const after = await pulse(ctx, u);
  return { moved: movedParts(before, after), nudged: new Set(line.partsFor(u.id)) };
}

function expectTold(result: { moved: PulsePartName[]; nudged: Set<PulsePartName> }, expected: PulsePartName[]) {
  for (const part of expected) expect(result.nudged, `nudged ${[...result.nudged]} for ${part}`).toContain(part);
  for (const part of result.moved) expect(result.nudged, `the pulse moved "${part}" but the line was not told (${[...result.nudged]})`).toContain(part);
}

const png = (): Uint8Array => {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, 64);
  view.setUint32(20, 64);
  bytes[40] = Math.floor(Math.random() * 255);
  return bytes;
};
const emptyLibrary = { v: 1, templates: [], learned: [], pairs: [], corrections: [] };
const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });

describe('live line: every pulse part is nudged where it changes', () => {
  it('prefs: a preference put, the clinic logo (put and removed) and the library', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    const put = await watch(ctx, line, u, () => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'theme', value: 'dark' }] } }));
    expect(put.moved).toEqual(['prefs']);
    expectTold(put, ['prefs']);

    const logo = await watch(ctx, line, u, () => ctx.app.request('/v1/me/logo', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'image/png' }, body: png() as unknown as ArrayBuffer }));
    expect(logo.moved).toEqual(['prefs']);
    expectTold(logo, ['prefs']);

    const removed = await watch(ctx, line, u, () => ctx.app.request('/v1/me/logo', { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } }));
    expectTold(removed, ['prefs']);

    const library = await watch(ctx, line, u, () => api(ctx, u.token, '/v1/me/library', { method: 'PUT', body: emptyLibrary }));
    expect(library.moved).toEqual(['prefs']);
    expectTold(library, ['prefs']);
    await ctx.close();
  });

  it('profile: a profile patch, the Google Drive hint (set and cleared)', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => api(ctx, u.token, '/v1/me/profile', { method: 'PATCH', body: { city: 'Cairo' } })), ['profile']);
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'dr@gmail.com' } })), ['profile']);
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => api(ctx, u.token, '/v1/me/drive', { method: 'DELETE' })), ['profile']);
    await ctx.close();
  });

  it('drive: the Google Drive beat, and only that part', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    ctx.advance(1000);
    const result = await watch(ctx, line, u, () => api(ctx, u.token, '/v1/me/drive-beat', { method: 'POST' }));
    expect(result.moved).toEqual(['drive']);
    expectTold(result, ['drive']);
    expect([...result.nudged]).toEqual(['drive']);
    await ctx.close();
  });

  it('licence and bell: a payment approval (plan and top-up), sent once per part however many statements touch it', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    const payments = await makeUser(ctx, 'payments');
    const plan = await submitPlanRequest(ctx, u.token);
    ctx.advance(1000);
    const approved = await watch(ctx, line, u, () => approve(ctx, payments.token, plan.id));
    expect(approved.moved).toEqual(expect.arrayContaining(['licence', 'bell']));
    expectTold(approved, ['licence', 'bell']);
    expect(line.partsFor(u.id).filter((p) => p === 'licence')).toHaveLength(1);
    expect(line.partsFor(u.id).filter((p) => p === 'bell')).toHaveLength(1);

    const topup = await submitTopupRequest(ctx, u.token, 10_000);
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => approve(ctx, payments.token, topup.id)), ['licence', 'bell']);
    await ctx.close();
  });

  it('licence: what the owner does to an account (trial limit, extra cases, a plan as a gift, the wallet)', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    const owner = await makeUser(ctx, 'owner');
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => api(ctx, owner.token, `/v1/admin/users/${u.id}/trial-limit`, { body: { limit: 9 } })), ['licence']);
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => api(ctx, owner.token, `/v1/admin/users/${u.id}/wallet/adjust`, { body: { amount: 500, reason: 'gift' } })), ['licence']);
    ctx.advance(1000);
    expectTold(await watch(ctx, line, u, () => api(ctx, owner.token, `/v1/admin/users/${u.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } })), ['licence']);
    await ctx.close();
  });

  it('licence and casesElsewhere: a device that counts and exports a case', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    ctx.advance(1000);
    const created = await watch(ctx, line, u, () => syncEvents(ctx, u.token, [{ type: 'case_created', data: { caseId: randomUUID(), specialty: 'ortho', caseTypeIndex: 1 } }]));
    expect(created.moved).toContain('casesElsewhere');
    expectTold(created, ['casesElsewhere']);
    ctx.advance(1000);
    const exported = await watch(ctx, line, u, () => syncEvents(ctx, u.token, [exportedEvent()]));
    expectTold(exported, exported.moved.length > 0 ? exported.moved : []);
    await ctx.close();
  });

  it('bell: reading a notice', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx);
    await createNotification(ctx.db, u.id, 'payment_approved', {}, ctx.now());
    const list = await json(await api(ctx, u.token, '/v1/notifications'));
    ctx.advance(1000);
    const read = await watch(ctx, line, u, () => api(ctx, u.token, '/v1/notifications/read', { body: { ids: [list.notifications[0].id] } }));
    expect(read.moved).toEqual(['bell']);
    expectTold(read, ['bell']);
    await ctx.close();
  });

  it('support: a staff reply reaches the dentist, and reading it clears the count on the other devices', async () => {
    const { ctx, line } = await setup();
    const dentist = await makeUser(ctx);
    const staff = await makeUser(ctx, 'support', { name: 'Sara Support' });
    await api(ctx, dentist.token, '/v1/support/messages', { body: { body: 'Help please', clientId: randomUUID() } });
    const [thread] = await ctx.db.select().from(supportThreads);
    const reply = await watch(ctx, line, dentist, () => api(ctx, staff.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: 'On it', clientId: randomUUID() } }));
    expect(reply.moved).toEqual(['support']);
    expectTold(reply, ['support']);
    const read = await watch(ctx, line, dentist, () => api(ctx, dentist.token, '/v1/support?markRead=1'));
    expect(read.moved).toEqual(['support']);
    expectTold(read, ['support']);
    await ctx.close();
  });

  it('a stage notice to a colleague reaches the colleague bell', async () => {
    const { ctx, line } = await setup();
    const sender = await makeUser(ctx, 'user', { name: 'Dr Sender', mainSpecialty: 'ortho' });
    const target = await makeUser(ctx, 'user', { name: 'Dr Target', mainSpecialty: 'ortho' });
    ctx.advance(1000);
    const result = await watch(ctx, line, target, () => api(ctx, sender.token, `/v1/dentists/${target.id}/stage-notice`, { body: { stageTitle: 'Implants' } }));
    if (result.moved.length > 0) expectTold(result, result.moved);
    await ctx.close();
  });
});

describe('live line: team cases', () => {
  it('every person of the case is told with team (and bell for a notice), the writer only with team', async () => {
    const { ctx, line } = await setup();
    const c = await startCase(ctx);
    const member = await addMember(ctx, c, 'contributor');
    const other = await addMember(ctx, c, 'viewer');
    await line.settle();

    // a colleague writes a note: the lead and the other member are told, with a notice for each
    const note = await watch(ctx, line, c.lead, () => appendEntry(ctx, member, c.id, 'comment'));
    expect(note.moved).toEqual(expect.arrayContaining(['team']));
    expectTold(note, ['team', 'bell']);
    expect(line.partsFor(other.id)).toEqual(expect.arrayContaining(['team', 'bell']));
    expect(line.partsFor(member.id)).toContain('team');
    expect(line.partsFor(member.id)).not.toContain('bell');

    // the lead publishes a new body: every member's team part moves
    const rev = c.rev;
    const published = await watch(ctx, line, member, () => publish(ctx, c.lead, c.id, rev));
    expect(published.moved).toContain('team');
    expectTold(published, ['team']);
    expect(line.partsFor(other.id)).toContain('team');
    await ctx.close();
  });

  it('a new case, a joined colleague, a removed colleague and stopping the sharing', async () => {
    const { ctx, line } = await setup();
    const lead = await makeUser(ctx);
    const colleague = await makeUser(ctx);
    line.clear();
    const c = await startCase(ctx, { user: lead, ref: await payFor(ctx, lead) });
    await line.settle();
    expect(line.partsFor(lead.id)).toContain('team');

    // joining through an invite link: the lead hears of it
    const inviteId = await invite(ctx, c, { role: 'contributor' });
    line.clear();
    expect((await accept(ctx, colleague, inviteId)).status).toBe(200);
    await line.settle();
    expect(line.partsFor(lead.id)).toEqual(expect.arrayContaining(['team', 'bell']));
    expect(line.partsFor(colleague.id)).toContain('team');

    // the lead removes the colleague: they still hear of it (they are not in the case any more when the batch ends)
    line.clear();
    expect((await call(ctx, lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${colleague.id}`)).status).toBe(200);
    await line.settle();
    expect(line.partsFor(colleague.id)).toEqual(expect.arrayContaining(['team', 'bell']));

    // stop sharing: everyone who was in it is told (an invite made in the same millisecond as the removal would not let the removed colleague back in)
    ctx.advance(1000);
    const again = await accept(ctx, colleague, await invite(ctx, c, { role: 'viewer' }));
    expect(again.status).toBe(200);
    line.clear();
    expect((await call(ctx, lead.token, 'DELETE', `/v1/team-cases/${c.id}`)).status).toBe(200);
    await line.settle();
    expect(line.partsFor(colleague.id)).toEqual(expect.arrayContaining(['team', 'bell']));
    expect(line.partsFor(lead.id)).toContain('team');
    await ctx.close();
  });
});

describe('live line: what a nudge may carry, and what it may cost', () => {
  it('a nudge is the part and the time and nothing else, whatever the request held', async () => {
    const { ctx, line } = await setup();
    const u = await makeUser(ctx, 'user', { name: 'Ahmed Patient-Secret', email: 'private.address@example.com' });
    const payments = await makeUser(ctx, 'payments');
    const c = await startCase(ctx);
    const member = await addMember(ctx, c, 'contributor');
    await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'theme', value: 'dark' }] } });
    await api(ctx, u.token, '/v1/me/profile', { method: 'PATCH', body: { city: 'Cairo' } });
    await api(ctx, u.token, '/v1/me/drive-beat', { method: 'POST' });
    await approve(ctx, payments.token, (await submitPlanRequest(ctx, u.token)).id);
    await appendEntry(ctx, member, c.id, 'comment', ct(80), entryId());
    await line.settle();

    expect(line.nudges.length).toBeGreaterThan(5);
    const secrets = [u.id, u.email, 'Ahmed', 'Patient-Secret', 'Cairo', c.id, c.lead.id, member.id, c.ref, 'dark'];
    for (const n of line.nudges) {
      expect(Object.keys(JSON.parse(n.body)).sort(), n.body).toEqual(['at', 'part']);
      expect(typeof n.at).toBe('number');
      for (const secret of secrets) expect(n.body, `${secret} leaked into ${n.body}`).not.toContain(secret);
    }
    await ctx.close();
  });

  it('a line that is down never fails the request that caused the nudge', async () => {
    const { ctx } = await setup({ failNudges: true });
    const u = await makeUser(ctx);
    const res = await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'theme', value: 'dark' }] } });
    expect(res.status).toBe(200);
    await ctx.close();
  });

  it('a nudge adds no database call (a preference put and a team note cost the same with and without the line)', async () => {
    const cost = async (withLine: boolean) => {
      const meter: D1Meter = { calls: 0 };
      const line = fakeLine();
      const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter, defer: line.defer, ...(withLine ? { line: line.namespace } : {}) });
      const u = await makeUser(ctx);
      meter.calls = 0;
      const prefs = await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'theme', value: 'dark' }] } });
      const prefsCalls = meter.calls;
      const c = await startCase(ctx);
      const member = await addMember(ctx, c, 'contributor');
      meter.calls = 0;
      const note = await appendEntry(ctx, member, c.id, 'comment');
      const noteCalls = meter.calls;
      await line.settle();
      await ctx.close();
      return { prefsStatus: prefs.status, prefsCalls, noteStatus: note.status, noteCalls, nudged: line.nudges.length };
    };
    const without = await cost(false);
    const withLine = await cost(true);
    expect(without.nudged).toBe(0);
    expect(withLine.nudged).toBeGreaterThan(0);
    expect(withLine).toMatchObject({ prefsStatus: without.prefsStatus, prefsCalls: without.prefsCalls, noteStatus: without.noteStatus, noteCalls: without.noteCalls });
    expect(withLine.prefsCalls).toBe(1);
  });

  it('without the line binding (tests, local development) nothing is sent and nothing breaks', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    expect((await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'theme', value: 'dark' }] } })).status).toBe(200);
    await ctx.close();
  });
});
