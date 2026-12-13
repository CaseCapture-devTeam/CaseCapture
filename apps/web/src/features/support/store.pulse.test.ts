import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ poll: vi.fn(), send: vi.fn(), quick: vi.fn(), sendImage: vi.fn(), attachment: vi.fn() }));
vi.mock('./api', () => ({ supportApi: api }));

import { applySupportSummary, openSupport, resetSupport, startSupportBackground, useSupport } from './store';

let stop: (() => void) | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  resetSupport();
  api.poll.mockReset().mockResolvedValue({ messages: [], thread: { status: 'open' }, hours: null, whatsapp: null, enabled: true, unread: 0 });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
afterEach(() => {
  stop?.();
  stop = null;
  resetSupport();
  vi.useRealTimers();
});

describe('the closed chat takes its numbers from the pulse', () => {
  it('writes unread, the on/off switch and the WhatsApp number, and marks the account', () => {
    applySupportSummary('u1', { unread: 3, enabled: false, whatsapp: '0100' });
    expect(useSupport.getState()).toMatchObject({ userId: 'u1', unread: 3, enabled: false, whatsapp: '0100', online: true });
  });

  it('does not overwrite the unread count while the panel is open (the open chat\'s own polling owns it)', async () => {
    applySupportSummary('u1', { unread: 1, enabled: true, whatsapp: null });
    openSupport();
    await vi.advanceTimersByTimeAsync(0);
    expect(useSupport.getState().unread).toBe(0);
    applySupportSummary('u1', { unread: 7, enabled: true, whatsapp: null });
    expect(useSupport.getState().unread).toBe(0);
  });

  it('another account on the same device starts clean', () => {
    applySupportSummary('u1', { unread: 4, enabled: true, whatsapp: 'x' });
    useSupport.setState({ messages: [{ id: 1 } as never] });
    applySupportSummary('u2', { unread: 1, enabled: true, whatsapp: null });
    expect(useSupport.getState()).toMatchObject({ userId: 'u2', unread: 1, messages: [] });
  });
});

describe('the old once-a-minute check is gone', () => {
  it('starting the background asks nothing and sets no timer, however long it waits', async () => {
    stop = startSupportBackground('u1');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(api.poll).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('coming back to a closed chat asks nothing (the pulse does it); an open chat looks again', async () => {
    stop = startSupportBackground('u1');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10);
    expect(api.poll).not.toHaveBeenCalled();
    openSupport();
    await vi.advanceTimersByTimeAsync(10);
    api.poll.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10);
    expect(api.poll).toHaveBeenCalledTimes(1);
  });

  it('the account stays when the background starts after the pulse already wrote', () => {
    applySupportSummary('u1', { unread: 6, enabled: true, whatsapp: null });
    stop = startSupportBackground('u1');
    expect(useSupport.getState().unread).toBe(6);
  });
});
