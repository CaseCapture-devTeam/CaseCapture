// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

// Some of the code under test imports the app's i18n set-up, which writes the page language into `document`: a node test has none, so a stand-in is made first.
vi.hoisted(() => {
  (globalThis as { document?: unknown }).document ??= { documentElement: {}, addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' };
});

import type { CaseRecord } from '@/domain/types';
import { useEditor } from '@/app/stores';
import { mergeCase } from '@/storage/merge';
import { isDeviceOnlyKey, readLibraryData } from '@/storage/backup';
import { parseCaseBackup, caseBackupFile } from '@/features/drive/serialize';
import { blankCase, deleteCasesForever, duplicateCase, getCase, saveCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import { fingerprintOf } from '@/features/export/kept';
import { defaultSessionDeps } from '@/features/auth/session';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { parseCaseTeam, parseCaseTeamCharge } from './model';
import { commitTeam, commitTeamCharge, commitTeamQuiet, mutateCaseQuietly } from './lead/commit';
import { putCaseRow, putPhotoRow } from './cache';
import { enqueue } from './outbox';
import { saveTeamKey } from './keys';

const stopQuietly = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./lead/share', async (orig) => ({ ...(await orig<typeof import('./lead/share')>()), stopQuietly }));

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const TEAM = { id: 'TTTTTTTTTTTTTTTT', key: KEY, showPatient: false, allowExport: true, sharedAt: 10, publishedAt: 20, hash: 'h'.repeat(64), appliedSeq: 5 };
const CHARGE = { chargedAt: 1234 };

let userId = '';
let n = 0;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  userId = `plumbing-${++n}`;
  await openUserDb(userId);
  stopQuietly.mockClear();
});
afterEach(async () => {
  useEditor.setState({ c: null, photos: [], past: [], future: [] });
  closeUserDb();
  await deleteUserDb(userId);
  vi.unstubAllGlobals();
});

const shared = (): CaseRecord => ({ ...blankCase(getSpecialty('endo')), team: { ...TEAM }, teamCharge: { ...CHARGE } });

describe('the readers of team and teamCharge', () => {
  it('keep what is well-formed and drop what is not (a damaged share never becomes a pointer at another team case)', () => {
    expect(parseCaseTeam(TEAM)).toEqual(TEAM);
    expect(parseCaseTeam({ ...TEAM, extra: 1, showPatient: 'yes', hash: 5, appliedSeq: -3, sharedAt: 'x' })).toMatchObject({ showPatient: false, hash: '', appliedSeq: 0, sharedAt: 0 });
    for (const bad of [null, 5, 'x', [], {}, { ...TEAM, id: 'short' }, { ...TEAM, key: 'short' }, { ...TEAM, key: '!'.repeat(43) }, { id: TEAM.id }]) expect(parseCaseTeam(bad)).toBeUndefined();
    expect(parseCaseTeamCharge(CHARGE)).toEqual(CHARGE);
    for (const bad of [null, {}, { chargedAt: -1 }, { chargedAt: 'x' }, []]) expect(parseCaseTeamCharge(bad)).toBeUndefined();
  });

  it('a backup file reads them tolerantly: a damaged one is dropped, the case still opens', () => {
    const c = shared();
    const file = JSON.parse(JSON.stringify(caseBackupFile(c, [], 1)));
    const ok = parseCaseBackup(file);
    expect(ok.ok && ok.file.case.team).toEqual(TEAM);
    expect(ok.ok && ok.file.case.teamCharge).toEqual(CHARGE);
    file.case.team = { ...TEAM, key: 'broken' };
    file.case.teamCharge = { chargedAt: 'never' };
    const bad = parseCaseBackup(file);
    expect(bad.ok).toBe(true);
    expect(bad.ok && 'team' in bad.file.case).toBe(false);
    expect(bad.ok && 'teamCharge' in bad.file.case).toBe(false);
  });
});

describe('merging a copy of a case', () => {
  it('a newer incoming copy without team / teamCharge does not drop the device ones; with them the journal position only moves forward', () => {
    const existing = { ...shared(), updatedAt: 100 };
    const incoming = { ...blankCase(getSpecialty('endo')), id: existing.id, updatedAt: 200, syncId: existing.syncId };
    const merged = mergeCase(existing, incoming)!;
    expect(merged.team).toEqual(TEAM);
    expect(merged.teamCharge).toEqual(CHARGE);
    const newer = { ...incoming, team: { ...TEAM, appliedSeq: 2, hash: 'n'.repeat(64) }, teamCharge: { chargedAt: 99 } };
    const m2 = mergeCase(existing, newer)!;
    expect(m2.team).toMatchObject({ appliedSeq: 5, hash: 'n'.repeat(64) });
    expect(m2.teamCharge).toEqual({ chargedAt: 1234 });
    // A copy that arrives on a device that has nothing is taken as it is.
    expect(mergeCase(undefined, newer)!.team).toEqual(newer.team);
    // A different team case replaces the old one.
    expect(mergeCase(existing, { ...incoming, team: { ...TEAM, id: 'UUUUUUUUUUUUUUUU', appliedSeq: 0 } })!.team).toMatchObject({ id: 'UUUUUUUUUUUUUUUU', appliedSeq: 0 });
  });
});

describe('saving, duplicating, deleting', () => {
  it('a duplicate drops team and teamCharge (a copy is a new case: it can neither publish over the shared one nor ride on its charge)', async () => {
    const c = shared();
    await saveCase(c);
    const id = (await duplicateCase(c.id))!;
    const copy = (await getCase(id))!;
    expect(copy.team).toBeUndefined();
    expect(copy.teamCharge).toBeUndefined();
    const tpl = (await getCase((await duplicateCase(c.id, true))!))!;
    expect(tpl.team).toBeUndefined();
    expect(tpl.teamCharge).toBeUndefined();
    expect((await getCase(c.id))!.team).toEqual(TEAM);
  });

  it('saving an older copy never makes a paid case look unpaid', async () => {
    const c = shared();
    await saveCase(c);
    const stale = { ...(await getCase(c.id))! };
    delete stale.teamCharge;
    await saveCase(stale);
    expect((await getCase(c.id))!.teamCharge).toEqual(CHARGE);
  });

  it('deleting a case for good stops its team case (best effort) with the share it held', async () => {
    const c = shared();
    const plain = blankCase(getSpecialty('endo'));
    await saveCase(c);
    await saveCase(plain);
    await deleteCasesForever([c.id, plain.id]);
    expect(stopQuietly).toHaveBeenCalledTimes(1);
    expect(stopQuietly).toHaveBeenCalledWith(TEAM);
    expect(await getCase(c.id)).toBeUndefined();
  });

  it('a share that cannot be stopped never blocks the deletion', async () => {
    stopQuietly.mockRejectedValueOnce(new Error('offline'));
    const c = shared();
    await saveCase(c);
    await expect(deleteCasesForever([c.id])).resolves.toBe(1);
  });
});

describe('the editor', () => {
  it('undo and redo can never take team or teamCharge away, or bring a stopped share back', async () => {
    const c = shared();
    delete c.team;
    delete c.teamCharge;
    await saveCase(c);
    await useEditor.getState().open(c.id);
    useEditor.getState().update((d) => {
      d.findings = [{ text: 'one', flag: false }];
    });
    await commitTeam(c.id, { ...TEAM });
    await commitTeamCharge(c.id, { ...CHARGE });
    useEditor.getState().update((d) => {
      d.findings = [{ text: 'two', flag: false }];
    });
    useEditor.getState().undo();
    useEditor.getState().undo();
    expect(useEditor.getState().c!.findings).toEqual([]);
    expect(useEditor.getState().c!.team).toEqual(TEAM);
    expect(useEditor.getState().c!.teamCharge).toEqual(CHARGE);
    useEditor.getState().redo();
    expect(useEditor.getState().c!.team).toEqual(TEAM);
    // The share is stopped: an undo cannot bring it back.
    await commitTeam(c.id, undefined);
    useEditor.getState().update((d) => {
      d.findings = [{ text: 'three', flag: false }];
    });
    useEditor.getState().undo();
    useEditor.getState().undo();
    expect(useEditor.getState().c!.team).toBeUndefined();
    expect(useEditor.getState().c!.teamCharge).toEqual(CHARGE);
    expect((await getCase(c.id))!.team).toBeUndefined();
  });

  it('the engine own writes are not undoable, are saved at once, and the bookkeeping one leaves the case time alone', async () => {
    const c = shared();
    await saveCase(c);
    await useEditor.getState().open(c.id);
    const stamp = (await getCase(c.id))!.updatedAt;
    await mutateCaseQuietly(c.id, (d) => {
      d.findings = [{ text: 'absorbed', flag: false }];
    });
    expect(useEditor.getState().past).toEqual([]);
    expect((await getCase(c.id))!.findings.map((f) => f.text)).toEqual(['absorbed']);
    const afterContent = (await getCase(c.id))!.updatedAt;
    expect(afterContent).toBeGreaterThanOrEqual(stamp);
    await new Promise((r) => setTimeout(r, 5));
    await commitTeamQuiet(c.id, { ...TEAM, appliedSeq: 9 });
    const saved = (await getCase(c.id))!;
    expect(saved.team!.appliedSeq).toBe(9);
    expect(saved.updatedAt).toBe(afterContent);
    expect(useEditor.getState().c!.team!.appliedSeq).toBe(9);
    // ...and with the case closed, the same writes go straight to the saved case.
    useEditor.setState({ c: null });
    await mutateCaseQuietly(c.id, (d) => {
      d.findings = [];
    });
    expect((await getCase(c.id))!.findings).toEqual([]);
  });

  it('sharing is not a content change: the fingerprint of the files does not move', () => {
    const c = shared();
    const plain = { ...c };
    delete plain.team;
    delete plain.teamCharge;
    expect(fingerprintOf(c)).toBe(fingerprintOf(plain));
    expect(fingerprintOf({ ...c, team: { ...TEAM, appliedSeq: 99, hash: 'z'.repeat(64) } })).toBe(fingerprintOf(plain));
  });
});

describe('what stays on the device', () => {
  it('signing out drops the team tables and the keys of cases shared with this person, but not settings or the lead own cases', async () => {
    await db.kv.put({ key: 'settings', value: { doctor: 'Dr Z' } });
    await saveCase(shared());
    await saveTeamKey('MMMMMMMMMMMMMMMM', KEY);
    await putCaseRow({ id: 'MMMMMMMMMMMMMMMM', role: 'viewer' });
    await putPhotoRow('MMMMMMMMMMMMMMMM', 'ph', new Blob(['x']), 1);
    await enqueue({ id: 'abcdefghijkl', teamCaseId: 'MMMMMMMMMMMMMMMM', kind: 'comment', data: 'A'.repeat(50), at: 1 });
    await defaultSessionDeps.clearKept!();
    expect(await db.teamCases.count()).toBe(0);
    expect(await db.teamPhotos.count()).toBe(0);
    expect(await db.teamOutbox.count()).toBe(0);
    expect(await db.kv.get('team.key.MMMMMMMMMMMMMMMM')).toBeUndefined();
    expect(await db.kv.get('settings')).toBeDefined();
    expect(await db.cases.count()).toBe(1);
  });

  it('no backup or Drive library file carries a team key, and the team tables are not part of a backup', async () => {
    await saveTeamKey('MMMMMMMMMMMMMMMM', KEY);
    expect(isDeviceOnlyKey('team.key.MMMMMMMMMMMMMMMM')).toBe(true);
    expect((await readLibraryData()).kv.some((r) => r.key.startsWith('team.'))).toBe(false);
  });
});
