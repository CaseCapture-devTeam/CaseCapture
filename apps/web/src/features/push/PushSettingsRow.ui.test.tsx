import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import i18n from '@/i18n';
import { $, click, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PushSettingsRow } from './PushSettingsRow';
import { usePush, type PushState } from './store';

vi.mock('./api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

const turnOn = vi.fn(async () => true);
const turnOff = vi.fn(async () => undefined);

beforeAll(setupDom);
beforeEach(async () => {
  await i18n.changeLanguage('en');
  turnOn.mockClear();
  turnOff.mockClear();
  usePush.setState({ state: 'off', checked: true, turnOn, turnOff });
});
afterEach(() => unmount());

const toggle = () => $<HTMLButtonElement>('#profile-push')!;
const hint = () => $('[data-testid="settings-push-hint"]')!.textContent;
const row = (state: PushState) => {
  usePush.setState({ state });
  mount(<PushSettingsRow />);
};

describe('Settings: "Notifications on this phone"', () => {
  it('is a switch with the label, the state line and the privacy sentence', () => {
    row('off');
    expect($('[data-testid="settings-push"]')!.textContent).toContain('Notifications on this phone');
    expect(toggle().getAttribute('role')).toBe('switch');
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(toggle().disabled).toBe(false);
    expect(hint()).toBe('Switch this on to hear from your team, our support and your account, even when CaseCapture is closed.');
    expect($('[data-testid="settings-push"]')!.textContent).toContain('A notification never contains patient details.');
  });

  it('turns on from the tap and off from the next one', async () => {
    row('off');
    await act(async () => click(toggle()));
    expect(turnOn).toHaveBeenCalledTimes(1);
    unmount();
    row('on');
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(hint()).toBe('This phone tells you when your team, our support or your account has news, even when CaseCapture is closed.');
    await act(async () => click(toggle()));
    expect(turnOff).toHaveBeenCalledTimes(1);
  });

  it('says why it cannot be switched on, and cannot be tapped, when the browser has no notifications', () => {
    row('unsupported');
    expect(hint()).toBe('This browser cannot show notifications.');
    expect(toggle().disabled).toBe(true);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('asks for the Home Screen first on an iPhone that has not installed the app', () => {
    row('needs-install');
    expect(hint()).toBe('On an iPhone or iPad, add CaseCapture to your Home Screen first. Then open it from there and switch this on.');
    expect(toggle().disabled).toBe(true);
  });

  it('explains how to allow it again when the browser blocks it', () => {
    row('blocked');
    expect(hint()).toBe("Notifications are blocked for CaseCapture in this browser. Allow them in the browser's site settings, then switch this on.");
    expect(toggle().disabled).toBe(true);
  });

  it('is disabled while it is working', () => {
    row('working');
    expect(toggle().disabled).toBe(true);
    expect(hint()).toBe('One moment…');
  });

  it('follows the store when the state changes under it', () => {
    row('off');
    act(() => usePush.setState({ state: 'on' }));
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    row('blocked');
    expect($('[data-testid="settings-push"]')!.textContent).toContain('الإشعارات على هذا الهاتف');
    expect(hint()).toContain('الإشعارات محظورة');
  });
});
