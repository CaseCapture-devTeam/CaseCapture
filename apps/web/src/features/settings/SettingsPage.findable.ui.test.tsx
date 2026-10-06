import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, settingsSaved, useSettings } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import SettingsPage from './SettingsPage';

vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p>account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p>support</p> }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p>drive</p> }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
beforeEach(async () => {
  userId = `settings-findable-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  localStorage.clear();
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.documentElement.dir = 'ltr';
  await settingsSaved();
  closeUserDb();
  await deleteUserDb(userId);
});

async function mountProfile() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/settings/profile']}>
        <Routes>
          <Route path="/settings/:tab?" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}
const sw = () => host!.querySelector('#profile-findable') as HTMLButtonElement;
const click = (el: Element) => act(async () => void (el as HTMLElement).click());

describe('Settings > Profile & branding: "Colleagues can find me by name"', () => {
  it('is a switch that starts ON, with the line that says exactly what colleagues see', async () => {
    await mountProfile();
    expect(sw().getAttribute('role')).toBe('switch');
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(sw().disabled).toBe(false);
    expect(host!.textContent).toContain('Colleagues can find me by name');
    expect(host!.textContent).toContain('Only your name, specialty and governorate are shown.');
  });

  it('turns off and on again, and writes the setting (so it is saved and sent to the account)', async () => {
    await mountProfile();
    await click(sw());
    expect(useSettings.getState().findable).toBe(false);
    expect(sw().getAttribute('aria-checked')).toBe('false');
    await settingsSaved();
    await click(sw());
    expect(useSettings.getState().findable).toBe(true);
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });

  it('shows the account\'s choice when it was already off', async () => {
    useSettings.setState({ findable: false });
    await mountProfile();
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mountProfile();
    expect(host!.textContent).toContain('يمكن للزملاء العثور عليّ بالاسم');
    expect(host!.textContent).toContain('يظهر اسمك وتخصصك ومحافظتك فقط.');
  });
});
