import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import SettingsPage from './SettingsPage';

vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p>account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p>support</p> }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p>drive</p> }));
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

let root: Root | null = null;
let host: HTMLElement | null = null;
// Flipping the switch saves the setting to the signed-in dentist's database, so each test works in its own (an unopened database makes that save reject).
let userId = '';
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
beforeEach(async () => {
  track.mockClear();
  userId = `settings-whatsapp-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  localStorage.clear();
  // a tablet / desktop: the Profile & branding section is shown straight away
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.documentElement.dir = 'ltr';
  useSession.setState({ licence: null });
  // let the last save (started without waiting) finish before its database goes away
  await new Promise((r) => setTimeout(r, 20));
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
const text = () => host!.textContent ?? '';

const field = () => host!.querySelector('#profile-whatsapp') as HTMLInputElement;
const type = async (el: HTMLInputElement, value: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const blur = (el: HTMLElement) =>
  act(async () => {
    el.focus();
    el.blur();
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });

describe('Settings > Profile & branding: the clinic WhatsApp number', () => {
  it('shows the field with its hint, empty at first, always left to right', async () => {
    await mountProfile();
    expect(field()).not.toBeNull();
    expect(field().value).toBe('');
    expect(field().dir).toBe('ltr');
    expect(text()).toContain('Clinic WhatsApp number');
    expect(text()).toContain('Used for the ‘I have a question’ button on your patients’ pages.');
    expect(host!.querySelector('label[for="profile-whatsapp"]')).not.toBeNull();
  });

  it('keeps what is typed while typing and saves the tidy number when the box is left', async () => {
    await mountProfile();
    await type(field(), '0100 123 4567');
    expect(field().value).toBe('0100 123 4567');
    expect(useSettings.getState().clinicWhatsApp).toBe('');
    await blur(field());
    expect(useSettings.getState().clinicWhatsApp).toBe('+201001234567');
    expect(field().value).toBe('+201001234567');
  });

  it('does not refuse a number from another country', async () => {
    await mountProfile();
    await type(field(), '+966 55 123 4567');
    await blur(field());
    expect(useSettings.getState().clinicWhatsApp).toBe('+966551234567');
  });

  it('clears the number when the box is emptied or holds no digit', async () => {
    useSettings.setState({ clinicWhatsApp: '+201001234567' });
    await mountProfile();
    expect(field().value).toBe('+201001234567');
    await type(field(), 'none');
    await blur(field());
    expect(useSettings.getState().clinicWhatsApp).toBe('');
  });

  it('is in Arabic for an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    await mountProfile();
    expect(text()).toContain('رقم واتساب العيادة');
    expect(text()).toContain('عندي سؤال');
    await i18n.changeLanguage('en');
  });
});
