import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useInstall } from '@/features/install/store';
import { $, button, click, flush, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PUSH_CARD_DISMISSED_KEY, PUSH_CARD_RETURN_MS } from './PushCard';
import { PushWelcomeOffer } from './PushWelcomeOffer';
import { usePush } from './store';

vi.mock('./api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

let userId = '';
let n = 0;
const turnOn = vi.fn();
const onDone = vi.fn();

beforeAll(setupDom);
beforeEach(async () => {
  userId = `push-welcome-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  turnOn.mockReset();
  onDone.mockReset();
  usePush.setState({ state: 'off', checked: true, turnOn });
});
afterEach(async () => {
  unmount();
  closeUserDb();
  await deleteUserDb(userId);
});

const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
/** The offer waits for a quiet moment (it checks every half second), so a test gives it a little more than that. */
const show = async (path = '/') => {
  mount(
    <MemoryRouter initialEntries={[path]}>
      <PushWelcomeOffer onDone={onDone} />
    </MemoryRouter>,
  );
  await flush(30);
};
const opened = () => flush(700);
const closed = () => flush(450);

describe('the first-run step "Turn on notifications"', () => {
  it('asks in a friendly dialog with the reason, the privacy line, "Turn on notifications" and "Not now" and asks the phone NOTHING before a tap', async () => {
    await show();
    await opened();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Get notified on this phone');
    expect(dialog()!.textContent).toContain('When your team, our support or your account has news, your phone tells you, even when CaseCapture is closed.');
    expect(dialog()!.textContent).toContain('A notification never contains patient details.');
    expect(button('Turn on notifications')).not.toBeNull();
    expect(button('Not now')).not.toBeNull();
    expect(turnOn).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('turns notifications on from the tap, and then the welcome goes on', async () => {
    turnOn.mockImplementation(async () => {
      usePush.setState({ state: 'on' });
      return true;
    });
    await show();
    await opened();
    await act(async () => click(button('Turn on notifications')));
    expect(turnOn).toHaveBeenCalledTimes(1);
    await closed();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('also ends the step when the dentist says no in the browser (blocked) or turning on failed; the next step is not held back', async () => {
    turnOn.mockImplementation(async () => {
      usePush.setState({ state: 'blocked' });
      return false;
    });
    await show();
    await opened();
    await act(async () => click(button('Turn on notifications')));
    await closed();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('"Not now" asks nothing, remembers it (30 days, like the Home card) and goes on', async () => {
    await show();
    await opened();
    const before = Date.now();
    await act(async () => click(button('Not now')));
    expect(turnOn).not.toHaveBeenCalled();
    await closed();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(await kvGet<number>(PUSH_CARD_DISMISSED_KEY, 0)).toBeGreaterThanOrEqual(before);
  });

  it('closing the dialog (Escape) counts as "Not now"', async () => {
    await show();
    await opened();
    await act(async () => void dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await closed();
    expect(turnOn).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await show();
    await opened();
    expect(dialog()!.textContent).toContain('احصل على الإشعارات على هذا الهاتف');
    expect(dialog()!.textContent).toContain('لا يحتوي الإشعار أبدًا على أي بيانات عن المريض.');
    expect(button('تشغيل الإشعارات')).not.toBeNull();
    expect(button('ليس الآن')).not.toBeNull();
  });
});

describe('where it would not help it ends at once, without showing anything', () => {
  it.each(['unsupported', 'blocked', 'on'] as const)('%s', async (state) => {
    usePush.setState({ state });
    await show();
    expect(dialog()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
    await opened();
    expect(dialog()).toBeNull();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it('after a "Not now" in the last 30 days, but asks again once the 30 days are over', async () => {
    await kvSet(PUSH_CARD_DISMISSED_KEY, Date.now() - (PUSH_CARD_RETURN_MS - 24 * 3600 * 1000));
    await show();
    await opened();
    expect(dialog()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
    unmount();
    onDone.mockReset();
    await kvSet(PUSH_CARD_DISMISSED_KEY, Date.now() - (PUSH_CARD_RETURN_MS + 24 * 3600 * 1000));
    await show();
    await opened();
    expect(dialog()).not.toBeNull();
  });

  it('while the first look at the phone is still running it waits (a phone that already allowed it turns on by itself and is then not asked)', async () => {
    usePush.setState({ checked: false });
    await show();
    await opened();
    expect(dialog()).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => usePush.setState({ state: 'on', checked: true }));
    await flush(10);
    expect(dialog()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('never opens on top of the "How it works" story', async () => {
    await show('/how-it-works');
    await opened();
    expect(dialog()).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('on an iPhone that has not installed the app', () => {
  beforeEach(() => {
    usePush.setState({ state: 'needs-install' });
    useInstall.setState({ how: 'ios', installed: false });
  });
  afterEach(() => useInstall.setState({ how: 'manual', installed: false }));

  it('explains the Home Screen step first (the same wording and steps as the card) and never asks the phone', async () => {
    await show();
    await opened();
    expect(dialog()!.textContent).toContain('On an iPhone, add CaseCapture to your Home Screen first');
    expect(button('Turn on notifications')).toBeNull();
    await act(async () => click(button('Show me how')));
    await flush(30);
    expect(document.body.textContent).toContain('Tap the Share button');
    expect(turnOn).not.toHaveBeenCalled();
    expect($('[data-testid="push-welcome-privacy"]')).not.toBeNull();
  });

  it('"Not now" ends the step', async () => {
    await show();
    await opened();
    await act(async () => click(button('Not now')));
    await closed();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(turnOn).not.toHaveBeenCalled();
  });
});
