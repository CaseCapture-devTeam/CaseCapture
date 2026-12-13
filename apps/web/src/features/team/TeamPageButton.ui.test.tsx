import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { TeamPageButton } from './TeamPageButton';
import { plugSampleStore, resetTeamTest, setTeams } from './testKit';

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
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
});
beforeEach(async () => {
  userId = `team-page-btn-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  plugSampleStore();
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

const wait = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function mount(c: CaseRecord) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/cases/own-1/journey']}>
        <Routes>
          <Route path="/cases/shared/:id" element={<div>team page of {TEAM}</div>} />
          <Route path="*" element={<TeamPageButton c={c} className="max-sm:w-full" />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await wait(30);
}
async function remount(c: CaseRecord) {
  await act(async () => root!.unmount());
  host!.remove();
  await mount(c);
}
const shared = (c: CaseRecord): CaseRecord => ({ ...c, team: { id: TEAM, key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: Date.now(), hash: '', appliedSeq: 0 } });
async function putCase(team = false): Promise<CaseRecord> {
  let c = { ...blankCase(getSpecialty('endo')), id: 'own-1' };
  if (team) c = shared(c);
  await db.cases.put(c);
  return c;
}
/** What this device holds about the shared case: one colleague, and (optionally) comments from them nobody has read. */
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
const button = () => host!.querySelector<HTMLButtonElement>('button');
const badge = () => host!.querySelector('[data-testid="team-page-badge"]');

describe('the journey step team button', () => {
  it('on a shared case it is "Team page" and takes the lead to the team page', async () => {
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow();
    await mount(await putCase(true));
    await wait(60);
    expect(button()!.textContent).toBe('Team page');
    expect(button()!.getAttribute('aria-label')).toBeNull();
    expect(badge()).toBeNull();
    await act(async () => button()!.click());
    await wait(30);
    expect(host!.textContent).toBe(`team page of ${TEAM}`);
  });

  it('shows how many things are new, and says so for a screen reader', async () => {
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow(3);
    await mount(await putCase(true));
    await wait(80);
    expect(badge()!.textContent).toBe('3');
    expect(button()!.getAttribute('aria-label')).toBe('Team page, 3 new');
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow(2);
    await mount(await putCase(true));
    await wait(80);
    expect(button()!.getAttribute('aria-label')).toBe('صفحة الفريق، 2 جديد');
    await putTeamRow(0);
    await remount(await putCase(true));
    await wait(60);
    expect(button()!.textContent).toBe('صفحة الفريق');
  });

  it('on a case that is not shared it is "Share with colleagues" and opens the sharing dialog', async () => {
    setTeams(true);
    await mount(await putCase());
    expect(button()!.textContent).toBe('Share with colleagues');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => button()!.click());
    // The dialog is its own chunk: the first time it takes a moment to arrive.
    for (let i = 0; i < 40 && !document.querySelector('[role="dialog"]'); i++) await wait(100);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Only the people you invite can open this case.');
    expect(dialog.textContent).toContain('Share this case with colleagues');
  });

  it('keeps the sharing dialog open when the case becomes shared (the button turns into "Team page" under it)', async () => {
    setTeams(true);
    const c = await putCase();
    await mount(c);
    await act(async () => button()!.click());
    for (let i = 0; i < 40 && !document.querySelector('[role="dialog"]'); i++) await wait(100);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    // Sharing succeeded: the same screen is drawn again with the case now carrying its team.
    const now = shared(c);
    await db.cases.put(now);
    await act(async () =>
      root!.render(
        <MemoryRouter initialEntries={['/cases/own-1/journey']}>
          <Routes>
            <Route path="/cases/shared/:id" element={<div>team page of {TEAM}</div>} />
            <Route path="*" element={<TeamPageButton c={now} className="max-sm:w-full" />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await wait(200);
    expect(host!.querySelector('[data-testid="team-page-open"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('says "Share with colleagues" in Arabic with the words the case menu uses', async () => {
    await i18n.changeLanguage('ar');
    setTeams(true);
    await mount(await putCase());
    expect(button()!.textContent).toBe('مشاركة مع الزملاء');
  });

  it('draws nothing while the owner team switch is off', async () => {
    setTeams(false);
    await mount(await putCase(true));
    expect(host!.querySelector('button')).toBeNull();
    await remount(await putCase(false));
    expect(host!.querySelector('button')).toBeNull();
  });
});
