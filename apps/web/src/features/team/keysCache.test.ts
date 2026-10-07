// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

vi.hoisted(() => {
  (globalThis as { document?: unknown }).document ??= { documentElement: {}, addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' };
});

import { getSpecialty } from '@/app/stores';
import { blankCase, saveCase } from '@/features/cases/repo';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { dropAllTeam, getCaseRow, getPhotoRow, listCaseRows, patchCaseRow, putCaseRow, putPhotoRow, wipeMissing, wipeTeamCase } from './cache';
import { dropTeamKey, forgetImportedKeys, importTeamKey, ledCaseOf, saveTeamKey, teamKey, teamKeyText } from './keys';
import { enqueue, flushOutbox, pendingFor } from './outbox';
import { FakeTeamServer } from './fakeServer';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const KEY2 = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8';
const A = 'AAAAAAAAAAAAAAAA';
const B = 'BBBBBBBBBBBBBBBB';

let userId = '';
let n = 0;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  forgetImportedKeys();
  userId = `keys-cache-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
  vi.unstubAllGlobals();
});

describe('keys', () => {
  it('a member key lives in the device kv; a lead key is the case team key; the kv one wins and a damaged one is ignored', async () => {
    expect(await teamKeyText(A)).toBeNull();
    expect(await teamKey(A)).toBeNull();
    await saveTeamKey(A, KEY);
    expect(await teamKeyText(A)).toBe(KEY);
    expect(await teamKey(A)).toBeTruthy();
    await expect(saveTeamKey(A, 'short')).rejects.toThrow('team_key_invalid');
    await expect(saveTeamKey('bad id', KEY)).rejects.toThrow('team_key_invalid');
    await db.kv.put({ key: `team.key.${B}`, value: 'damaged' });
    expect(await teamKeyText(B)).toBeNull();
    const c = blankCase(getSpecialty('endo'));
    c.team = { id: B, key: KEY2, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
    await saveCase(c);
    expect((await ledCaseOf(B))?.id).toBe(c.id);
    expect(await teamKeyText(B)).toBe(KEY2);
    await dropTeamKey(A);
    expect(await teamKeyText(A)).toBeNull();
  });

  it('imports a key once and reuses it; a key that is not 43 base64url characters is refused', async () => {
    const a = importTeamKey(KEY);
    expect(importTeamKey(KEY)).toBe(a);
    await expect(importTeamKey('nope')).rejects.toBeDefined();
  });
});

describe('the cache', () => {
  it('wipes one case with everything that belongs to it, and only that case', async () => {
    for (const id of [A, B]) {
      await saveTeamKey(id, KEY);
      await putCaseRow({ id, role: 'viewer' });
      await putPhotoRow(id, 'ph1', new Blob(['x']), 1);
      await enqueue({ id: `entry${id.slice(0, 6)}`, teamCaseId: id, kind: 'comment', data: 'A'.repeat(50), at: 1 });
    }
    await wipeTeamCase(A);
    expect(await getCaseRow(A)).toBeUndefined();
    expect(await getPhotoRow(A, 'ph1')).toBeUndefined();
    expect(await pendingFor(A)).toEqual([]);
    expect(await teamKeyText(A)).toBeNull();
    expect(await getCaseRow(B)).toBeDefined();
    expect(await getPhotoRow(B, 'ph1')).toBeDefined();
    expect(await pendingFor(B)).toHaveLength(1);
    expect(await teamKeyText(B)).toBe(KEY);
  });

  it('a patch changes only its own fields, so two writers at the same moment never undo each other', async () => {
    await putCaseRow({ id: A, role: 'viewer', lastSeq: 3 });
    // The pull and a paid export finish together: neither knows about the other.
    await Promise.all([patchCaseRow(A, { lastSeq: 9, fetchedAt: 50 }), patchCaseRow(A, { exportCharge: { cycle: 1, chargedAt: 40 } as never })]);
    expect(await getCaseRow(A)).toMatchObject({ id: A, role: 'viewer', lastSeq: 9, fetchedAt: 50, exportCharge: { cycle: 1, chargedAt: 40 } });
    await patchCaseRow(B, { role: 'contributor' });
    expect(await getCaseRow(B)).toEqual({ id: B, role: 'contributor' });
  });

  it('wipeMissing removes what the list no longer holds and reports it; dropAllTeam empties the lot', async () => {
    for (const id of [A, B]) await putCaseRow({ id });
    expect(await wipeMissing(new Set([A]))).toEqual([B]);
    expect((await listCaseRows()).map((r) => r.id)).toEqual([A]);
    await saveTeamKey(A, KEY);
    await dropAllTeam();
    expect(await listCaseRows()).toEqual([]);
    expect(await teamKeyText(A)).toBeNull();
  });
});

describe('the outbox', () => {
  it('sends in order, stops a case at its first failure, drops what the server refuses for good, and forgets a case the server no longer knows', async () => {
    const server = new FakeTeamServer().addUser('11111111-0000-4000-8000-000000000001', 'Dr. A').addUser('11111111-0000-4000-8000-000000000002', 'Dr. B');
    const lead = '11111111-0000-4000-8000-000000000001';
    const col = '11111111-0000-4000-8000-000000000002';
    server.markPaid(lead, '22222222-0000-4000-8000-000000000001');
    const dto = await server.as(lead).create({ chargeFor: '22222222-0000-4000-8000-000000000001' });
    const frame = new Uint8Array(40);
    frame.set([0x43, 0x43, 0x53, 0x31]);
    await server.as(lead).putBody(dto.id, frame, 0);
    const inv = await server.as(lead).createInvite(dto.id, { role: 'viewer' });
    await server.as(col).acceptInvite(inv.id);
    const data = 'A'.repeat(60);

    // A viewer's entry is refused for good (403): dropped, not retried.
    await enqueue({ id: 'abcdefghijk1', teamCaseId: dto.id, kind: 'comment', data, at: 1 });
    expect(await flushOutbox(server.as(col))).toMatchObject({ sent: 0, dropped: ['abcdefghijk1'], waiting: 0 });
    expect(await pendingFor(dto.id)).toEqual([]);

    // The lead's entries: the second one fails (network), so the third is held behind it.
    const api = server.as(lead);
    let calls = 0;
    const flaky = { ...api, appendEntry: async (id: string, b: Parameters<typeof api.appendEntry>[1]) => (++calls === 2 ? Promise.reject(Object.assign(new Error('x'), { status: 0, code: 'offline', fields: {}, name: 'ApiError', index: null })) : api.appendEntry(id, b)) };
    await enqueue({ id: 'abcdefghij03', teamCaseId: dto.id, kind: 'comment', data, at: 3 });
    await enqueue({ id: 'abcdefghij01', teamCaseId: dto.id, kind: 'comment', data, at: 1 });
    await enqueue({ id: 'abcdefghij02', teamCaseId: dto.id, kind: 'comment', data, at: 2 });
    expect(await flushOutbox(flaky as never)).toMatchObject({ sent: 1, waiting: 2 });
    expect((await pendingFor(dto.id)).map((r) => r.id)).toEqual(['abcdefghij02', 'abcdefghij03']);
    expect((await pendingFor(dto.id))[0]!.attempts).toBe(1);
    expect(await flushOutbox(api)).toMatchObject({ sent: 2, waiting: 0 });
    expect(server.peek(dto.id)!.entries.map((e) => e.id)).toEqual(['abcdefghij01', 'abcdefghij02', 'abcdefghij03']);

    // The case is stopped: whatever waits for it is forgotten.
    await enqueue({ id: 'abcdefghij04', teamCaseId: dto.id, kind: 'comment', data, at: 4 });
    await api.remove(dto.id);
    expect(await flushOutbox(api)).toMatchObject({ gone: [dto.id], sent: 0 });
    expect(await pendingFor(dto.id)).toEqual([]);
  });
});
