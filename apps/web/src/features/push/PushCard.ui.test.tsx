import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useInstall } from '@/features/install/store';
import { $, button, click, flush, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PUSH_CARD_DISMISSED_KEY, PUSH_CARD_DONE_MS, PUSH_CARD_RETURN_MS, PushCard, dismissalHolds } from './PushCard';
import { usePush } from './store';

vi.mock('./api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

let userId = '';
let n = 0;
const turnOn = vi.fn();

beforeAll(setupDom);
beforeEach(async () => {
  userId = `push-card-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  turnOn.mockReset();
  usePush.setState({ state: 'off', checked: true, turnOn });
});
afterEach(async () => {
  vi.useRealTimers();
  unmount();
  closeUserDb();
  await deleteUserDb(userId);
});

const card = () => $('[data-testid="push-card"]');
const show = async () => {
  mount(<PushCard />);
  await flush(30);
};

describe('the ask', () => {
  it('is a friendly card with the reason, the privacy line, "Turn on notifications" and "Not now"', async () => {
    await show();
    expect(card()).not.toBeNull();
    expect(card()!.textContent).toContain('Get notified on this phone');
    expect(card()!.textContent).toContain('When your team, our support or your account has news, your phone tells you, even when CaseCapture is closed.');
    expect(card()!.textContent).toContain('A notification never contains patient details.');
    // not about team cases only
    expect(card()!.textContent).not.toMatch(/shared case|colleague/i);
    expect(button('Turn on notifications')).not.toBeNull();
    expect(button('Not now')).not.toBeNull();
    // a labelled region and 44px buttons (the shared Button primitive)
    expect(card()!.getAttribute('aria-labelledby')).toBeTruthy();
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(card()!.textContent).toContain('احصل على الإشعارات على هذا الهاتف');
    expect(card()!.textContent).toContain('عندما يكون هناك جديد من فريقك أو من الدعم لدينا أو في حسابك');
    expect(card()!.textContent).toContain('لا يحتوي الإشعار أبدًا على أي بيانات عن المريض.');
    expect(button('تشغيل الإشعارات')).not.toBeNull();
    expect(button('ليس الآن')).not.toBeNull();
  });

  it('waits until the first look at the phone is done, and shows nothing when the phone is on, blocked, cannot do it or is busy', async () => {
    usePush.setState({ checked: false });
    await show();
    expect(card()).toBeNull();
    unmount();
    for (const state of ['on', 'blocked', 'unsupported', 'working'] as const) {
      usePush.setState({ state, checked: true });
      await show();
      expect(card(), state).toBeNull();
      unmount();
    }
  });

  it('turns notifications on from the tap; then says so in one line and goes away', async () => {
    turnOn.mockImplementation(async () => {
      usePush.setState({ state: 'working' });
      await Promise.resolve();
      usePush.setState({ state: 'on' });
      return true;
    });
    await show();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => click(button('Turn on notifications')));
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect($('[data-testid="push-card-done"]')!.textContent).toBe('Notifications are on for this phone');
    expect($('[data-testid="push-card-done"]')!.getAttribute('role')).toBe('status');
    await act(async () => void vi.advanceTimersByTime(PUSH_CARD_DONE_MS + 10));
    expect($('[data-testid="push-card-done"]')).toBeNull();
    expect($('[data-testid="push-card"]')).toBeNull();
  });

  it('stays while the phone is being turned on, and goes away quietly when the dentist says no in the browser', async () => {
    let finish: (ok: boolean) => void = () => undefined;
    turnOn.mockImplementation(() => {
      usePush.setState({ state: 'working' });
      return new Promise<boolean>((r) => (finish = r));
    });
    await show();
    await act(async () => click(button('Turn on notifications')));
    expect(card()).not.toBeNull();
    expect(button('Not now')!.disabled).toBe(true);
    await act(async () => {
      usePush.setState({ state: 'blocked' });
      finish(false);
    });
    expect(card()).toBeNull();
    expect($('[data-testid="push-card-done"]')).toBeNull();
  });

  it('comes back to "ask" when turning on failed (the failure message is the store\'s)', async () => {
    turnOn.mockImplementation(async () => {
      usePush.setState({ state: 'working' });
      usePush.setState({ state: 'off' });
      return false;
    });
    await show();
    await act(async () => click(button('Turn on notifications')));
    expect(card()).not.toBeNull();
    expect(button('Turn on notifications')!.disabled).toBe(false);
  });
});

describe('"Not now"', () => {
  it('hides the card and remembers it for this dentist', async () => {
    await show();
    const before = Date.now();
    await act(async () => click(button('Not now')));
    expect(card()).toBeNull();
    await flush(20);
    expect(await kvGet<number>(PUSH_CARD_DISMISSED_KEY, 0)).toBeGreaterThanOrEqual(before);
    unmount();
    await show();
    expect(card()).toBeNull();
  });

  it('is respected for 30 days, then the card returns once more if the phone is still off', async () => {
    await kvSet(PUSH_CARD_DISMISSED_KEY, Date.now() - (PUSH_CARD_RETURN_MS - 24 * 3600 * 1000));
    await show();
    expect(card()).toBeNull();
    unmount();
    await kvSet(PUSH_CARD_DISMISSED_KEY, Date.now() - (PUSH_CARD_RETURN_MS + 24 * 3600 * 1000));
    await show();
    expect(card()).not.toBeNull();
  });

  it('is judged by dismissalHolds', () => {
    const now = 10 * PUSH_CARD_RETURN_MS;
    expect(dismissalHolds(0, now)).toBe(false);
    expect(dismissalHolds(undefined, now)).toBe(false);
    expect(dismissalHolds(now - 1000, now)).toBe(true);
    expect(dismissalHolds(now - PUSH_CARD_RETURN_MS, now)).toBe(false);
  });
});

describe('on an iPhone that has not installed the app', () => {
  beforeEach(() => {
    usePush.setState({ state: 'needs-install' });
    useInstall.setState({ how: 'ios', installed: false });
  });
  afterEach(() => useInstall.setState({ how: 'manual', installed: false }));

  it('asks to add CaseCapture to the Home Screen first, with the existing install steps behind "Show me how"', async () => {
    await show();
    expect(card()!.textContent).toContain('On an iPhone, add CaseCapture to your Home Screen first');
    expect(button('Turn on notifications')).toBeNull();
    await act(async () => click(button('Show me how')));
    await flush(30);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Tap the Share button');
    expect(turnOn).not.toHaveBeenCalled();
  });

  it('can be put away like the other card', async () => {
    await show();
    await act(async () => click(button('Not now')));
    expect(card()).toBeNull();
  });
});
