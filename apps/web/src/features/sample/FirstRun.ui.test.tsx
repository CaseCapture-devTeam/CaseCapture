import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { openSample } from './install';
import { FirstRun } from './FirstRun';

vi.mock('./install', () => ({ openSample: vi.fn(async (sp: string) => `case-${sp}`) }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let dbId = '';
let n = 0;

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname}</output>;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  dbId = `first-run-${++n}`;
  await openUserDb(dbId);
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  useSettings.setState({ defaultSpecialty: null, recentSpecialties: [], loaded: false, onboarded: false } as never);
  useSession.setState({ status: 'signedIn', user: { id: 'u1', mainSpecialty: null } as never });
  vi.mocked(openSample).mockClear();
  vi.mocked(openSample).mockImplementation(async (sp: string) => `case-${sp}`);
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(dbId);
});

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/first-run']}>
        <Where />
        <Routes>
          <Route path="/first-run" element={<FirstRun />} />
          <Route path="/cases/:id/photos" element={<p data-testid="editor">editor</p>} />
          <Route path="/" element={<p data-testid="home">home</p>} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const where = () => host!.querySelector('[data-testid="where"]')!.textContent;

describe('the first run after sign-up', () => {
  it('opens the sample case in the specialty picked before sign-up, then lands in its editor', async () => {
    sessionStorage.setItem('cc.sp', 'ortho');
    await mount();
    expect(openSample).toHaveBeenCalledWith('ortho', 'en');
    expect(where()).toBe('/cases/case-ortho/photos');
    expect(host!.querySelector('[data-testid="editor"]')).not.toBeNull();
  });

  it('marks the story seen once settings have loaded, so the film does not auto-open later', async () => {
    await mount();
    expect(useSettings.getState().onboarded).toBe(false);
    await act(async () => useSettings.setState({ loaded: true } as never));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(useSettings.getState().onboarded).toBe(true);
  });

  it('falls back to Home when the sample cannot be made', async () => {
    vi.mocked(openSample).mockRejectedValueOnce(new Error('no sample'));
    await mount();
    expect(where()).toBe('/');
  });
});
