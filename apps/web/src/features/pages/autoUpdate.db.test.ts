import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { getCase, saveCase } from '@/features/cases/repo';
import { mutateCaseQuietly } from '@/features/team/lead/commit';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { resetAutoUpdateForTests, startAutoUpdate, whenAutoIdle, type AutoDeps } from './autoUpdate';
import { resetPageLocksForTests } from './pageLock';

vi.setConfig({ testTimeout: 20000 });

let userId = '';
let n = 0;
beforeEach(async () => {
  resetPageLocksForTests();
  userId = `auto-db-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  resetAutoUpdateForTests();
  closeUserDb();
  await deleteUserDb(userId);
});

const pageOn = (c: ReturnType<typeof fixtureCase>['c']) => {
  c.patientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'k', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: Date.now() - 1000, updatedAt: Date.now() - 600_000, hash: 'old' };
};

/** The real database, the real hooks and the real case reading; only the sending is a stand-in. Waits a few hundred ms instead of a minute. */
function start() {
  const sent: string[] = [];
  const deps: Partial<AutoDeps> = {
    online: () => true,
    visible: () => true,
    patientPageOn: () => true,
    brandSig: () => 'b',
    watchBrand: () => () => undefined,
    readPhotos: async () => [],
    patientBehind: async () => true,
    sendPatient: async (c) => {
      sent.push(c.id);
      return 'done';
    },
    readShares: async () => [],
    caseIds: async () => [],
  };
  startAutoUpdate(() => undefined, deps, { quietMs: 150 });
  return sent;
}
const until = async (ok: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!ok() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 20));
};

describe('every way a case gets written starts the updater', () => {
  it("the editor's save of a case with a page", async () => {
    const sent = start();
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    pageOn(c);
    await saveCase(c);
    await until(() => sent.length > 0);
    await whenAutoIdle();
    expect(sent).toEqual([c.id]);
  });

  it('a colleague’s work the team engine folded into the lead’s closed case', async () => {
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    pageOn(c);
    await saveCase(c);
    const sent = start();
    await mutateCaseQuietly(c.id, (d) => {
      d.patient.name = 'A colleague wrote this';
    });
    expect((await getCase(c.id))!.patient.name).toBe('A colleague wrote this');
    await until(() => sent.length > 0);
    expect(sent).toEqual([c.id]);
  });

  it('a burst of saves is one update', async () => {
    const sent = start();
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    pageOn(c);
    for (let i = 0; i < 5; i++) {
      c.patient.name = `Edit ${i}`;
      await saveCase(c);
      await new Promise((r) => setTimeout(r, 40));
    }
    await until(() => sent.length > 0);
    await new Promise((r) => setTimeout(r, 400));
    expect(sent).toEqual([c.id]);
  });

  it('the app’s own bookkeeping writes (a Drive stamp) never push the sending back', async () => {
    const sent = start();
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    pageOn(c);
    await saveCase(c);
    // a stamp on the case every 60 ms for most of a second: with the old rule the timer was moved back each time and nothing went out until it stopped
    const t0 = Date.now();
    let stamped = 0;
    while (Date.now() - t0 < 900 && sent.length === 0) {
      await saveCase({ ...(await getCase(c.id))!, driveSyncedAt: Date.now() + stamped++, updatedAt: Date.now() });
      await new Promise((r) => setTimeout(r, 60));
    }
    expect(sent).toEqual([c.id]);
    expect(Date.now() - t0).toBeLessThan(800);
  });

  it('a case with no page is looked at and left alone', async () => {
    const sent = start();
    const { c } = fixtureCase('ortho', { photoCount: 0 });
    await saveCase(c);
    await new Promise((r) => setTimeout(r, 500));
    expect(sent).toEqual([]);
  });
});
