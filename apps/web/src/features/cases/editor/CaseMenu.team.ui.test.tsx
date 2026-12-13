import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { plugSampleStore, resetTeamTest, setTeams } from '@/features/team/testKit';
import { blankCase } from '../repo';
import { CaseMenu } from './CaseMenu';

/** The editor's "…" menu: a shared case gets "Team page" right before the item that manages the sharing; the sharing item stays. */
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
  userId = `case-menu-team-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  plugSampleStore();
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

const wait = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const shared = (c: CaseRecord): CaseRecord => ({ ...c, team: { id: TEAM, key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: Date.now(), hash: '', appliedSeq: 0 } });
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
async function show(c: CaseRecord) {
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], past: [], future: [], loading: false, missing: false, save: 'saved' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${c.id}/steps`]}>
        <Routes>
          <Route path="/cases/shared/:id" element={<div>team page of {TEAM}</div>} />
          <Route path="*" element={<CaseMenu />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await wait(40);
}
const labels = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent);
const item = (re: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => re.test(i.textContent ?? ''));
async function openMenu() {
  const trigger = host!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
  await wait(20);
}
const base = () => ({ ...blankCase(getSpecialty('ortho')), id: 'own-1' });

describe('the editor case menu and the team', () => {
  it('a shared case: "Team page" comes right before the sharing item, and the sharing item stays', async () => {
    setTeams(true);
    await putTeamRow();
    await show(shared(base()));
    await openMenu();
    const all = labels();
    expect(all).toContain('Team page');
    expect(all).toContain('Team · 1');
    expect(all.indexOf('Team page')).toBe(all.indexOf('Team · 1') - 1);
  });

  it('choosing "Team page" goes to the team page; choosing the sharing item still opens the sharing dialog', async () => {
    setTeams(true);
    await show(shared(base()));
    await openMenu();
    await act(async () => item(/^Team page/)!.click());
    await wait(40);
    expect(host!.textContent).toBe(`team page of ${TEAM}`);
  });

  it('the sharing item still opens the sharing dialog', async () => {
    setTeams(true);
    await show(shared(base()));
    await openMenu();
    await act(async () => item(/^Team$/)!.click());
    for (let i = 0; i < 40 && !document.querySelector('[role="dialog"]'); i++) await wait(100);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(host!.textContent).not.toContain('team page of');
  });

  it('shows a count of what is new, as words for a screen reader too', async () => {
    setTeams(true);
    useSession.setState({ user: { id: 'lead-1', name: 'Me' } as never });
    await putTeamRow(2);
    await show(shared(base()));
    await wait(80);
    await openMenu();
    const row = item(/^Team page/)!;
    expect(row.querySelector('[data-testid="team-page-menu-badge"]')!.textContent).toBe('2');
    expect(row.querySelector('.sr-only')!.textContent).toBe(' 2 new');
  });

  it('a case that is not shared yet has "Share with colleagues" and no "Team page"', async () => {
    setTeams(true);
    await show(base());
    await openMenu();
    expect(labels()).toContain('Share with colleagues');
    expect(labels()).not.toContain('Team page');
  });

  it('nothing about the team while the owner team switch is off', async () => {
    setTeams(false);
    await show(shared(base()));
    await openMenu();
    expect(labels().join('|')).not.toMatch(/Team|colleagues/);
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setTeams(true);
    await show(shared(base()));
    await openMenu();
    expect(labels()).toContain('صفحة الفريق');
    expect(labels().some((l) => l?.startsWith('الفريق'))).toBe(true);
  });
});
