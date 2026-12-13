// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

vi.hoisted(() => {
  (globalThis as { document?: unknown }).document ??= { documentElement: {}, addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' };
});

import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { putCaseRow } from './cache';
import { teamCredit } from './credit';
import { leadRoster, membersFromRoster } from './creditRoster';
import { sealJsonText } from './crypto';
import { forgetImportedKeys, importTeamKey } from './keys';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const OTHER = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8';
const TEAM = 'AAAAAAAAAAAAAAAA';

let userId = '';
let n = 0;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  forgetImportedKeys();
  userId = `credit-roster-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
  vi.unstubAllGlobals();
});

async function roster(key = KEY) {
  const k = await importTeamKey(key);
  return [
    { userId: 'u-lead', name: 'Sara Adel', specialty: 'ortho', role: 'lead', stageGrant: null, joinedAt: 1, removedAt: null },
    { userId: 'u-mona', name: 'Mona Hassan', specialty: 'endo', role: 'contributor', stageGrant: await sealJsonText({ stageIds: ['p:1'] }, k), joinedAt: 2, removedAt: null },
    { userId: 'u-omar', name: 'Omar Khaled', specialty: null, role: 'viewer', stageGrant: null, joinedAt: 3, removedAt: null },
    { userId: 'u-gone', name: 'Removed Person', specialty: null, role: 'contributor', stageGrant: null, joinedAt: 4, removedAt: 9 },
  ];
}

describe('the roster a device keeps', () => {
  it('reads the lead and the people on the case now, with their stages, from the cached row (no network)', async () => {
    const c = blankCase(getSpecialty('ortho'));
    c.team = { id: TEAM, key: KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
    await putCaseRow({ id: TEAM, roster: await roster(), role: 'lead' });
    const members = (await leadRoster(c))!;
    expect(members.map((m) => [m.name, m.role])).toEqual([['Sara Adel', 'lead'], ['Mona Hassan', 'contributor'], ['Omar Khaled', 'viewer']]);
    expect(members[1]!.stageIds).toEqual(['p:1']);
    expect(members[0]!.specialty?.en).toBe(getSpecialty('ortho').name);
    // the credit built from it
    const rows = teamCredit(members, [{ id: 'p:0', title: 'Plan' }, { id: 'p:1', title: 'Root canal' }], 'en');
    expect(rows.map((r) => [r.name, r.stages])).toEqual([['Dr Sara Adel', ['Plan']], ['Dr Mona Hassan', ['Root canal']], ['Dr Omar Khaled', []]]);
  });

  it('is null (no credit, never an error) for a case that is not shared, has no cached roster, or whose roster cannot be read', async () => {
    const plain = blankCase(getSpecialty('ortho'));
    expect(await leadRoster(plain)).toBeNull();
    const c = { ...plain, team: { id: TEAM, key: KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 } };
    expect(await leadRoster(c)).toBeNull(); // never synced on this device
    await putCaseRow({ id: TEAM, roster: 'damaged' });
    expect(await leadRoster(c)).toBeNull();
    await putCaseRow({ id: TEAM, roster: [{ nope: 1 }] });
    expect(await leadRoster(c)).toBeNull();
  });

  it('a stage grant sealed with another key reads as no stages, not as a failure', async () => {
    const members = (await membersFromRoster(await roster(OTHER), await importTeamKey(KEY)))!;
    expect(members[1]!.stageIds).toEqual([]);
  });
});
