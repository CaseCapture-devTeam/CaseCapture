import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { PASSWORD, api, json, makeUser } from '../test/adminHelpers.js';
import { ACCOUNT, DAY, accept, accountBoxFor, accountLock, addByName, appendEntry, asDevice, boxOf, call, ct, ctBytes, deviceId, entryId, invite, makeLead, payFor, pubKey, putBoxes, putDevice, registerDevice, startCase, uploadBlob } from '../test/teamHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request (a whole `batch` counts as ONE). Every team-case route is pinned here through a fake D1
 * that counts calls (logins are checked from the token, with no database call; the file store is KV, not D1): ONE call each, refusals included, and
 * the list is the only route that may make a second one, and only when the batch saw queued file keys.
 */
const meter: D1Meter = { calls: 0 };

async function counted(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}
const ctxD1 = () => createTestContext({ simpleCatalogue: true, d1Meter: meter });

describe('what the team-case endpoints cost, in Cloudflare D1 calls', () => {
  it('create is 1 call, and so is every refusal (402, 409, 429, 422 costs 0)', async () => {
    const ctx = await ctxD1();
    const lead = await makeLead(ctx);
    expect(await counted(() => call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: lead.ref }))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: lead.ref }))).toEqual({ calls: 1, status: 409 });
    expect(await counted(() => call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: randomUUID() }))).toEqual({ calls: 1, status: 402 });
    expect(await counted(() => call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: 'nope' }))).toEqual({ calls: 0, status: 422 });
    // an expired case is purged inside the same call
    ctx.advance(181 * DAY);
    expect(await counted(async () => call(ctx, lead.user.token, 'POST', '/v1/team-cases', { chargeFor: await payFor(ctx, lead.user) }))).toEqual({ calls: 1, status: 201 });
  });

  it('list is 1 call, also when it purges my expired cases; 2 only when it saw queued keys and drained them', async () => {
    const ctx = await ctxD1();
    const lead = await makeLead(ctx);
    expect(await counted(() => call(ctx, lead.user.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
    const c = await startCase(ctx, lead);
    await uploadBlob(ctx, lead.user, c.id);
    expect(await counted(() => call(ctx, lead.user.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
    ctx.advance(181 * DAY);
    // the purge queues two keys and the same batch reports trash: the drain is the second call
    expect(await counted(() => call(ctx, lead.user.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 2, status: 200 });
    expect(ctx.storage.files.size).toBe(0);
    expect(await counted(() => call(ctx, lead.user.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
  });

  it('open is 1 call (lead, member, refused), the body is 1 (200, 304, 404), a photo download is 1', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const member = await makeUser(ctx, 'user');
    await accept(ctx, member, await invite(ctx, c, { role: 'viewer' }));
    const { id: blobId } = await json(await uploadBlob(ctx, c.lead, c.id));
    const stranger = await makeUser(ctx, 'user');
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, member.token, 'GET', `/v1/team-cases/${c.id}?after=3`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, stranger.token, 'GET', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, stranger.token, 'GET', '/v1/team-cases/short'))).toEqual({ calls: 0, status: 404 });
    expect(await counted(() => call(ctx, member.token, 'GET', `/v1/team-cases/${c.id}/body`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, member.token, 'GET', `/v1/team-cases/${c.id}/body`, undefined, { 'If-None-Match': '"1"' }))).toEqual({ calls: 1, status: 304 });
    expect(await counted(() => call(ctx, stranger.token, 'GET', `/v1/team-cases/${c.id}/body`))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, member.token, 'GET', `/v1/team-cases/${c.id}/blobs/${blobId}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, stranger.token, 'GET', `/v1/team-cases/${c.id}/blobs/${blobId}`))).toEqual({ calls: 1, status: 404 });
  });

  it('publish is 1 call: 200, 412, 428 (0), 404', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const put = (user: { token: string }, rev: number, id = c.id) => call(ctx, user.token, 'PUT', `/v1/team-cases/${id}/body`, ctBytes(50), { 'If-Match': `"${rev}"` });
    expect(await counted(() => put(c.lead, 1))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => put(c.lead, 1))).toEqual({ calls: 1, status: 412 });
    expect(await counted(() => call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(50)))).toEqual({ calls: 0, status: 428 });
    expect(await counted(async () => put(await makeUser(ctx, 'user'), 2))).toEqual({ calls: 1, status: 404 });
    expect(ctx.storage.files.size).toBe(1);
  });

  it('patch, stop (twice) and delete-photos are 1 call each', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const member = await makeUser(ctx, 'user');
    await accept(ctx, member, await invite(ctx, c));
    const { id: blobId } = await json(await uploadBlob(ctx, c.lead, c.id));
    expect(await counted(() => call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: false }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, member.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: false }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: [blobId] }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, member.token, 'POST', `/v1/team-cases/${c.id}/blobs/delete`, { ids: [blobId] }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
  });

  it('a photo upload is 1 call, refused ones too (viewer, cap, stranger)', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const viewer = await makeUser(ctx, 'user');
    await accept(ctx, viewer, await invite(ctx, c, { role: 'viewer' }));
    expect(await counted(() => uploadBlob(ctx, c.lead, c.id))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => uploadBlob(ctx, viewer, c.id))).toEqual({ calls: 1, status: 403 });
    expect(await counted(async () => uploadBlob(ctx, await makeUser(ctx, 'user'), c.id))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/blobs`, new Uint8Array(0)))).toEqual({ calls: 0, status: 422 });
    expect(ctx.storage.files.size).toBe(2);
  });

  it('an entry is 1 call: 201, duplicate 200, 403 (viewer, wrong kind), 404; the notice fan-out costs nothing extra', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const member = await makeUser(ctx, 'user');
    await accept(ctx, member, await invite(ctx, c, { role: 'contributor' }));
    const viewer = await makeUser(ctx, 'user');
    await accept(ctx, viewer, await invite(ctx, c, { role: 'viewer' }));
    const eid = entryId();
    expect(await counted(() => appendEntry(ctx, member, c.id, 'comment', ct(), eid))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => appendEntry(ctx, member, c.id, 'comment', ct(), eid))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => appendEntry(ctx, member, c.id, 'decision'))).toEqual({ calls: 1, status: 403 });
    expect(await counted(() => appendEntry(ctx, viewer, c.id, 'comment'))).toEqual({ calls: 1, status: 403 });
    expect(await counted(async () => appendEntry(ctx, await makeUser(ctx, 'user'), c.id, 'comment'))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => appendEntry(ctx, c.lead, c.id, 'decision'))).toEqual({ calls: 1, status: 201 });
    // a colleague's tooth-chart entry is an entry like any other: 1 call; the lead may not write one (403, still 1 call), nor a viewer
    expect(await counted(() => appendEntry(ctx, member, c.id, 'chart'))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => appendEntry(ctx, c.lead, c.id, 'chart'))).toEqual({ calls: 1, status: 403 });
    expect(await counted(() => appendEntry(ctx, viewer, c.id, 'chart'))).toEqual({ calls: 1, status: 403 });
  });

  it('invites: create (also bound), revoke, accept (every outcome) and the public preview are 1 call each', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    const plain = await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer' }));
    expect(plain).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer', forUserId: colleague.id }))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: 'viewer', forUserId: randomUUID() }))).toEqual({ calls: 1, status: 404 });
    const id = await invite(ctx, c);
    expect(await counted(() => call(ctx, null, 'GET', `/v1/public/team-invite/${id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, null, 'GET', '/v1/public/team-invite/AAAAAAAAAAAAAAAA'))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, null, 'GET', '/v1/public/team-invite/bad'))).toEqual({ calls: 0, status: 404 });
    expect(await counted(() => accept(ctx, colleague, id))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => accept(ctx, colleague, id))).toEqual({ calls: 1, status: 200 }); // already
    expect(await counted(async () => accept(ctx, await makeUser(ctx, 'user'), id))).toEqual({ calls: 1, status: 404 }); // used up
    expect(await counted(() => accept(ctx, colleague, 'bad'))).toEqual({ calls: 0, status: 404 });
    const second = await invite(ctx, c);
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/invites/${second}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, colleague.token, 'DELETE', `/v1/team-cases/${c.id}/invites/${second}`))).toEqual({ calls: 1, status: 404 });
  });

  it('members: change a role, remove, leave are 1 call each', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    await accept(ctx, a, await invite(ctx, c));
    await accept(ctx, b, await invite(ctx, c));
    expect(await counted(() => call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${a.id}`, { role: 'viewer', stageGrant: ct(40) }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${a.id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, b.token, 'DELETE', `/v1/team-cases/${c.id}/members/me`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, b.token, 'DELETE', `/v1/team-cases/${c.id}/members/${a.id}`))).toEqual({ calls: 1, status: 404 });
  });

  it('device locks: register, forget and look up devices, add a colleague, store boxes: 1 call each, refusals included', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    const stranger = await makeUser(ctx, 'user');
    const staff = await makeUser(ctx, 'owner');
    const leadDev = deviceId();
    const dev = { deviceId: deviceId(), publicKey: pubKey() };
    const put = (user: { token: string }, body: unknown) => call(ctx, user.token, 'PUT', '/v1/me/team-device', body);
    // devices
    expect(await counted(() => put(c.lead, { deviceId: leadDev, publicKey: pubKey() }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => put(colleague, dev))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => put(colleague, dev))).toEqual({ calls: 1, status: 200 }); // again
    expect(await counted(() => put(colleague, { deviceId: dev.deviceId, publicKey: pubKey() }))).toEqual({ calls: 1, status: 200 }); // a new key for the same device
    expect(await counted(() => put(colleague, { deviceId: 'short', publicKey: pubKey() }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => call(ctx, null, 'PUT', '/v1/me/team-device', dev))).toEqual({ calls: 0, status: 401 });
    for (let i = 0; i < 8; i++) await registerDevice(ctx, stranger);
    expect(await counted(() => putDevice(ctx, stranger))).toEqual({ calls: 1, status: 200 }); // the ninth, which replaces the stalest
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/dentists/${colleague.id}/team-devices`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/dentists/${staff.id}/team-devices`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'GET', '/v1/dentists/not-a-uuid/team-devices'))).toEqual({ calls: 0, status: 200 });
    // add a colleague through an invitation they accept (invite + accept + boxes are three batches)
    const box = { userId: colleague.id, deviceId: dev.deviceId, box: boxOf() };
    expect(await counted(() => addByName(ctx, c, colleague, { boxes: [box] }))).toEqual({ calls: 3, status: 201 });
    expect(await counted(() => addByName(ctx, c, colleague))).toEqual({ calls: 1, status: 409 });
    expect(await counted(() => addByName(ctx, c, staff))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => addByName(ctx, c, stranger, { by: colleague }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/members`, { userId: 'nope', role: 'viewer', boxes: [] }))).toEqual({ calls: 0, status: 404 });
    // boxes
    expect(await counted(() => putBoxes(ctx, c.lead, c.id, [{ ...box, box: boxOf() }]))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putBoxes(ctx, colleague, c.id, [{ ...box, box: boxOf() }]))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putBoxes(ctx, colleague, c.id, [{ userId: c.lead.id, deviceId: leadDev, box: boxOf() }]))).toEqual({ calls: 1, status: 403 });
    expect(await counted(() => putBoxes(ctx, stranger, c.id, [box]))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/boxes`, { boxes: [] }))).toEqual({ calls: 0, status: 422 });
    // the list and the open answer with a device are still one call each (the list also refreshes the device's seen_at)
    ctx.advance(2 * DAY);
    expect(await counted(() => call(ctx, colleague.token, 'GET', '/v1/team-cases', undefined, asDevice(dev)))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, colleague.token, 'GET', `/v1/team-cases/${c.id}`, undefined, asDevice(dev)))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`, undefined, asDevice(leadDev)))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, stranger.token, 'GET', `/v1/team-cases/${c.id}`, undefined, asDevice(dev)))).toEqual({ calls: 1, status: 404 });
    // removing, leaving and forgetting a device
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${colleague.id}`))).toEqual({ calls: 1, status: 200 });
    ctx.advance(1000); // an invitation cannot be accepted in the same millisecond as the removal
    expect(await counted(() => addByName(ctx, c, colleague, { boxes: [box] }))).toEqual({ calls: 3, status: 201 }); // a removed member comes back
    expect(await counted(() => call(ctx, colleague.token, 'DELETE', `/v1/team-cases/${c.id}/members/me`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, colleague.token, 'DELETE', `/v1/me/team-device/${dev.deviceId}`))).toEqual({ calls: 1, status: 204 });
    expect(await counted(() => call(ctx, colleague.token, 'DELETE', `/v1/me/team-device/${dev.deviceId}`))).toEqual({ calls: 1, status: 204 });
    expect(await counted(() => call(ctx, colleague.token, 'DELETE', '/v1/me/team-device/bad'))).toEqual({ calls: 0, status: 422 });
    // the list that purges the lead's expired case is still one call for a request that carries a device
    ctx.advance(181 * DAY);
    expect(await counted(() => call(ctx, c.lead.token, 'GET', '/v1/team-cases', undefined, asDevice(leadDev)))).toEqual({ calls: 2, status: 200 });
  });

  it('the account lock: read, store (new key, same key, refusals), the account box and the password check are 1 call each', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const colleague = await makeUser(ctx, 'user');
    const leadDev = deviceId();
    const lock = accountLock();
    const putLock = (user: { token: string }, body: unknown) => call(ctx, user.token, 'PUT', '/v1/me/team-account', body);
    expect(await counted(() => call(ctx, colleague.token, 'GET', '/v1/me/team-account'))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, null, 'GET', '/v1/me/team-account'))).toEqual({ calls: 0, status: 401 });
    // a first lock, the same key wrapped again, a new key (every one of them also moves the cases of the account) and the refusals
    expect(await counted(() => addByName(ctx, c, colleague))).toEqual({ calls: 2, status: 201 });
    expect(await counted(() => putLock(colleague, lock))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putLock(colleague, accountLock({ publicKey: lock.publicKey })))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putLock(colleague, accountLock()))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putLock(colleague, { ...lock, iterations: 1 }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => putLock(c.lead, accountLock()))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, null, 'PUT', '/v1/me/team-account', lock))).toEqual({ calls: 0, status: 401 });
    // a new device (it moves the cases of the account too) and the reserved id on the device routes
    expect(await counted(() => call(ctx, colleague.token, 'PUT', '/v1/me/team-device', { deviceId: deviceId(), publicKey: pubKey() }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, colleague.token, 'PUT', '/v1/me/team-device', { deviceId: ACCOUNT, publicKey: pubKey() }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => call(ctx, colleague.token, 'DELETE', `/v1/me/team-device/${ACCOUNT}`))).toEqual({ calls: 0, status: 422 });
    // the lock listed first, a box for it stored, the case that carries it, the lead told what is missing
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/dentists/${colleague.id}/team-devices`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`, undefined, asDevice(leadDev)))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putBoxes(ctx, c.lead, c.id, [accountBoxFor(colleague.id)]))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => putBoxes(ctx, colleague, c.id, [accountBoxFor(c.lead.id)]))).toEqual({ calls: 1, status: 403 });
    expect(await counted(() => call(ctx, colleague.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, colleague.token, 'GET', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, colleague.token, 'GET', `/v1/team-cases/${c.id}`, undefined, asDevice(ACCOUNT)))).toEqual({ calls: 1, status: 200 });
    // removing the member takes the account box in the same call
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${colleague.id}`))).toEqual({ calls: 1, status: 200 });
    // the password check
    const check = (user: { token: string } | null, password: string) => call(ctx, user?.token ?? null, 'POST', '/v1/me/password-check', { password });
    expect(await counted(() => check(colleague, PASSWORD))).toEqual({ calls: 1, status: 204 });
    expect(await counted(() => check(colleague, 'not-the-password'))).toEqual({ calls: 1, status: 401 });
    expect(await counted(() => check(colleague, ''))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => check(null, PASSWORD))).toEqual({ calls: 0, status: 401 });
  });

  it('the pulse is still 1 call with team cases (as lead and as member), and its team fingerprint moves with every kind of change', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const member = await makeUser(ctx, 'user');
    await accept(ctx, member, await invite(ctx, c));
    const pulse = async (u: { token: string }) => (await json(await api(ctx, u.token, '/v1/me/pulse'))).team as string;
    expect(await counted(() => api(ctx, c.lead.token, '/v1/me/pulse'))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => api(ctx, member.token, '/v1/me/pulse'))).toEqual({ calls: 1, status: 200 });
    const outsider = await makeUser(ctx, 'user');
    expect(await pulse(outsider)).toBe('0:0:0');
    const seen = [await pulse(member)];
    const changed = async (what: string) => {
      ctx.advance(1000);
      const now = await pulse(member);
      expect(now, what).not.toBe(seen.at(-1));
      seen.push(now);
    };
    await appendEntry(ctx, c.lead, c.id, 'comment');
    await changed('an entry');
    await call(ctx, c.lead.token, 'PUT', `/v1/team-cases/${c.id}/body`, ctBytes(50), { 'If-Match': '"1"' });
    await changed('a publish');
    await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}`, { allowExport: false });
    await changed('an option');
    await call(ctx, c.lead.token, 'PATCH', `/v1/team-cases/${c.id}/members/${member.id}`, { role: 'viewer' });
    await changed('a role');
    await call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${member.id}`);
    await changed('a removal'); // the case drops out of the removed member's list
    expect(await pulse(member)).toBe('0:0:0');
  });
});
