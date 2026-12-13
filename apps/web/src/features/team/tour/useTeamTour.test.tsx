import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { usePrefsSettled } from '@/features/prefs/sync';
import { writeKvPref } from '@/features/prefs/kvPref';
import { TOUR_CHECK_EVERY_MS, tourKindOf, useTeamTour, type UseTeamTourArgs } from './useTeamTour';
import type { TourRole } from './steps';

vi.setConfig({ testTimeout: 20000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let latest: ReturnType<typeof useTeamTour>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `team-tour-${++n}`;
  await openUserDb(userId);
  usePrefsSettled.setState({ settled: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  usePrefsSettled.setState({ settled: false });
  closeUserDb();
  await deleteUserDb(userId);
});

function Probe(props: UseTeamTourArgs) {
  latest = useTeamTour(props);
  return <span data-open={String(latest.open)} />;
}
const isOpen = () => host!.querySelector('span')!.dataset.open === 'true';
const wait = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const stored = () => kvGet<unknown>('pref.teamTour', null);

async function mount(props: UseTeamTourArgs) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await render(props);
}
const render = (props: UseTeamTourArgs) => act(async () => root!.render(<Probe {...props} />));
async function remount(props: UseTeamTourArgs) {
  await act(async () => root!.unmount());
  host!.remove();
  await mount(props);
}
const base = (role: TourRole = 'contributor'): UseTeamTourArgs => ({ role, sample: false, ready: true });

describe('which tour a role gets', () => {
  it('a lead has the lead tour, a contributor and a viewer the colleague tour', () => {
    expect(tourKindOf('lead')).toBe('lead');
    expect(tourKindOf('contributor')).toBe('colleague');
    expect(tourKindOf('viewer')).toBe('colleague');
  });
});

describe('opening by itself', () => {
  it('opens the first time a colleague sees a real shared case', async () => {
    await mount(base());
    await wait();
    expect(isOpen()).toBe(true);
  });

  it('waits until the page is ready', async () => {
    await mount({ ...base(), ready: false });
    await wait();
    expect(isOpen()).toBe(false);
    await render(base());
    await wait();
    expect(isOpen()).toBe(true);
  });

  it('never opens by itself on the sample case, and does not note anything when it is closed', async () => {
    await mount({ ...base(), sample: true });
    await wait();
    expect(isOpen()).toBe(false);
    act(() => latest.start());
    expect(isOpen()).toBe(true);
    act(() => latest.close('done'));
    await wait();
    expect(await stored()).toBeNull();
  });

  it('does not open while the role is not known', async () => {
    await mount({ role: null, sample: false, ready: true });
    await wait();
    expect(isOpen()).toBe(false);
    act(() => latest.start());
    expect(isOpen()).toBe(false);
  });

  it('waits for the first pull of the account preferences, so a tour seen on another device never flashes', async () => {
    usePrefsSettled.setState({ settled: false });
    await mount(base());
    await wait(120);
    expect(isOpen()).toBe(false);
    // The account says this dentist already saw it; the answer arrives, and only then are the preferences settled.
    await act(async () => {
      await writeKvPref('teamTour', { colleague: '2026-10-01T09:00:00.000Z' });
      usePrefsSettled.setState({ settled: true });
    });
    await wait(120);
    expect(isOpen()).toBe(false);
  });

  it('opens once the preferences settle when nothing was seen', async () => {
    usePrefsSettled.setState({ settled: false });
    await mount(base());
    await wait();
    expect(isOpen()).toBe(false);
    await act(async () => usePrefsSettled.setState({ settled: true }));
    await wait();
    expect(isOpen()).toBe(true);
  });

  it('stays closed for a dentist whose account already has the note for that kind', async () => {
    await kvSet('pref.teamTour', { colleague: '2026-10-01T09:00:00.000Z' });
    await mount(base('viewer'));
    await wait();
    expect(isOpen()).toBe(false);
  });

  it('never opens on top of another dialog; it opens a moment after that one closes', async () => {
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    document.body.appendChild(other);
    await mount(base());
    await wait(TOUR_CHECK_EVERY_MS + 150);
    expect(isOpen()).toBe(false);
    other.remove();
    await wait(TOUR_CHECK_EVERY_MS + 200);
    expect(isOpen()).toBe(true);
  });
});

describe('remembering', () => {
  it('notes the time when it is finished, and it does not open again', async () => {
    await mount(base());
    await wait();
    expect(isOpen()).toBe(true);
    act(() => latest.close('done'));
    expect(isOpen()).toBe(false);
    await wait();
    const note = (await stored()) as { colleague?: string; lead?: string };
    expect(Object.keys(note)).toEqual(['colleague']);
    expect(new Date(note.colleague!).toISOString()).toBe(note.colleague);
    expect(Math.abs(Date.now() - new Date(note.colleague!).getTime())).toBeLessThan(10_000);
    await remount(base());
    await wait();
    expect(isOpen()).toBe(false);
  });

  it('skipping notes it too', async () => {
    await mount(base('viewer'));
    await wait();
    act(() => latest.close('skip'));
    await wait();
    expect(((await stored()) as { colleague?: string }).colleague).toBeTypeOf('string');
  });

  it('closing does not bring it back in the same visit even if the note were lost', async () => {
    await mount(base());
    await wait();
    act(() => latest.close('skip'));
    await wait(TOUR_CHECK_EVERY_MS + 100);
    expect(isOpen()).toBe(false);
  });

  it('a lead who is also a colleague elsewhere gets each tour once', async () => {
    await mount(base('contributor'));
    await wait();
    expect(isOpen()).toBe(true);
    act(() => latest.close('done'));
    await wait();
    // Now leading a case: the lead tour is still new.
    await remount(base('lead'));
    await wait();
    expect(isOpen()).toBe(true);
    act(() => latest.close('done'));
    await wait();
    const note = (await stored()) as { colleague?: string; lead?: string };
    expect(Object.keys(note).sort()).toEqual(['colleague', 'lead']);
    // Both are seen now, as a viewer, a contributor and a lead.
    for (const role of ['viewer', 'contributor', 'lead'] as const) {
      await remount(base(role));
      await wait();
      expect(isOpen(), role).toBe(false);
    }
  });

  it('the other kind is not lost when one is noted (the stored note is read again before it is written)', async () => {
    await mount(base('lead'));
    await wait();
    // Another tab notes the colleague tour while this one is open.
    await kvSet('pref.teamTour', { colleague: '2026-10-01T09:00:00.000Z' });
    act(() => latest.close('done'));
    await wait();
    const note = (await stored()) as { colleague?: string; lead?: string };
    expect(note.colleague).toBe('2026-10-01T09:00:00.000Z');
    expect(note.lead).toBeTypeOf('string');
    expect(Object.keys(note)).toEqual(['colleague', 'lead']);
  });
});

describe('start() (the "How this page works" button)', () => {
  it('opens the tour again on demand, also after it was seen, and keeps the first time of record', async () => {
    await kvSet('pref.teamTour', { colleague: '2026-10-01T09:00:00.000Z' });
    await mount(base());
    await wait();
    expect(isOpen()).toBe(false);
    act(() => latest.start());
    expect(isOpen()).toBe(true);
    act(() => latest.close('done'));
    await wait();
    expect(isOpen()).toBe(false);
    expect(await stored()).toEqual({ colleague: '2026-10-01T09:00:00.000Z' });
    act(() => latest.start());
    expect(isOpen()).toBe(true);
  });
});
