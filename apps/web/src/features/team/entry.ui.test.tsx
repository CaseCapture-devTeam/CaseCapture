import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { CaseMenu } from '@/features/cases/editor/CaseMenu';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { plugSampleStore, resetTeamTest, setTeams } from './testKit';

const events = vi.hoisted(() => ({ trackStatusChanged: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));

/** Where the team feature can be reached from: the case menu and Settings > Data. With the owner's switch off, neither shows anything of it. */

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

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
  userId = `team-entry-${++n}`;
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
});

const wait = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{ui}</MemoryRouter>));
  await wait(30);
}
async function putCase() {
  const c = { ...blankCase(getSpecialty('endo')), id: 'own-1' };
  c.steps = { '0': [{ text: 'Access cavity', hl: false }] };
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], past: [], future: [], loading: false, missing: false, save: 'saved' });
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
async function openMenu() {
  const trigger = host!.querySelector('button')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
}

describe('the case menu', () => {
  it('has "Invite a colleague" on the dentist\'s own case when the team switch is on, and it opens the invite dialog', async () => {
    setTeams(true);
    await putCase();
    await mount(<CaseMenu />);
    await openMenu();
    const item = menuItems().find((i) => i.textContent === 'Invite a colleague');
    expect(item).toBeDefined();
    await act(async () => item!.click());
    await wait(300);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Team sharing is being prepared. This is a preview.');
    expect(dialog.textContent).toContain('Obturation & restore');
  });

  it('has nothing of it when the switch is off: no menu item, no dialog', async () => {
    setTeams(false);
    await putCase();
    await mount(<CaseMenu />);
    await openMenu();
    expect(menuItems().length).toBeGreaterThan(3);
    expect(menuItems().some((i) => /colleague/i.test(i.textContent ?? ''))).toBe(false);
    expect(document.body.textContent).not.toContain('Team sharing');
  });
});
