import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { CaseMenu } from '@/features/cases/editor/CaseMenu';
import { CaseCard, CaseRow, type CaseActions } from '@/features/cases/CaseCard';
import Editor from '@/features/cases/editor/Editor';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useTeamSync } from './lead/engine';
import { TeamChip } from './TeamChip';
import TeamSyncBar from './TeamSyncBar';
import { plugSampleStore, resetTeamTest, setTeams } from './testKit';

const events = vi.hoisted(() => ({ trackStatusChanged: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));

vi.setConfig({ testTimeout: 20000 });

/** Where the team feature can be reached from: the case menu, the case card and row, and the editor. With the owner's switch off, none of them shows anything of it. */

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const TEAM = 'TTTTTTTTTTTTTTTT';
const actions: CaseActions = { duplicate: vi.fn(), template: vi.fn(), trash: vi.fn() };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
});
beforeEach(async () => {
  userId = `team-entry-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  plugSampleStore();
  useTeamSync.setState({ cases: {} });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  resetTeamTest();
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
});

const wait = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{ui}</MemoryRouter>));
  await wait(30);
}
const shared = (c: CaseRecord): CaseRecord => ({ ...c, team: { id: TEAM, key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: Date.now(), hash: '', appliedSeq: 0 } });
async function putCase(team = false): Promise<CaseRecord> {
  let c = { ...blankCase(getSpecialty('endo')), id: 'own-1' };
  c.steps = { '0': [{ text: 'Access cavity', hl: false }] };
  if (team) c = shared(c);
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], past: [], future: [], loading: false, missing: false, save: 'saved' });
  return c;
}
/** What this device holds about the shared case: two colleagues, and (optionally) comments from them nobody has read. */
async function putTeamRow(unread = 0) {
  await db.teamCases.put({
    id: TEAM,
    roster: [
      { userId: 'lead-1', name: 'Me', role: 'lead', removedAt: null },
      { userId: 'u-a', name: 'Dr. A', role: 'contributor', removedAt: null },
      { userId: 'u-b', name: 'Dr. B', role: 'viewer', removedAt: null },
      { userId: 'u-c', name: 'Dr. C', role: 'viewer', removedAt: 5 },
    ],
    entries: Array.from({ length: unread }, (_, i) => ({ seq: i + 1, authorId: 'u-a', kind: 'comment', entry: { id: `e${i}`, type: 'comment', at: Date.now() + i, text: 'x' } })),
    seenAt: 0,
  });
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
async function openMenu() {
  const trigger = host!.querySelector('button')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
}
const chip = () => host!.querySelector<HTMLButtonElement>('[data-team-chip]');

describe('the case menu', () => {
  it('says "Share with colleagues" on a case that is not shared, and it opens the share step', async () => {
    setTeams(true);
    await putCase();
    await mount(<CaseMenu />);
    await openMenu();
    const item = menuItems().find((i) => i.textContent === 'Share with colleagues');
    expect(item).toBeDefined();
    await act(async () => item!.click());
    await wait(400);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Only the people you invite can open this case.');
    expect(dialog.textContent).toContain('Share this case with colleagues');
    expect(dialog.textContent).not.toMatch(/demo|preview|Google|not ready/i);
  });

  it('says "Team · 2" once the case is shared with two colleagues', async () => {
    setTeams(true);
    await putTeamRow();
    await putCase(true);
    await mount(<CaseMenu />);
    await wait(60);
    await openMenu();
    expect(menuItems().some((i) => i.textContent === 'Team · 2')).toBe(true);
  });

  it('has nothing of it when the switch is off: no menu item, no dialog', async () => {
    setTeams(false);
    await putCase(true);
    await mount(<CaseMenu />);
    await openMenu();
    expect(menuItems().length).toBeGreaterThan(3);
    expect(menuItems().some((i) => /colleague|Team/i.test(i.textContent ?? ''))).toBe(false);
    expect(document.body.textContent).not.toContain('Share this case with colleagues');
  });
});

describe('the "Shared · N" chip', () => {
  it('is on the case card and the list row of a shared case, with the number of colleagues', async () => {
    setTeams(true);
    await putTeamRow();
    const c = shared(await putCase());
    await mount(
      <>
        <CaseCard c={c} actions={actions} />
        <CaseRow c={c} actions={actions} />
      </>,
    );
    await wait(80);
    const chips = host!.querySelectorAll('[data-team-chip]');
    expect(chips).toHaveLength(2);
    expect([...chips].map((x) => x.textContent)).toEqual(['Shared · 2', 'Shared · 2']);
    // A button of its own, never inside the link that opens the case.
    expect([...chips].every((x) => !x.closest('a'))).toBe(true);
  });

  it('shows nothing for a case that is not shared, and nothing at all while the switch is off', async () => {
    setTeams(true);
    const plain = await putCase();
    await mount(<CaseCard c={plain} actions={actions} />);
    expect(chip()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    setTeams(false);
    await mount(<CaseCard c={shared(plain)} actions={actions} />);
    expect(chip()).toBeNull();
  });

  it('carries a badge with what colleagues did since the lead looked, and says so for a screen reader', async () => {
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow(3);
    const c = shared(await putCase());
    await mount(<TeamChip c={c} />);
    await wait(80);
    expect(chip()!.textContent).toContain('3');
    expect(chip()!.getAttribute('aria-label')).toBe('Shared with colleagues, 3 new. Open sharing.');
  });

  it('opens the sharing dialog (the hub for a shared case) when tapped, without opening the case', async () => {
    setTeams(true);
    await putTeamRow();
    const c = await putCase(true);
    await mount(
      <Routes>
        <Route path="/" element={<TeamChip c={c} />} />
      </Routes>,
    );
    await wait(60);
    await act(async () => chip()!.click());
    await wait(500);
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Team on this case');
  });

  it('gives focus back to the chip when the dialog is closed with the keyboard', async () => {
    setTeams(true);
    await putTeamRow();
    const c = await putCase(true);
    await mount(<TeamChip c={c} />);
    await wait(60);
    await act(async () => chip()!.focus());
    await act(async () => chip()!.click());
    await wait(500);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await wait(500);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setTeams(true);
    await putTeamRow();
    const c = shared(await putCase());
    await mount(<TeamChip c={c} />);
    await wait(80);
    expect(chip()!.textContent).toBe('مشتركة · 2');
  });
});

describe('the bar in the editor', () => {
  const state = (s: 'idle' | 'syncing' | 'waiting' | 'error' | 'ahead-elsewhere') => useTeamSync.setState({ cases: { 'own-1': { state: s, at: 1 } } });
  const bar = () => host!.querySelector<HTMLElement>('[data-team-bar]');

  it.each([
    ['waiting', 'You are offline. Colleagues will see your latest changes when you are back online.'],
    ['error', 'The shared copy could not be updated just now.'],
    ['ahead-elsewhere', 'Your other device has a newer copy of this case, so this device did not update the shared one.'],
  ] as const)('says "%s" in words, in a polite live region', async (s, words) => {
    setTeams(true);
    const c = shared(await putCase());
    state(s);
    await mount(<TeamSyncBar c={c} />);
    expect(bar()!.textContent).toContain(words);
    expect(bar()!.getAttribute('role')).toBe('status');
    expect(bar()!.getAttribute('aria-live')).toBe('polite');
    // A retry is offered unless the other device simply has the newer copy.
    expect(!!host!.querySelector('button')).toBe(s !== 'ahead-elsewhere');
  });

  it('draws nothing when everything is up to date, the case is not shared, or the switch is off', async () => {
    setTeams(true);
    const c = shared(await putCase());
    state('idle');
    await mount(<TeamSyncBar c={c} />);
    expect(bar()).toBeNull();
    await act(async () => root!.render(<MemoryRouter><TeamSyncBar c={{ ...c, team: undefined }} /></MemoryRouter>));
    state('waiting');
    expect(bar()).toBeNull();
    setTeams(false);
    await act(async () => root!.render(<MemoryRouter><TeamSyncBar c={c} /></MemoryRouter>));
    expect(bar()).toBeNull();
  });

  it('is in the editor under the header, together with the chip, for a shared case', async () => {
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow();
    const c = await putCase(true);
    state('waiting');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <MemoryRouter initialEntries={[`/cases/${c.id}/patient`]}>
          <Routes>
            <Route path="/cases/:id/:step?" element={<Editor />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    for (let t = 0; t < 4000 && !chip(); t += 50) await wait(50);
    expect(chip()).not.toBeNull();
    for (let t = 0; t < 4000 && !bar(); t += 50) await wait(50);
    expect(bar()!.textContent).toContain('You are offline');
    expect(host!.querySelector('header')!.contains(bar())).toBe(true);
  });
});
