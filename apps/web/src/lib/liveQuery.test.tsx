import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { FIRST_READ_RETRY_MS, LIVE_DEBOUNCE_MS, useDebouncedLiveQuery } from './liveQuery';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let userId = '';
let n = 0;
let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  userId = `live-debounce-${++n}`;
  await openUserDb(userId);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  act(() => root.unmount());
  host.remove();
  closeUserDb();
  await deleteUserDb(userId);
});

const wait = (ms: number) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));

describe('useDebouncedLiveQuery', () => {
  it('reads at once the first time, folds a burst of changes into ONE re-read, and keeps following the data after that', async () => {
    let reads = 0;
    function Probe() {
      const count = useDebouncedLiveQuery(['cases'], async () => {
        reads++;
        return db.cases.count();
      }, -1);
      return <span data-count>{count}</span>;
    }
    act(() => root.render(<Probe />));
    await wait(60);
    expect(host.querySelector('[data-count]')!.textContent).toBe('0');
    expect(reads).toBe(1);

    // Ten writes in a burst (a backup pass stamping cases): one re-read, after the wait.
    for (let i = 0; i < 10; i++) await db.cases.put({ id: `c${i}`, specialty: 'endo', status: 'draft', tags: [], createdAt: 1, updatedAt: 1, deletedAt: null, syncId: `s${i}`, countedAt: null, exportedAt: null } as never);
    await wait(LIVE_DEBOUNCE_MS + 150);
    expect(host.querySelector('[data-count]')!.textContent).toBe('10');
    expect(reads).toBe(2); // the first read, and ONE for the whole burst
    const settled = reads;

    // A write to another table is none of its business.
    await db.kv.put({ key: 'x', value: 1 });
    await wait(LIVE_DEBOUNCE_MS + 100);
    expect(reads).toBe(2);

    // Still alive afterwards: a later change is followed too.
    await db.cases.put({ id: 'late', specialty: 'endo', status: 'draft', tags: [], createdAt: 1, updatedAt: 1, deletedAt: null, syncId: 'sl', countedAt: null, exportedAt: null } as never);
    await wait(LIVE_DEBOUNCE_MS + 120);
    expect(host.querySelector('[data-count]')!.textContent).toBe('11');
    expect(reads).toBeGreaterThan(settled);
  });
  it('a first read that fails is tried again after a moment (the screen is never left without data until something else changes), and an earlier answer is kept when a later read fails', async () => {
    let calls = 0;
    let failNext = 2;
    function Probe() {
      const v = useDebouncedLiveQuery(['cases'], async () => {
        calls++;
        if (failNext > 0) {
          failNext--;
          throw new Error('the database is still opening');
        }
        return db.cases.count();
      });
      return <span data-v>{v === undefined ? 'loading' : String(v)}</span>;
    }
    act(() => root.render(<Probe />));
    await wait(60);
    expect(host.querySelector('[data-v]')!.textContent).toBe('loading');
    expect(calls).toBe(1);
    await wait(FIRST_READ_RETRY_MS + 100);
    expect(calls).toBe(2);
    expect(host.querySelector('[data-v]')!.textContent).toBe('loading');
    await wait(FIRST_READ_RETRY_MS * 2 + 150);
    expect(calls).toBe(3);
    expect(host.querySelector('[data-v]')!.textContent).toBe('0');

    // Once answered, a failing re-read keeps the answer and does not start retrying.
    failNext = 1;
    await db.cases.put({ id: 'x', specialty: 'endo', status: 'draft', tags: [], createdAt: 1, updatedAt: 1, deletedAt: null, syncId: 'sx', countedAt: null, exportedAt: null } as never);
    await wait(LIVE_DEBOUNCE_MS + 120);
    const after = calls;
    expect(host.querySelector('[data-v]')!.textContent).toBe('0');
    await wait(FIRST_READ_RETRY_MS + 150);
    expect(calls).toBe(after);
  });
});
