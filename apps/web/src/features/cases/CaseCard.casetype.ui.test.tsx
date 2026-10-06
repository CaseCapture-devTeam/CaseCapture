import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { CaseCard, CaseRow, type CaseActions } from './CaseCard';
import { blankCase } from './repo';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const actions: CaseActions = { duplicate: vi.fn(), template: vi.fn(), trash: vi.fn() };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `case-card-casetype-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

async function show(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}

describe('case cards without a case type', () => {
  for (const [name, el] of [
    ['card', (c: ReturnType<typeof blankCase>) => <CaseCard c={c} actions={actions} />],
    ['row', (c: ReturnType<typeof blankCase>) => <CaseRow c={c} actions={actions} />],
  ] as const) {
    it(`the ${name} shows the specialty alone, with no stray dot`, async () => {
      await show(el(blankCase(getSpecialty('ortho'))));
      expect(host!.textContent).toContain('Orthodontics');
      expect(host!.textContent).not.toMatch(/Orthodontics\s*·/);
    });

    it(`the ${name} shows specialty and case type when there is one`, async () => {
      const c = blankCase(getSpecialty('ortho'));
      c.casetype = 'Class II';
      await show(el(c));
      expect(host!.textContent).toContain('Orthodontics · Class II');
    });
  }
});
