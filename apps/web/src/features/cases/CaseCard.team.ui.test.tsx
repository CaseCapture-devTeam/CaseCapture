import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { plugSampleStore, resetTeamTest, setTeams } from '@/features/team/testKit';
import { CaseCard, CaseRow, type CaseActions } from './CaseCard';
import { useCaseActions } from './useCaseActions';
import { useShareFromMenu } from '@/features/team/useShareFromMenu';
import { blankCase } from './repo';
import Library from './Library';

/** The case "…" menu of the library (card and row): "Team page" for a shared case, "Share with colleagues" for one that is not shared yet, both only while the team switch is on. */
vi.setConfig({ testTimeout: 20000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const TEAM = 'TTTTTTTTTTTTTTTT';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
});
beforeEach(async () => {
  userId = `case-card-team-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  plugSampleStore();
  useSession.setState({ online: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  resetTeamTest();
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
});

const wait = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const plain = (id = 'own-1'): CaseRecord => ({ ...blankCase(getSpecialty('endo')), id });
const shared = (c: CaseRecord): CaseRecord => ({ ...c, team: { id: TEAM, key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: Date.now(), hash: '', appliedSeq: 0 } });
const trashed = (c: CaseRecord): CaseRecord => ({ ...c, deletedAt: Date.now() });
async function putTeamRow(unread = 0) {
  await db.teamCases.put({
    id: TEAM,
    roster: [
      { userId: 'lead-1', name: 'Me', role: 'lead', removedAt: null },
      { userId: 'u-a', name: 'Dr. A', role: 'contributor', removedAt: null },
    ],
    entries: Array.from({ length: unread }, (_, i) => ({ seq: i + 1, authorId: 'u-a', kind: 'comment', entry: { id: `e${i}`, type: 'comment', at: Date.now() + i, text: 'x' } })),
    seenAt: 0,
  });
}
const actions = () => ({
  duplicate: vi.fn(),
  template: vi.fn(),
  trash: vi.fn(),
  teamPage: vi.fn(),
  shareTeam: vi.fn(),
});
async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={['/cases']}>{node}</MemoryRouter>));
  await wait(40);
}
const labels = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent);
const item = (re: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => re.test(i.textContent ?? ''));
async function openMenu() {
  const trigger = host!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
  await wait(20);
}

describe.each([
  ['card', (c: CaseRecord, a: CaseActions) => <CaseCard c={c} actions={a} />],
  ['row', (c: CaseRecord, a: CaseActions) => <CaseRow c={c} actions={a} />],
] as const)('the case menu of a %s', (_name, draw) => {
  it('a shared case offers "Team page" (and not "Share with colleagues"), and choosing it goes to the team page', async () => {
    setTeams(true);
    const a = actions();
    const c = shared(plain());
    await mount(draw(c, a));
    await openMenu();
    expect(labels()).toEqual(['Duplicate', 'New case from this', 'Team page', 'Move to trash']);
    await act(async () => item(/Team page/)!.click());
    await wait(20);
    expect(a.teamPage).toHaveBeenCalledWith(c);
    expect(a.shareTeam).not.toHaveBeenCalled();
  });

  it('a case that is not shared offers "Share with colleagues", and choosing it asks the page to open the sharing dialog', async () => {
    setTeams(true);
    const a = actions();
    const c = plain();
    await mount(draw(c, a));
    await openMenu();
    expect(labels()).toContain('Share with colleagues');
    expect(labels()).not.toContain('Team page');
    await act(async () => item(/Share with colleagues/)!.click());
    await wait(20);
    expect(a.shareTeam).toHaveBeenCalledWith(c);
    expect(a.teamPage).not.toHaveBeenCalled();
  });

  it('is as it was while the owner team switch is off', async () => {
    setTeams(false);
    await mount(draw(shared(plain()), actions()));
    await openMenu();
    expect(labels()).toContain('Duplicate');
    expect(labels().join('|')).not.toMatch(/Team page|colleagues/);
  });

  it('a case in the trash has neither', async () => {
    setTeams(true);
    await mount(draw(trashed(shared(plain())), actions()));
    await openMenu();
    expect(labels().join('|')).not.toMatch(/Team page|colleagues/);
    expect(labels()).toEqual(['Restore', 'Delete forever']);
  });

  it('draws nothing for a page that cannot take the action', async () => {
    setTeams(true);
    const bare = actions();
    delete (bare as Partial<CaseActions>).teamPage;
    delete (bare as Partial<CaseActions>).shareTeam;
    await mount(draw(plain(), bare));
    await openMenu();
    expect(labels().join('|')).not.toMatch(/Team page|colleagues/);
  });

  it('shows how many things are new as a small count, and says it in words for a screen reader', async () => {
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow(3);
    await mount(draw(shared(plain()), actions()));
    await wait(80);
    await openMenu();
    const it_ = item(/Team page/)!;
    expect(it_.querySelector('[data-testid="team-page-menu-badge"]')!.textContent).toBe('3');
    expect(it_.querySelector('[data-testid="team-page-menu-badge"]')!.getAttribute('aria-hidden')).toBe('true');
    expect(it_.querySelector('.sr-only')!.textContent).toBe(' 3 new');
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setTeams(true);
    await mount(draw(shared(plain('a')), actions()));
    await openMenu();
    expect(labels()).toContain('صفحة الفريق');
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await wait(40);
    await act(async () => root!.unmount());
    host!.remove();
    await mount(draw(plain('b'), actions()));
    await openMenu();
    expect(labels()).toContain('مشاركة مع الزملاء');
  });
});

/** The page with its real actions, as the library and the home page build them. */
function Page({ cases }: { cases: CaseRecord[] }) {
  const base = useCaseActions();
  const teamShare = useShareFromMenu();
  const a = { ...base, shareTeam: teamShare.share };
  return (
    <>
      {cases.map((c) => (
        <CaseCard key={c.id} c={c} actions={a} />
      ))}
      {teamShare.dialog}
    </>
  );
}
const dialog = () => document.querySelector('[role="dialog"]');

describe('the page that builds the actions', () => {
  it('"Team page" goes to the team page of that case', async () => {
    setTeams(true);
    await mount(
      <Routes>
        <Route path="/cases/shared/:id" element={<div>team page of {TEAM}</div>} />
        <Route path="*" element={<Page cases={[shared(plain())]} />} />
      </Routes>,
    );
    await openMenu();
    await act(async () => item(/Team page/)!.click());
    await wait(40);
    expect(host!.textContent).toBe(`team page of ${TEAM}`);
  });

  it('"Share with colleagues" opens ONE sharing dialog for that case, which stays mounted (closed) afterwards so focus can go back', async () => {
    setTeams(true);
    const a = plain('one');
    const b = plain('two');
    await db.cases.bulkPut([a, b]);
    await mount(<Page cases={[a, b]} />);
    expect(dialog()).toBeNull();
    const triggers = host!.querySelectorAll<HTMLButtonElement>('button[aria-label="More"]');
    expect(triggers).toHaveLength(2);
    await act(async () => void triggers[1]!.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    await wait(20);
    await act(async () => item(/Share with colleagues/)!.click());
    for (let i = 0; i < 40 && !dialog(); i++) await wait(100);
    expect(dialog()!.textContent).toContain('Share this case with colleagues');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  it('draws no dialog at all while the owner team switch is off', async () => {
    setTeams(false);
    await mount(<Page cases={[plain()]} />);
    await openMenu();
    expect(labels().join('|')).not.toMatch(/colleagues/);
    expect(dialog()).toBeNull();
  });
});

describe('the library page', () => {
  async function library(cases: CaseRecord[]) {
    await db.cases.bulkPut(cases);
    await mount(
      <Routes>
        <Route path="/cases/shared/:id" element={<div>team page of {TEAM}</div>} />
        <Route path="*" element={<Library />} />
      </Routes>,
    );
    for (let i = 0; i < 40 && host!.querySelectorAll('button[aria-label="More"]').length < cases.length; i++) await wait(50);
  }

  it('a shared case opens its team page; a case not shared yet opens the sharing dialog (loaded with the whole case: nothing to wait for)', async () => {
    setTeams(true);
    const own = plain('own');
    const team = shared(plain('team'));
    await library([own, team]);
    const triggers = () => [...host!.querySelectorAll<HTMLButtonElement>('button[aria-label="More"]')];
    expect(triggers()).toHaveLength(2);
    // find the card of each case by its link
    const triggerOf = (id: string) => host!.querySelector(`a[href="/cases/${id}"]`)!.closest('article')!.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
    await act(async () => void triggerOf('own').dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    await wait(20);
    expect(labels()).toContain('Share with colleagues');
    expect(labels()).not.toContain('Team page');
    await act(async () => item(/Share with colleagues/)!.click());
    for (let i = 0; i < 40 && !dialog(); i++) await wait(100);
    expect(dialog()!.textContent).toContain('Share this case with colleagues');
  });

  it('the shared case goes to its team page from the menu', async () => {
    setTeams(true);
    const team = shared(plain('team'));
    await library([team]);
    await openMenu();
    await act(async () => item(/Team page/)!.click());
    await wait(40);
    expect(host!.textContent).toBe(`team page of ${TEAM}`);
  });

  it('the trash lists no team items', async () => {
    setTeams(true);
    await library([plain('own')]);
    const trashBtn = [...host!.querySelectorAll('button')].find((b) => /^Trash$/i.test(b.textContent ?? ''))!;
    await db.cases.put(trashed(plain('gone')));
    await act(async () => trashBtn.click());
    await wait(300); // (the library reads again a moment after a change: lib/liveQuery)
    await openMenu();
    expect(labels().join('|')).not.toMatch(/Team page|colleagues/);
  });
});
