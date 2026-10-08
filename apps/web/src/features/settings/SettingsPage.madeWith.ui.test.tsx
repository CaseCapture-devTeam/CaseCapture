import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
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
  userId = `settings-made-with-${++n}`;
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

const licenceOf = (planId: string | null) => ({ plan: planId === null ? undefined : { id: planId, name: planId, billing: null }, features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } }) as unknown as LicenceClaims;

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
const sw = () => host!.querySelector('#profile-made-with') as HTMLButtonElement;
const click = (el: Element) => act(async () => void (el as HTMLElement).click());
const text = () => host!.textContent ?? '';

describe('Settings > Profile & branding: "Made with CaseCapture" in my files', () => {
  it('on the free trial the switch is shown ON and cannot be changed, with the trial hint', async () => {
    useSession.setState({ licence: licenceOf('trial') });
    useSettings.setState({ showMadeWith: false }); // whatever was stored, the trial always has the line
    await mountProfile();
    expect(sw()).not.toBeNull();
    expect(sw().getAttribute('role')).toBe('switch');
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(sw().disabled).toBe(true);
    expect(text()).toContain('Show ‘Made with CaseCapture’ in my files');
    expect(text()).toContain('Included with the free trial. Paid plans can turn it off.');
    expect(text()).not.toContain('A small line with a sign-up link');
    await click(sw());
    expect(useSettings.getState().showMadeWith).toBe(false); // untouched
  });

  it('on a paid plan it starts ON, turns off and on again, and writes the setting', async () => {
    useSession.setState({ licence: licenceOf('pro-monthly') });
    await mountProfile();
    expect(sw().disabled).toBe(false);
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(text()).toContain('A small line with a sign-up link at the end of your PowerPoint, PDF, web page and story pictures.');
    expect(text()).not.toContain('Included with the free trial');
    await click(sw());
    expect(useSettings.getState().showMadeWith).toBe(false);
    expect(sw().getAttribute('aria-checked')).toBe('false');
    await click(sw());
    expect(useSettings.getState().showMadeWith).toBe(true);
    expect(sw().getAttribute('aria-checked')).toBe('true');
  });

  it('counts made_with_off once when it is switched OFF, and nothing when it is switched back on', async () => {
    useSession.setState({ licence: licenceOf('pro-monthly') });
    await mountProfile();
    expect(track).not.toHaveBeenCalled();
    await click(sw()); // off
    expect(track.mock.calls).toEqual([['made_with_off']]);
    await click(sw()); // on again
    expect(track).toHaveBeenCalledTimes(1);
    await click(sw()); // off again: a new action
    expect(track).toHaveBeenCalledTimes(2);
  });

  it('counts nothing on the free trial, where the switch cannot be changed', async () => {
    useSession.setState({ licence: licenceOf('trial') });
    await mountProfile();
    await click(sw());
    expect(track).not.toHaveBeenCalled();
  });

  it('a paid plan that switched it off keeps it off when the page opens again', async () => {
    useSession.setState({ licence: licenceOf('pro-monthly') });
    useSettings.setState({ showMadeWith: false });
    await mountProfile();
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });

  it('is in Arabic, with the right-to-left page, and the same behaviour', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    useSession.setState({ licence: licenceOf('trial') });
    await mountProfile();
    expect(text()).toContain('أظهر «صُنع بواسطة CaseCapture» في ملفاتي');
    expect(text()).toContain('مشمول مع النسخة التجريبية المجانية. يمكن للخطط المدفوعة إيقافه.');
    expect(sw().disabled).toBe(true);
    expect(sw().getAttribute('aria-checked')).toBe('true');
    useSession.setState({ licence: licenceOf('pro-monthly') });
    await act(async () => void 0);
    expect(sw().disabled).toBe(false);
    expect(text()).toContain('سطر صغير فيه رابط للتسجيل');
  });

  it('the switch has a 44px touch area on touch screens', async () => {
    useSession.setState({ licence: licenceOf('pro-monthly') });
    await mountProfile();
    expect(sw().className).toContain('pointer-coarse:after:-inset-[10px]');
  });
});

describe('Settings > Profile: "E-mail me about shared cases"', () => {
  const teamsSwitch = () => host!.querySelector('#profile-team-emails') as HTMLButtonElement | null;
  const setTeams = (on: boolean) => {
    const g = { ...DEFAULT_GLOBAL_FEATURES, teams: on };
    useAppConfig.setState({ config: { globalFeatures: g } as never });
    useSession.setState({ licence: { ...licenceOf('pro-monthly'), globalFeatures: g } as never });
  };
  afterEach(() => useAppConfig.setState({ config: null }));

  it('is not there while the owner\'s team switch is off', async () => {
    setTeams(false);
    await mountProfile();
    expect(teamsSwitch()).toBeNull();
    expect(text()).not.toContain('E-mail me about shared cases');
  });

  it('is on by default, says when it e-mails, and turning it off and on writes the setting', async () => {
    setTeams(true);
    await mountProfile();
    expect(teamsSwitch()!.getAttribute('role')).toBe('switch');
    expect(teamsSwitch()!.getAttribute('aria-checked')).toBe('true');
    expect(text()).toContain('E-mail me about shared cases');
    expect(text()).toContain('When it is your turn or a colleague adds you. At most one e-mail per case a day.');
    await click(teamsSwitch()!);
    expect(useSettings.getState().teamEmails).toBe(false);
    expect(teamsSwitch()!.getAttribute('aria-checked')).toBe('false');
    await click(teamsSwitch()!);
    expect(useSettings.getState().teamEmails).toBe(true);
  });

  it('shows a saved "off" and reads in Arabic', async () => {
    setTeams(true);
    useSettings.setState({ teamEmails: false });
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mountProfile();
    expect(teamsSwitch()!.getAttribute('aria-checked')).toBe('false');
    expect(text()).toContain('راسلني بالبريد عن الحالات المشتركة');
    expect(text()).toContain('بريد واحد على الأكثر لكل حالة في اليوم');
  });
});
