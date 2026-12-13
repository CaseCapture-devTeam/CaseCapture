import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSession } from '@/features/auth/session';
import { nudgeTeam } from './cache';
import type { EntryDraft } from './journal';
import { TeamLocked, type SharedCase, type SharedCaseSummary, type TeamStore } from './store';
import { setTeamStore, useSharedCase, useSharedList, type SharedCaseApi } from './useTeam';
import { wrapStore } from './testKit';
import { SampleTeamStore } from './store';

const ME = { userId: 'viewer-1', name: 'Dr. Viewer' };
const flush = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

let root: Root;
let host: HTMLElement;
let latest: SharedCaseApi;
let list: ReturnType<typeof useSharedList>;
const seenStates: string[] = [];

function CaseProbe({ id }: { id: string }) {
  latest = useSharedCase(id);
  seenStates.push(latest.state.kind);
  return null;
}
function ListProbe() {
  list = useSharedList();
  return null;
}

async function mount(el: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(el));
  await flush();
}

beforeEach(() => {
  seenStates.length = 0;
  useSession.setState({ user: { id: ME.userId, name: ME.name } as never });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setTeamStore(null);
});

/** A store that serves one case and counts the loads. */
function stub(base: TeamStore, shared: () => SharedCase, loads: { n: number }): TeamStore {
  return wrapStore(base, {
    open: async () => {
      loads.n++;
      return shared();
    },
    listShared: async () => {
      loads.n++;
      return [] as SharedCaseSummary[];
    },
  });
}

describe('the team hooks reload on their own', () => {
  it('a nudge reloads the case quietly (no loading flash) and keeps what the viewer wrote while the reload was running', async () => {
    const loads = { n: 0 };
    const sample = new SampleTeamStore(ME);
    const base = await sample.open('sample-1');
    let served: SharedCase = { ...base, seenAt: 777 };
    const store = stub(sample, () => served, loads);
    setTeamStore({ ...store, append: async () => undefined } as TeamStore);
    await mount(<CaseProbe id="sample-1" />);
    expect(latest.state.kind).toBe('ready');
    expect(latest.since).toBe(777);
    const states = seenStates.length;

    // The viewer writes; the store does not have it yet when the next reload starts (a reload that began before the write finished).
    await act(async () => void (await latest.write({ type: 'comment', stageId: 'p:0', text: 'my comment' } as EntryDraft)));
    const mineText = () => latest.view!.stages['p:0']!.comments.map((c) => c.text);
    expect(mineText()).toContain('my comment');
    served = { ...base, seenAt: 800 };
    await act(async () => nudgeTeam());
    await flush();
    expect(loads.n).toBe(2);
    expect(mineText()).toContain('my comment');
    expect(latest.since).toBe(800);
    expect(seenStates.slice(states).includes('loading')).toBe(false);
  });

  it('says the device is locked (state stays an error) when there is no key', async () => {
    const sample = new SampleTeamStore(ME);
    setTeamStore(
      wrapStore(sample, {
        open: async (id: string) => {
          throw new TeamLocked(id);
        },
      }),
    );
    await mount(<CaseProbe id="sample-1" />);
    expect(latest.state.kind).toBe('error');
    expect(latest.locked).toBe(true);
  });

  it('the list reloads on a nudge and keeps what it shows until the new list arrives', async () => {
    const loads = { n: 0 };
    const sample = new SampleTeamStore(ME);
    setTeamStore(stub(sample, () => undefined as never, loads));
    await mount(<ListProbe />);
    expect(list.state.kind).toBe('ready');
    await act(async () => nudgeTeam());
    await flush();
    expect(loads.n).toBe(2);
    expect(list.state.kind).toBe('ready');
  });

});
