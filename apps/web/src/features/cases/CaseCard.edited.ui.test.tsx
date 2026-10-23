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
const DAY = 86_400_000;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `case-card-edited-${++n}`;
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

/** A case the dentist last edited three days ago and the app saved by itself a moment ago (a page brought up to date). */
function savedByTheApp() {
  const c = blankCase(getSpecialty('endo'));
  const now = Date.now();
  c.updatedAt = now;
  c.editedAt = now - 3 * DAY;
  c.autoAt = now;
  return c;
}

describe('"last edited" on Home', () => {
  for (const [name, el] of [
    ['card', (c: ReturnType<typeof blankCase>) => <CaseCard c={c} actions={actions} />],
    ['row', (c: ReturnType<typeof blankCase>) => <CaseRow c={c} actions={actions} />],
  ] as const) {
    it(`the ${name} does not say "just now" for a case the app saved by itself`, async () => {
      await show(el(savedByTheApp()));
      expect(host!.textContent).toContain('3 d ago');
      expect(host!.textContent).not.toContain('just now');
    });

    it(`the ${name} says "just now" for a case the dentist edited a moment ago`, async () => {
      const c = blankCase(getSpecialty('endo'));
      c.updatedAt = Date.now();
      await show(el(c));
      expect(host!.textContent).toContain('just now');
    });

    it(`the ${name} of an older case (no memory of the edit) says what it always said`, async () => {
      const c = blankCase(getSpecialty('endo'));
      c.updatedAt = Date.now() - 2 * DAY;
      await show(el(c));
      expect(host!.textContent).toContain('2 d ago');
    });
  }
});
