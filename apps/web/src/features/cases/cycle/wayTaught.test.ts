import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { WAY_TAUGHT_KV, WAY_TAUGHT_MAX, useWayTaught } from './wayTaught';

beforeAll(async () => {
  await openUserDb('way-taught-test');
});
afterAll(() => closeUserDb());
beforeEach(() => useWayTaught.setState({ taught: {}, loaded: false }));

describe('what the dentist taught about "one step for all, or one per tooth" (kept on this device)', () => {
  it('remembers a choice per kind of treatment now and saves it under plan.stepWayTaught', async () => {
    useWayTaught.getState().teach('crown', 'all');
    useWayTaught.getState().teach('scaling', 'each');
    expect(useWayTaught.getState().taught).toEqual({ crown: 'all', scaling: 'each' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await kvGet(WAY_TAUGHT_KV, null)).toEqual({ crown: 'all', scaling: 'each' });
  });

  it('reads it back on the next visit, ignores what is not a choice, and a choice made while it was being read wins', async () => {
    await kvSet(WAY_TAUGHT_KV, { crown: 'each', rct: 'all', bad: 'maybe', '': 'all' });
    const loading = useWayTaught.getState().load();
    useWayTaught.getState().teach('rct', 'each');
    await loading;
    expect(useWayTaught.getState().taught).toEqual({ crown: 'each', rct: 'each' });
  });

  it('a second choice for the same kind replaces the first, and only a bounded number of kinds is kept', () => {
    useWayTaught.getState().teach('crown', 'all');
    useWayTaught.getState().teach('crown', 'each');
    expect(useWayTaught.getState().taught).toEqual({ crown: 'each' });
    for (let i = 0; i < WAY_TAUGHT_MAX + 3; i++) useWayTaught.getState().teach(`kind${i}`, 'all');
    expect(Object.keys(useWayTaught.getState().taught)).toHaveLength(WAY_TAUGHT_MAX);
  });

  it('never throws when no database is open', async () => {
    closeUserDb();
    useWayTaught.setState({ taught: {}, loaded: false });
    await expect(useWayTaught.getState().load()).resolves.toBeUndefined();
    expect(() => useWayTaught.getState().teach('crown', 'all')).not.toThrow();
    await openUserDb('way-taught-test');
  });
});
