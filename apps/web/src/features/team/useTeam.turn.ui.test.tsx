import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSession } from '@/features/auth/session';
import { chipKey } from '@/lib/chipAlias';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { OMAR } from './sampleData';
import { SampleTeamStore, type TeamStore } from './store';
import { wrapStore } from './testKit';
import { setTeamStore, useSharedCase, type SharedCaseApi } from './useTeam';

/**
 * The write layer tells the next colleagues when a tick finishes a stage. In the sample case the viewer owns the root-canal stage "Obturation & restore" (three
 * steps, none done) and Dr. Omar owns the periodontal stage that comes after it (one of two done).
 */

const ME = { userId: 'viewer-1', name: 'Dr. Viewer' };
const flush = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const STEPS = ['Master cone fit', 'Warm vertical / lateral obturation', 'Core build-up'];
const tick = (api: () => SharedCaseApi, text: string, status: 'done' | 'skipped' | 'planned' = 'done') =>
  act(async () => void (await api().write({ type: 'step_status', stageId: 'p:2', stepKey: chipKey(text), status })));

let root: Root;
let host: HTMLElement;
let latest: SharedCaseApi;
let n = 0;
let dbId = '';
let turn: ReturnType<typeof vi.fn<(id: string, ids: string[]) => Promise<boolean>>>;
let append: ReturnType<typeof vi.fn>;

function Probe() {
  latest = useSharedCase('sample-1');
  return null;
}

beforeEach(async () => {
  dbId = `turn-write-${++n}`;
  await openUserDb(dbId);
  useSession.setState({ user: { id: ME.userId, name: ME.name } as never });
  turn = vi.fn(async () => true);
  const sample = new SampleTeamStore(ME);
  append = vi.fn((id: string, e: Parameters<TeamStore['append']>[1], x?: Parameters<TeamStore['append']>[2]) => sample.append(id, e, x));
  setTeamStore(wrapStore(sample, { turn, append: append as never }));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<Probe />));
  await flush();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setTeamStore(null);
  closeUserDb();
  await deleteUserDb(dbId);
});

describe('"It is your turn" from the write layer', () => {
  it('a tick that does not finish the stage tells nobody', async () => {
    expect(latest.state.kind).toBe('ready');
    await tick(() => latest, STEPS[0]!);
    await tick(() => latest, STEPS[1]!);
    await flush();
    expect(turn).not.toHaveBeenCalled();
  });

  it('the tick that finishes the stage tells the colleagues of the next stage, once, and an undo and redo do not tell again', async () => {
    for (const s of STEPS.slice(0, 2)) await tick(() => latest, s);
    await tick(() => latest, STEPS[2]!);
    await flush();
    expect(turn).toHaveBeenCalledTimes(1);
    expect(turn).toHaveBeenCalledWith('sample-1', [OMAR.userId]);
    // the viewer takes the last step back and does it again
    await tick(() => latest, STEPS[2]!, 'planned');
    await tick(() => latest, STEPS[2]!);
    await flush();
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it('skipping the last open step also finishes the stage', async () => {
    for (const s of STEPS.slice(0, 2)) await tick(() => latest, s);
    await tick(() => latest, STEPS[2]!, 'skipped');
    await flush();
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it('a tick on a stage that was already finished does not tell anyone', async () => {
    for (const s of STEPS) await tick(() => latest, s);
    await flush();
    expect(turn).toHaveBeenCalledTimes(1);
    // ticking the same step again (done -> done) changes nothing
    await tick(() => latest, STEPS[0]!);
    await flush();
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it('a failed announcement (offline) is tried again by the next tick that finishes the stage, and never blocks or breaks the tick', async () => {
    turn.mockResolvedValueOnce(false);
    for (const s of STEPS.slice(0, 2)) await tick(() => latest, s);
    await tick(() => latest, STEPS[2]!);
    await flush();
    expect(turn).toHaveBeenCalledTimes(1);
    expect(latest.view!.journey.stages.find((s) => s.id === 'p:2')!.state).toBe('done');
    await tick(() => latest, STEPS[2]!, 'planned');
    await tick(() => latest, STEPS[2]!);
    await flush();
    expect(turn).toHaveBeenCalledTimes(2);
  });

  it('a comment with @mentions hands the ids to the store beside the entry, and the entry itself does not carry them', async () => {
    await act(async () => void (await latest.write({ type: 'comment', stageId: 'p:2', text: 'Hello @Dr Omar Nabil', mentions: [OMAR.userId] })));
    expect(append).toHaveBeenCalledTimes(1);
    const [, entry, extra] = append.mock.calls[0]!;
    expect(extra).toEqual({ mentions: [OMAR.userId] });
    expect(entry).toMatchObject({ type: 'comment', stageId: 'p:2', text: 'Hello @Dr Omar Nabil' });
    expect(entry).not.toHaveProperty('mentions');
    await act(async () => void (await latest.write({ type: 'comment', stageId: 'p:2', text: 'no mention' })));
    expect(append.mock.calls[1]![2]).toBeUndefined();
  });
});
