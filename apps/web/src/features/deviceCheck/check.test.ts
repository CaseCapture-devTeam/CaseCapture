import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_PROBE_URL, HIGH_USED_SHARE, LOW_FREE_BYTES, SLOW_NETWORK_MS, dataWarnings, evaluate, isHuaweiLike, persistAsked, requestPersistence, timeRequest, type DeviceFacts } from './check';
import { BANNER_EVERY_MS, bannerDue } from './store';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const ANDROID = 'Mozilla/5.0 (Linux; Android 12; K) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';

const facts = (over: Partial<DeviceFacts> = {}): DeviceFacts => ({
  persisted: true,
  persistAsked: false,
  usedBytes: 200 * MB,
  quotaBytes: 20 * GB,
  notification: 'granted',
  pushSupport: 'ok',
  installed: true,
  ua: ANDROID,
  model: '',
  ours: null,
  google: null,
  storageTest: null,
  ...over,
});
const line = (f: DeviceFacts, id: string) => evaluate(f).find((l) => l.id === id);

describe('the device check rules', () => {
  it('a healthy installed device has only ticks and nothing that touches the cases', () => {
    const lines = evaluate(facts());
    expect(lines.map((l) => [l.id, l.status])).toEqual([
      ['persistent', 'ok'],
      ['space', 'ok'],
      ['notifications', 'ok'],
      ['installed', 'ok'],
    ]);
    expect(dataWarnings(lines)).toEqual([]);
  });

  it('storage that is not promised is a warning about the cases (asked or not asked yet); unknown is only a note', () => {
    expect(line(facts({ persisted: false }), 'persistent')).toMatchObject({ status: 'warn', variant: 'no', affectsData: true });
    expect(line(facts({ persisted: false, persistAsked: true }), 'persistent')).toMatchObject({ status: 'warn', variant: 'noAsked', affectsData: true });
    expect(line(facts({ persisted: null }), 'persistent')).toMatchObject({ status: 'info', affectsData: false });
  });

  it('room: low free space, or almost full, is a warning about the cases; plenty is a tick; unknown is a note', () => {
    expect(line(facts({ usedBytes: 100 * MB, quotaBytes: 100 * MB + LOW_FREE_BYTES - 1 }), 'space')).toMatchObject({ status: 'warn', variant: 'low', affectsData: true });
    expect(line(facts({ usedBytes: Math.ceil(10 * GB * HIGH_USED_SHARE) + MB, quotaBytes: 10 * GB }), 'space')).toMatchObject({ status: 'warn', affectsData: true });
    expect(line(facts({ usedBytes: 5 * GB, quotaBytes: 10 * GB }), 'space')).toMatchObject({ status: 'ok', params: { free: '5.0 GB', used: '5.0 GB' } });
    expect(line(facts({ usedBytes: null }), 'space')).toMatchObject({ status: 'info' });
  });

  it('notifications: only the state is read. Blocked warns (not about the cases), not asked yet is a note, an iPhone tab needs the installed app', () => {
    expect(line(facts({ notification: 'denied' }), 'notifications')).toMatchObject({ status: 'warn', variant: 'blocked', affectsData: false });
    expect(line(facts({ notification: 'default' }), 'notifications')).toMatchObject({ status: 'info', variant: 'ask' });
    expect(line(facts({ notification: 'default', pushSupport: 'needs-install' }), 'notifications')).toMatchObject({ status: 'info', variant: 'needsInstall' });
    expect(line(facts({ notification: 'unsupported' }), 'notifications')).toMatchObject({ status: 'info', variant: 'unsupported' });
  });

  it('a browser tab: install is advised; on an iPhone or iPad it is about the cases (Safari clears a site not opened for a week)', () => {
    expect(line(facts({ installed: false }), 'installed')).toMatchObject({ status: 'warn', variant: 'no', affectsData: false });
    expect(line(facts({ installed: false, ua: IPHONE }), 'installed')).toMatchObject({ status: 'warn', variant: 'iosTab', affectsData: true });
    expect(line(facts({ installed: null }), 'installed')).toMatchObject({ status: 'info' });
  });

  it('the connection line appears only when it was measured; slow (over 3 s) or no answer is a warning, naming which', () => {
    expect(line(facts(), 'network')).toBeUndefined();
    expect(line(facts({ ours: { ms: 200 }, google: { ms: 900 } }), 'network')).toMatchObject({ status: 'ok', params: { ours: '0.2', google: '0.9' } });
    expect(line(facts({ ours: { ms: 200 }, google: { ms: SLOW_NETWORK_MS + 1 } }), 'network')).toMatchObject({ status: 'warn', variant: 'google' });
    expect(line(facts({ ours: { ms: SLOW_NETWORK_MS + 500 }, google: { ms: 200 } }), 'network')).toMatchObject({ status: 'warn', variant: 'ours' });
    expect(line(facts({ ours: { ms: null }, google: { ms: null } }), 'network')).toMatchObject({ status: 'warn', variant: 'both', params: { ours: '-', google: '-' } });
    // Exactly 3 s is still fine.
    expect(line(facts({ ours: { ms: SLOW_NETWORK_MS }, google: { ms: SLOW_NETWORK_MS } }), 'network')).toMatchObject({ status: 'ok' });
    // A slow connection is never a warning about the cases.
    expect(dataWarnings(evaluate(facts({ ours: { ms: null }, google: { ms: null } })))).toEqual([]);
  });

  it('the storage speed comes from the storage test and only when it was run', () => {
    expect(line(facts(), 'storageSpeed')).toBeUndefined();
    expect(line(facts({ storageTest: { verdict: 'fast', pictureMs: 12, at: 1 } }), 'storageSpeed')).toMatchObject({ status: 'ok' });
    expect(line(facts({ storageTest: { verdict: 'allSlow', pictureMs: 900, at: 1 } }), 'storageSpeed')).toMatchObject({ status: 'warn', variant: 'slow', params: { pictureMs: 900 } });
    expect(line(facts({ storageTest: { verdict: 'picturesStuck', pictureMs: 0, at: 1 } }), 'storageSpeed')).toMatchObject({ status: 'warn', variant: 'stuck' });
  });

  it('a Huawei, Honor or HarmonyOS device gets its guide (from the user agent or the model the client hints give)', () => {
    expect(isHuaweiLike('Mozilla/5.0 (Linux; Android 10; HarmonyOS; NOH-AN00) HuaweiBrowser/14.0')).toBe(true);
    expect(isHuaweiLike(ANDROID, 'HUAWEI MatePad T10')).toBe(true);
    expect(isHuaweiLike(ANDROID, 'SM-T500')).toBe(false);
    expect(line(facts({ ua: 'Mozilla/5.0 (Linux; Android 10; HarmonyOS) HuaweiBrowser/14' }), 'huawei')).toMatchObject({ status: 'info', variant: 'guide' });
    expect(line(facts(), 'huawei')).toBeUndefined();
  });
});

describe('the home banner: only for the cases, at most once a week', () => {
  const now = 1_000_000_000_000;
  const risky = evaluate(facts({ persisted: false }));
  const slowOnly = evaluate(facts({ ours: { ms: null }, google: { ms: null }, notification: 'denied' }));
  it('speaks only about a warning that puts the cases at risk', () => {
    expect(bannerDue(null, null, now)).toBe(false);
    expect(bannerDue(evaluate(facts()), null, now)).toBe(false);
    expect(bannerDue(slowOnly, null, now)).toBe(false);
    expect(bannerDue(risky, null, now)).toBe(true);
  });
  it('after it was closed it stays quiet for a week, then comes back if the warning is still there', () => {
    expect(bannerDue(risky, now - 60_000, now)).toBe(false);
    expect(bannerDue(risky, now - BANNER_EVERY_MS + 1, now)).toBe(false);
    expect(bannerDue(risky, now - BANNER_EVERY_MS, now)).toBe(true);
  });
});

describe('asking the browser', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('asks once and remembers that it asked; a browser without the question is null, and it never throws', async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } });
    expect(persistAsked()).toBe(false);
    expect(await requestPersistence()).toBe(true);
    expect(persistAsked()).toBe(true);
    vi.stubGlobal('navigator', { ...navigator, storage: {} });
    expect(await requestPersistence()).toBeNull();
    vi.stubGlobal('navigator', { ...navigator, storage: { persist: () => Promise.reject(new Error('no')) } });
    expect(await requestPersistence()).toBeNull();
  });

  it('times a request: the time it took, or null when it failed, answered with an error or took too long', async () => {
    const ok = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
    const t = await timeRequest('/health', 1000, ok);
    expect(t.ms).not.toBeNull();
    expect(ok).toHaveBeenCalledWith('/health', expect.objectContaining({ cache: 'no-store' }));
    expect((await timeRequest('/health', 1000, (async () => new Response('', { status: 503 })) as unknown as typeof fetch)).ms).toBeNull();
    expect((await timeRequest('/health', 1000, (async () => Promise.reject(new TypeError('failed'))) as unknown as typeof fetch)).ms).toBeNull();
    const never = ((_url: string, init?: RequestInit) => new Promise((_ok, no) => init?.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;
    expect((await timeRequest('/health', 30, never)).ms).toBeNull();
  });

  it('the Google probe is a small public file of Google Drive on the address the app is already allowed to reach', () => {
    expect(GOOGLE_PROBE_URL.startsWith('https://www.googleapis.com/')).toBe(true);
  });
});
