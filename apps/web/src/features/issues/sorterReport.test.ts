import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { useSettings } from '@/app/stores';
import { queueRead } from './store';
import { reportSorterUnavailable, resetSorterReports } from './reporting';

beforeEach(async () => {
  useSettings.setState({ issueReports: true });
  resetSorterReports();
  await openUserDb('sorter-report-u1');
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb('sorter-report-u1');
});

describe('the photo sorter problem report', () => {
  it('sends ONE report per problem per session, with numbers and yes/no only, under the signature the Console groups by', async () => {
    expect(await reportSorterUnavailable({ problem: 'canvas_protected', photos: 5, unsorted: 3 })).toBe(true);
    expect(await reportSorterUnavailable({ problem: 'canvas_protected', photos: 9, unsorted: 7 })).toBe(false);
    const q = await queueRead(Date.now());
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ kind: 'pictures_stuck', signature: 'photos.sorter:canvas_protected' });
    expect(q[0]!.facts).toMatchObject({ canvasProtected: true, engineFailed: false, photos: 5, unsorted: 3 });
    for (const v of Object.values(q[0]!.facts)) expect(['number', 'boolean'].includes(typeof v) || v === null).toBe(true);
  });

  it('another problem is its own group, told once as well', async () => {
    await reportSorterUnavailable({ problem: 'canvas_protected', photos: 1, unsorted: 1 });
    expect(await reportSorterUnavailable({ problem: 'engine_failed', photos: 1, unsorted: 1 })).toBe(true);
    expect((await queueRead(Date.now())).map((r) => r.signature).sort()).toEqual(['photos.sorter:canvas_protected', 'photos.sorter:engine_failed']);
  });

  it('respects the switch: with problem reports OFF nothing is queued', async () => {
    useSettings.setState({ issueReports: false });
    expect(await reportSorterUnavailable({ problem: 'canvas_protected', photos: 1, unsorted: 1 })).toBe(false);
    expect(await queueRead(Date.now())).toHaveLength(0);
  });
});
