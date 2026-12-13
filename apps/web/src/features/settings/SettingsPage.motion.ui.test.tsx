import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { MOTION_KEY, getMotionSetting, setMotionSetting } from '@/features/motion/motion';
import { setPrefChangeHandler } from '@/features/prefs/changes';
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
  userId = `settings-motion-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  localStorage.clear();
  setMotionSetting('auto', { fromAccount: true });
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.documentElement.dir = 'ltr';
  setPrefChangeHandler(null);
  setMotionSetting('auto', { fromAccount: true });
  useSession.setState({ licence: null });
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
const motionGroup = (): HTMLElement => {
  const label = [...host!.querySelectorAll('label')].find((l) => l.textContent === i18n.t('settings.motion'))!;
  return label.parentElement!.parentElement!.querySelector('[role="radiogroup"]') as HTMLElement;
};
const radios = () => [...motionGroup().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const checked = () => radios().find((r) => r.getAttribute('aria-checked') === 'true')?.textContent;

describe('Settings > Profile: Motion, next to the theme', () => {
  it('offers Auto, Full, Gentle and Off, Auto first, with a plain hint', async () => {
    await mountProfile();
    expect(radios().map((r) => r.textContent)).toEqual(['Auto', 'Full', 'Gentle', 'Off']);
    expect(checked()).toBe('Auto');
    expect(host!.textContent).toContain('Motion');
    expect(host!.textContent).toContain('Auto follows your phone: if your phone asks for less motion, the app keeps moving, only more gently.');
    // it sits in the Appearance group, right after the theme
    const labels = [...host!.querySelectorAll('label')].map((l) => l.textContent);
    expect(labels.indexOf('Motion')).toBe(labels.indexOf('Theme') + 1);
    // 44 px targets on touch screens come from the shared control
    for (const r of radios()) expect(r.className).toContain('pointer-coarse:min-h-11');
  });

  it('choosing one saves it on the device, writes data-motion on the page and tells the account', async () => {
    const changed = vi.fn();
    setPrefChangeHandler(changed);
    await mountProfile();
    await act(async () => radios()[3]!.click()); // Off
    expect(getMotionSetting()).toBe('off');
    expect(localStorage.getItem(MOTION_KEY)).toBe('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    expect(checked()).toBe('Off');
    expect(changed).toHaveBeenCalledWith('motionMode');
    await act(async () => radios()[2]!.click()); // Gentle
    expect(document.documentElement.getAttribute('data-motion')).toBe('gentle');
    expect(checked()).toBe('Gentle');
    await act(async () => radios()[0]!.click()); // Auto
    expect(getMotionSetting()).toBe('auto');
    expect(checked()).toBe('Auto');
  });

  it('shows what the account or another tab chose (a live value)', async () => {
    await mountProfile();
    await act(async () => setMotionSetting('gentle', { fromAccount: true }));
    expect(checked()).toBe('Gentle');
  });

  it('is in natural Arabic, and the control stays a labelled radio group', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mountProfile();
    expect(radios().map((r) => r.textContent)).toEqual(['تلقائي', 'كاملة', 'هادئة', 'بدون']);
    expect(host!.textContent).toContain('الحركة');
    expect(host!.textContent).toContain('الوضع التلقائي يتبع هاتفك');
    await act(async () => radios()[3]!.click());
    expect(getMotionSetting()).toBe('off');
    expect(checked()).toBe('بدون');
  });

  it('has the same words in both languages (no missing translation keys)', async () => {
    for (const lng of ['en', 'ar']) {
      await i18n.changeLanguage(lng);
      for (const k of ['motion', 'motionAuto', 'motionFull', 'motionGentle', 'motionOff', 'motionHint']) {
        expect(i18n.exists(`settings.${k}`), `${lng} ${k}`).toBe(true);
        expect(i18n.t(`settings.${k}`)).not.toBe(`settings.${k}`);
      }
    }
  });
});
