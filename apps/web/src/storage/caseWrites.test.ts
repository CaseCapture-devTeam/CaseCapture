import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { getCase, saveCase } from '@/features/cases/repo';
import { closeUserDb, db, deleteUserDb, openUserDb } from './db';
import { onCaseWritten } from './caseWrites';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `case-writes-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('case write announcements', () => {
  it('announces a new case and every save of it, but not a stamp the database or the backup puts on it', async () => {
    const seen: string[] = [];
    const off = onCaseWritten((id) => seen.push(id));
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    await saveCase(c);
    expect(seen).toEqual([c.id]);
    const row = (await getCase(c.id))!;
    row.patient.name = 'Changed';
    await saveCase(row);
    expect(seen).toEqual([c.id, c.id]);
    // the backup's stamp does not move `updatedAt`: not a change of the case
    await db.cases.update(c.id, { driveSyncedAt: 5 });
    expect(seen).toHaveLength(2);
    off();
    await saveCase((await getCase(c.id))!);
    expect(seen).toHaveLength(2);
  });

  it('a listener that throws never stops the others or the save', async () => {
    const seen: string[] = [];
    const a = onCaseWritten(() => {
      throw new Error('boom');
    });
    const b = onCaseWritten((id) => seen.push(id));
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    await saveCase(c);
    expect(seen).toEqual([c.id]);
    a();
    b();
  });
});
