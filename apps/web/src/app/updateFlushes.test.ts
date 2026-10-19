import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  editorFlush: vi.fn(async () => undefined),
  syncFlush: vi.fn(async () => undefined),
  teamFlush: vi.fn(async () => ({ sent: 0 })),
  pagesFlush: vi.fn(async () => undefined),
}));
vi.mock('./stores', () => ({ useEditor: { getState: () => ({ flush: h.editorFlush }) } }));
vi.mock('@/features/sync/engine', () => ({ flushOutbox: h.syncFlush }));
vi.mock('@/features/team/outbox', () => ({ flushOutbox: h.teamFlush }));
vi.mock('@/features/team/api', () => ({ teamApi: { marker: 'team-api' } }));
vi.mock('@/features/pages/autoUpdate', () => ({ flushScheduled: h.pagesFlush }));

import { beforeUpdateNames, resetBeforeUpdate, runBeforeUpdate } from './beforeUpdate';
import { registerUpdateFlushes } from './updateFlushes';

beforeEach(() => {
  resetBeforeUpdate();
  for (const f of Object.values(h)) f.mockClear();
});
afterEach(() => resetBeforeUpdate());

describe('what is put away just before an update reloads the app', () => {
  it('registers the open case, the usage outbox, the team outbox and the waiting page updates', () => {
    registerUpdateFlushes();
    expect(beforeUpdateNames().sort()).toEqual(['editor', 'pageUpdates', 'syncOutbox', 'teamOutbox']);
  });

  it('runs all of them, handing the team outbox the team api', async () => {
    registerUpdateFlushes();
    await runBeforeUpdate();
    expect(h.editorFlush).toHaveBeenCalledTimes(1);
    expect(h.syncFlush).toHaveBeenCalledTimes(1);
    expect(h.teamFlush).toHaveBeenCalledWith({ marker: 'team-api' });
    expect(h.pagesFlush).toHaveBeenCalledTimes(1);
  });

  it('one of them failing does not stop the others', async () => {
    h.editorFlush.mockRejectedValueOnce(new Error('disk'));
    registerUpdateFlushes();
    await runBeforeUpdate();
    expect(h.syncFlush).toHaveBeenCalled();
    expect(h.pagesFlush).toHaveBeenCalled();
  });

  it('the returned function takes them all away again', () => {
    const off = registerUpdateFlushes();
    off();
    expect(beforeUpdateNames()).toEqual([]);
  });
});
