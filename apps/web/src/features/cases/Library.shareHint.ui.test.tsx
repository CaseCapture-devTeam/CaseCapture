import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import Library from './Library';

/** "Share a case" on the Home rewards card leads here (`/cases?hint=share`): one calm line says what to do, and a tap on its close button removes it. */
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `library-hint-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{`${loc.pathname}${loc.search}`}</p>;
}

async function open(url: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Library />
        <Where />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 50)));
}
const hint = () => host!.querySelector<HTMLElement>('[data-testid="library-share-hint"]');

describe('the case library hint after "Share a case"', () => {
  it('shows the hint for ?hint=share, in English, and its close button removes it and the address part', async () => {
    await open('/cases?hint=share');
    expect(hint()!.textContent).toContain('Open a case and tap Share to send it to a colleague.');
    const close = hint()!.querySelector<HTMLButtonElement>('button')!;
    expect(close.getAttribute('aria-label')).toBe('Close this tip');
    await act(async () => close.click());
    expect(hint()).toBeNull();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/cases');
  });

  it('is in Arabic when the app is', async () => {
    await i18n.changeLanguage('ar');
    await open('/cases?hint=share');
    expect(hint()!.textContent).toContain('افتح حالة واضغط مشاركة');
  });

  it('shows nothing on the plain library or for any other value', async () => {
    await open('/cases');
    expect(hint()).toBeNull();
    await act(async () => root?.unmount());
    host!.remove();
    await open('/cases?hint=other');
    expect(hint()).toBeNull();
  });
});
