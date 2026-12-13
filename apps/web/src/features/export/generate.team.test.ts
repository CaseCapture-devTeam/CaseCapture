import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { putCaseRow } from '@/features/team/cache';
import { sealJsonText } from '@/features/team/crypto';
import { forgetImportedKeys, importTeamKey } from '@/features/team/keys';
import { generateFiles } from './generate';
import { journeyCase } from './preview/fixtures';

vi.setConfig({ testTimeout: 60000 });

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const TEAM = 'AAAAAAAAAAAAAAAA';

let userId = '';
let n = 0;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  forgetImportedKeys();
  userId = `generate-team-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
  vi.unstubAllGlobals();
});

async function sharedCase() {
  const f = journeyCase('ortho', { stages: 4, steps: 2 });
  f.c.team = { id: TEAM, key: KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
  const k = await importTeamKey(KEY);
  await putCaseRow({
    id: TEAM,
    role: 'lead',
    roster: [
      { userId: 'u-lead', name: 'Sara Adel', specialty: null, role: 'lead', stageGrant: null, joinedAt: 1, removedAt: null },
      { userId: 'u-mona', name: 'Mona Hassan', specialty: null, role: 'contributor', stageGrant: await sealJsonText({ stageIds: ['p:1'] }, k), joinedAt: 2, removedAt: null },
    ],
  });
  return f;
}
const textOf = (blob: Blob) => blob.text();

describe('the lead’s export reads the roster this device keeps', () => {
  it('a shared case gets the Treatment team section in its web page, by default', async () => {
    const f = await sharedCase();
    const { files, errors } = await generateFiles(f.c, f.sp, f.photos, { formats: ['html'] });
    expect(errors).toEqual([]);
    const html = await textOf(files[0]!.data);
    expect(html).toContain('Treatment team');
    expect(html).toContain('Dr Sara Adel');
    expect(html).toContain('Dr Mona Hassan');
  });

  it('is off when the lead unticked the slide, and for a case that is not shared; a missing roster never fails the export', async () => {
    const f = await sharedCase();
    const hidden = await generateFiles({ ...f.c, slides: { ...f.c.slides, hidden: ['team'] } }, f.sp, f.photos, { formats: ['html'] });
    expect(await textOf(hidden.files[0]!.data)).not.toContain('Dr Sara Adel');
    const unshared = await generateFiles({ ...f.c, team: undefined }, f.sp, f.photos, { formats: ['html'] });
    expect(await textOf(unshared.files[0]!.data)).not.toContain('Dr Sara Adel');
    const lost = await generateFiles({ ...f.c, team: { ...f.c.team!, id: 'BBBBBBBBBBBBBBBB' } }, f.sp, f.photos, { formats: ['html'] });
    expect(lost.errors).toEqual([]);
    expect(await textOf(lost.files[0]!.data)).not.toContain('Dr Sara Adel');
  });

  it('an explicit team (a colleague’s export) is used as it is, and null means none', async () => {
    const f = journeyCase('ortho', { stages: 4, steps: 2 });
    const mine = await generateFiles(f.c, f.sp, f.photos, { formats: ['html'], team: [{ name: 'Laila Nour', role: 'lead' }, { name: 'Omar Khaled', role: 'contributor', stageIds: ['p:1'] }] });
    const html = await textOf(mine.files[0]!.data);
    expect(html).toContain('Dr Laila Nour');
    expect(html).toContain('Dr Omar Khaled');
    const none = await generateFiles(f.c, f.sp, f.photos, { formats: ['html'], team: null });
    expect(await textOf(none.files[0]!.data)).not.toContain('Laila');
  });
});
