import { afterEach, describe, expect, it, vi } from 'vitest';
import { pushSupport, pushSupportOf, readPushEnv, type PushEnv } from './support';

const full: PushEnv = { serviceWorker: true, pushManager: true, notification: true, ios: false, standalone: false };

describe('pushSupportOf', () => {
  it('is ok where the browser has a service worker, push and notifications', () => {
    expect(pushSupportOf(full)).toBe('ok');
  });

  it('needs the app on the Home Screen on an iPhone or iPad that opens it in Safari (even though Safari then has no push at all)', () => {
    expect(pushSupportOf({ ...full, ios: true, pushManager: false })).toBe('needs-install');
    expect(pushSupportOf({ ...full, ios: true, standalone: false })).toBe('needs-install');
  });

  it('is ok on an iPhone once the app runs from the Home Screen', () => {
    expect(pushSupportOf({ ...full, ios: true, standalone: true })).toBe('ok');
  });

  it('is unsupported on an installed iPhone app without push (an old iOS), and in any browser missing a piece', () => {
    expect(pushSupportOf({ ...full, ios: true, standalone: true, pushManager: false })).toBe('unsupported');
    expect(pushSupportOf({ ...full, serviceWorker: false })).toBe('unsupported');
    expect(pushSupportOf({ ...full, pushManager: false })).toBe('unsupported');
    expect(pushSupportOf({ ...full, notification: false })).toBe('unsupported');
  });
});

describe('readPushEnv / pushSupport in a browser', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'maxTouchPoints');
  });

  it('says unsupported in a browser without push (like this test one)', () => {
    expect(pushSupport()).toBe('unsupported');
  });

  it('sees an iPad that calls itself a Mac and is not installed', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15');
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    expect(readPushEnv().ios).toBe(true);
    expect(pushSupport()).toBe('needs-install');
  });
});
