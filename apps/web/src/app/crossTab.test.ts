import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeBroadcastChannel } from '@/test/fakeBroadcast';
import { ACCOUNT_CHANNEL, postAccount, startCrossTab } from './crossTab';

let stop: (() => void) | null = null;
beforeEach(() => {
  FakeBroadcastChannel.reset();
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.unstubAllGlobals();
});

const flush = () => new Promise((r) => setTimeout(r, 0));
/** "Another tab": a second channel of the same name. */
function otherTab() {
  const ch = new FakeBroadcastChannel(ACCOUNT_CHANNEL);
  const heard: unknown[] = [];
  ch.onmessage = (ev) => heard.push(ev.data);
  return { ch, heard };
}

describe('tabs of one browser', () => {
  it('a change is announced to the other tabs with the account it belongs to, and not to this tab itself', async () => {
    const self = vi.fn();
    stop = startCrossTab('u1', { settings: self });
    const tab = otherTab();
    postAccount('settings');
    postAccount('library');
    await flush();
    expect(tab.heard).toEqual([
      { t: 'settings', userId: 'u1' },
      { t: 'library', userId: 'u1' },
    ]);
    expect(self).not.toHaveBeenCalled();
  });

  it('a message from another tab runs the matching handler, once', async () => {
    const handlers = { settings: vi.fn(), theme: vi.fn(), lang: vi.fn(), library: vi.fn() };
    stop = startCrossTab('u1', handlers);
    const tab = otherTab();
    tab.ch.postMessage({ t: 'theme', userId: 'u1' });
    tab.ch.postMessage({ t: 'lang', userId: 'u1' });
    await flush();
    expect(handlers.theme).toHaveBeenCalledTimes(1);
    expect(handlers.lang).toHaveBeenCalledTimes(1);
    expect(handlers.settings).not.toHaveBeenCalled();
    expect(handlers.library).not.toHaveBeenCalled();
  });

  it('ignores another account on the same browser, and anything that is not a known message', async () => {
    const handlers = { settings: vi.fn(), library: vi.fn() };
    stop = startCrossTab('u1', handlers);
    const tab = otherTab();
    tab.ch.postMessage({ t: 'settings', userId: 'someone-else' });
    tab.ch.postMessage({ t: 'unknown', userId: 'u1' });
    tab.ch.postMessage('hello');
    tab.ch.postMessage(null);
    await flush();
    expect(handlers.settings).not.toHaveBeenCalled();
    tab.ch.postMessage({ t: 'library', userId: 'u1' });
    await flush();
    expect(handlers.library).toHaveBeenCalledTimes(1);
  });

  it('a handler that fails does not stop the next message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const library = vi.fn();
    stop = startCrossTab('u1', {
      settings: () => {
        throw new Error('boom');
      },
      theme: () => Promise.reject(new Error('later boom')),
      library,
    });
    const tab = otherTab();
    tab.ch.postMessage({ t: 'settings', userId: 'u1' });
    tab.ch.postMessage({ t: 'theme', userId: 'u1' });
    tab.ch.postMessage({ t: 'library', userId: 'u1' });
    await flush();
    expect(library).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('stopping closes the channel: nothing more is heard or sent', async () => {
    const settings = vi.fn();
    stop = startCrossTab('u1', { settings });
    const tab = otherTab();
    stop();
    stop = null;
    tab.ch.postMessage({ t: 'settings', userId: 'u1' });
    postAccount('settings');
    await flush();
    expect(settings).not.toHaveBeenCalled();
    expect(tab.heard).toEqual([]);
  });

  it('starting again for another account replaces the first listener', async () => {
    const first = vi.fn();
    const second = vi.fn();
    startCrossTab('u1', { settings: first });
    stop = startCrossTab('u2', { settings: second });
    const tab = otherTab();
    tab.ch.postMessage({ t: 'settings', userId: 'u1' });
    tab.ch.postMessage({ t: 'settings', userId: 'u2' });
    await flush();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('where the browser has no BroadcastChannel everything is a quiet no-op', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(() => {
      stop = startCrossTab('u1', { settings: vi.fn() });
      postAccount('settings');
    }).not.toThrow();
  });

  it('posting before anything started does nothing', async () => {
    const tab = otherTab();
    postAccount('settings');
    await flush();
    expect(tab.heard).toEqual([]);
  });
});
