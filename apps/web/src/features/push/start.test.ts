import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { base64UrlToBytes, sameBytes } from './bytes';
import { keyBytes, toB64Url } from './pushHarness';

vi.mock('./api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

import { startPush, stopPush } from './start';
import { usePush } from './store';

const sync = vi.fn(async () => undefined);
let stop: (() => void) | null = null;

beforeEach(async () => {
  sync.mockClear();
  usePush.setState({ sync, state: 'on', checked: true });
  await i18n.changeLanguage('en');
});
afterEach(() => {
  stop?.();
  stop = null;
  stopPush();
  vi.useRealTimers();
});

describe('startPush', () => {
  it('looks at the phone at once, again when the language changes (only while it is on), and stops cleanly', async () => {
    stop = startPush();
    expect(sync).toHaveBeenCalledTimes(1);
    await i18n.changeLanguage('ar');
    expect(sync).toHaveBeenCalledTimes(2);
    usePush.setState({ state: 'off' });
    await i18n.changeLanguage('en');
    expect(sync).toHaveBeenCalledTimes(2);
    stop();
    stop = null;
    usePush.setState({ state: 'on' });
    await i18n.changeLanguage('ar');
    expect(sync).toHaveBeenCalledTimes(2);
    expect(usePush.getState().checked).toBe(false);
  });

  it('looks again when the app comes back to the front, but not more than once a minute', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    stop = startPush();
    expect(sync).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sync).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-01-01T10:01:30Z'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('starting again replaces the first run (an account switch)', () => {
    startPush();
    stop = startPush();
    expect(sync).toHaveBeenCalledTimes(2);
  });
});

describe('bytes', () => {
  it('reads URL-safe base64 with and without padding', () => {
    const bytes = keyBytes(7);
    const text = toB64Url(bytes);
    expect(text).toHaveLength(87);
    expect([...base64UrlToBytes(text)]).toEqual([...bytes]);
    expect([...base64UrlToBytes('-_8')]).toEqual([251, 255]);
  });

  it('compares bytes of a buffer or a view', () => {
    const a = keyBytes(1);
    expect(sameBytes(a.buffer.slice(0) as ArrayBuffer, a)).toBe(true);
    expect(sameBytes(a, a)).toBe(true);
    expect(sameBytes(keyBytes(3), a)).toBe(false);
    expect(sameBytes(null, a)).toBe(false);
    expect(sameBytes(new Uint8Array(3), a)).toBe(false);
  });
});
