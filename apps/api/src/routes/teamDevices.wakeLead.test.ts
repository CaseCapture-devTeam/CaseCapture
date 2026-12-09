import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { accountBoxFor, accountLock, addByName, boxOf, call, deviceId, pubKey, putAccount, putBoxes, putDevice, registerDevice, startCase } from '../test/teamHelpers.js';
import { fakeLine } from '../test/fakeLine.js';

/**
 * A colleague who was added before any device or account lock was stored: when the lock arrives, the LEAD (whose open app can lock the key for it) is told
 * on the live line, so the case opens at the colleague within seconds instead of at the next slow pulse. Only a `team` part goes out, naming nobody and nothing.
 */

let ctx: TestContext;
let line: ReturnType<typeof fakeLine>;
beforeEach(async () => {
  line = fakeLine();
  ctx = await createTestContext({ simpleCatalogue: true, line: line.namespace, defer: line.defer });
});
afterEach(async () => {
  await ctx.close();
});

describe('a new lock of a colleague wakes the lead of the cases that wait for it', () => {
  it('a new device lock nudges the lead (team part only), once; a plain refresh nudges nobody else', async () => {
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    expect((await addByName(ctx, c, colleague)).status).toBe(201);
    await line.settle();
    line.clear();
    const dev = { deviceId: deviceId(), publicKey: pubKey() };
    expect((await putDevice(ctx, colleague, dev)).status).toBe(200);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual(['team']);
    expect(line.partsFor(colleague.id)).toEqual(['team']);
    // nothing about the patient or the colleague travels in what the lead gets
    for (const n of line.nudges) expect(Object.keys(JSON.parse(n.body)).sort()).toEqual(['at', 'part']);
    line.clear();
    expect((await putDevice(ctx, colleague, dev)).status).toBe(200);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual([]);
  });

  it('a new account lock wakes the lead as well', async () => {
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    await addByName(ctx, c, colleague);
    await line.settle();
    line.clear();
    const lock = accountLock();
    expect((await putAccount(ctx, colleague, lock)).status).toBe(200);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual(['team']);
    line.clear();
    expect((await putAccount(ctx, colleague, accountLock({ publicKey: lock.publicKey }))).status).toBe(200);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual([]);
  });

  it('a lead is not woken for a case where the colleague already has a box for that device, nor for a case that is not theirs', async () => {
    const c = await startCase(ctx);
    const other = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    const dev = await registerDevice(ctx, colleague);
    // already has a box for this device in c; is not in `other` at all
    expect((await addByName(ctx, c, colleague, { boxes: [{ userId: colleague.id, deviceId: dev.deviceId, box: boxOf() }] })).status).toBe(201);
    await line.settle();
    line.clear();
    // the same device comes back with a NEW key: its box is deleted, so now the lead of c is needed
    expect((await putDevice(ctx, colleague, { deviceId: dev.deviceId, publicKey: pubKey() })).status).toBe(200);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual(['team']);
    expect(line.partsFor(other.lead.id)).toEqual([]);
    // a second, new device: c has no box for it either
    line.clear();
    await registerDevice(ctx, colleague);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual(['team']);
    expect(line.partsFor(other.lead.id)).toEqual([]);
    // the account box exists: a lock with the same key wakes nobody; the lead stores the account box, then a new device (not account) is the only thing asked for
    const lock = await putAccount(ctx, colleague, accountLock());
    expect(lock.status).toBe(200);
    expect((await putBoxes(ctx, c.lead, c.id, [accountBoxFor(colleague.id)])).status).toBe(200);
    await line.settle();
    line.clear();
    expect((await putAccount(ctx, colleague, accountLock())).status).toBe(200); // a new key: the account box goes, the lead is needed again
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual(['team']);
  });

  it('the lead who registers a device wakes nobody else, and a member who was removed wakes nobody', async () => {
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    await addByName(ctx, c, colleague);
    await line.settle();
    line.clear();
    await registerDevice(ctx, c.lead);
    await line.settle();
    expect(line.partsFor(colleague.id)).toEqual([]);
    const gone = await makeUser(ctx, 'user');
    await addByName(ctx, c, gone);
    expect((await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${gone.id}`)).status).toBe(200);
    await line.settle();
    line.clear();
    await registerDevice(ctx, gone);
    await line.settle();
    expect(line.partsFor(c.lead.id)).toEqual([]);
  });
});
