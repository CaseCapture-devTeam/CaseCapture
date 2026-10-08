import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { putPushBodySchema } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { FakeSub, OTHER_SERVER_KEY, SERVER_KEY, installPushWorld, keyBytes, removePushWorld, world } from './pushHarness';

const mocks = vi.hoisted(() => ({ key: vi.fn(), put: vi.fn(), remove: vi.fn(), toast: vi.fn() }));
vi.mock('./api', () => ({ pushApi: { key: mocks.key, put: mocks.put, remove: mocks.remove } }));
vi.mock('@/ui/overlays', () => ({ toast: mocks.toast }));

import { PUSH_ENABLED_KEY, usePush } from './store';
import { kvGet, kvSet } from '@/storage/db';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `push-store-${++n}`;
  await openUserDb(userId);
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.key.mockResolvedValue(SERVER_KEY);
  mocks.put.mockImplementation(async () => void world.calls.push('put'));
  mocks.remove.mockImplementation(async () => void world.calls.push('remove'));
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  removePushWorld();
  usePush.getState().reset();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('turn on', () => {
  it('asks the browser first, then subscribes with the server key bytes and registers the subscription in the shape of the contract', async () => {
    installPushWorld({ permission: 'default', answer: 'granted' });
    usePush.getState().reset();
    expect(usePush.getState().state).toBe('off');

    const ok = await usePush.getState().turnOn();

    expect(ok).toBe(true);
    expect(usePush.getState().state).toBe('on');
    expect(world.calls).toEqual(['permission', 'subscribe', 'put']);
    const options = world.registration.pushManager.subscribe.mock.calls[0]![0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(options.userVisibleOnly).toBe(true);
    expect([...options.applicationServerKey]).toEqual([...keyBytes(1)]);
    const body = mocks.put.mock.calls[0]![0];
    expect(putPushBodySchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ endpoint: world.sub!.endpoint, keys: world.sub!.toJSON().keys, lang: 'en' });
    expect(await kvGet(PUSH_ENABLED_KEY, false)).toBe(true);
  });

  it('sends the app language (Arabic)', async () => {
    installPushWorld({ permission: 'default' });
    usePush.getState().reset();
    await i18n.changeLanguage('ar');
    await usePush.getState().turnOn();
    expect(mocks.put.mock.calls[0]![0].lang).toBe('ar');
  });

  it('becomes "blocked" when the dentist says no, and asks the server for nothing', async () => {
    installPushWorld({ permission: 'default', answer: 'denied' });
    usePush.getState().reset();
    expect(await usePush.getState().turnOn()).toBe(false);
    expect(usePush.getState().state).toBe('blocked');
    expect(mocks.key).not.toHaveBeenCalled();
    expect(world.registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('stays "off" when the question is closed without an answer', async () => {
    installPushWorld({ permission: 'default', answer: 'default' });
    usePush.getState().reset();
    expect(await usePush.getState().turnOn()).toBe(false);
    expect(usePush.getState().state).toBe('off');
  });

  it('shows a quiet message, leaves no subscription behind and falls back to "off" when the server fails', async () => {
    installPushWorld({ permission: 'default' });
    usePush.getState().reset();
    mocks.put.mockRejectedValue(new Error('500'));
    expect(await usePush.getState().turnOn()).toBe(false);
    expect(usePush.getState().state).toBe('off');
    expect(world.sub).toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith('Could not turn on notifications. Please try again.', { tone: 'error' });
  });

  it('never throws when the key is missing or the browser refuses to subscribe', async () => {
    installPushWorld({ permission: 'default' });
    usePush.getState().reset();
    mocks.key.mockRejectedValue(new Error('offline'));
    await expect(usePush.getState().turnOn()).resolves.toBe(false);
    mocks.key.mockResolvedValue(SERVER_KEY);
    world.registration.pushManager.subscribe.mockRejectedValue(new Error('AbortError'));
    await expect(usePush.getState().turnOn()).resolves.toBe(false);
    expect(mocks.toast).toHaveBeenCalledTimes(2);
  });

  it('waits for the app to settle on a first visit, then says to try again in a minute (no error, nothing left behind)', async () => {
    installPushWorld({ permission: 'default', hasRegistration: false });
    (navigator.serviceWorker as unknown as { ready: Promise<unknown> }).ready = new Promise(() => undefined);
    usePush.getState().reset();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const run = usePush.getState().turnOn();
      await vi.advanceTimersByTimeAsync(44_000);
      expect(usePush.getState().state).toBe('working');
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await run).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    expect(usePush.getState().state).toBe('off');
    expect(mocks.key).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith('CaseCapture is still getting ready on this phone. Try again in a minute.');
  });

  it('does nothing where it cannot work', async () => {
    usePush.setState({ state: 'unsupported' });
    expect(await usePush.getState().turnOn()).toBe(false);
    usePush.setState({ state: 'needs-install' });
    expect(await usePush.getState().turnOn()).toBe(false);
    expect(mocks.key).not.toHaveBeenCalled();
  });
});

describe('turn off', () => {
  it('removes the device from the account, then from the browser, and remembers it', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    usePush.setState({ state: 'on' });
    const sub = world.sub!;
    await usePush.getState().turnOff();
    expect(mocks.remove).toHaveBeenCalledWith(sub.endpoint);
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(usePush.getState().state).toBe('off');
    expect(await kvGet(PUSH_ENABLED_KEY, true)).toBe(false);
  });

  it('still stops listening when the server cannot be reached', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    usePush.setState({ state: 'on' });
    mocks.remove.mockRejectedValue(new Error('offline'));
    const sub = world.sub!;
    await usePush.getState().turnOff();
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(usePush.getState().state).toBe('off');
  });
});

describe('start-up sync', () => {
  it('registers a live subscription again (so the server learns it is still there, and the language) without asking anything or subscribing again', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    usePush.getState().reset();
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('on');
    expect(usePush.getState().checked).toBe(true);
    expect(world.requestPermission).not.toHaveBeenCalled();
    expect(world.registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(mocks.put.mock.calls[0]![0].endpoint).toBe(world.sub!.endpoint);
  });

  it('subscribes again when the server key changed, and registers the new endpoint', async () => {
    const old = new FakeSub(keyBytes(3));
    installPushWorld({ permission: 'granted', sub: old });
    usePush.getState().reset();
    mocks.key.mockResolvedValue(SERVER_KEY);
    await usePush.getState().sync();
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(world.registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect([...(world.registration.pushManager.subscribe.mock.calls[0]![0] as { applicationServerKey: Uint8Array }).applicationServerKey]).toEqual([...keyBytes(1)]);
    expect(mocks.put.mock.calls[0]![0].endpoint).toBe(world.sub!.endpoint);
    expect(world.sub).not.toBe(old);
    expect(usePush.getState().state).toBe('on');
  });

  it('retries once when the browser refuses the new key while the old subscription is still around', async () => {
    const old = new FakeSub(keyBytes(3));
    installPushWorld({ permission: 'granted', sub: old });
    usePush.getState().reset();
    mocks.key.mockResolvedValue(OTHER_SERVER_KEY === SERVER_KEY ? SERVER_KEY : SERVER_KEY);
    const pm = world.registration.pushManager;
    pm.subscribe.mockRejectedValueOnce(new Error('InvalidStateError'));
    pm.getSubscription.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValue(null);
    await usePush.getState().sync();
    expect(pm.subscribe).toHaveBeenCalledTimes(2);
    expect(usePush.getState().state).toBe('on');
  });

  it('quietly resumes after a fresh sign-in on a phone that already allowed it, when this account had it on', async () => {
    installPushWorld({ permission: 'granted', sub: null });
    usePush.getState().reset();
    await kvSet(PUSH_ENABLED_KEY, true);
    await usePush.getState().sync();
    expect(world.requestPermission).not.toHaveBeenCalled();
    expect(world.registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(usePush.getState().state).toBe('on');
  });

  // THE RULE CHANGED (notifications are on by default): this used to be "leaves a phone alone when this account never turned it on". A missing note now means ON.
  it('ON BY DEFAULT: the browser allowed it and this account has no note yet, so the phone subscribes and registers by itself (without asking anything)', async () => {
    installPushWorld({ permission: 'granted', sub: null });
    usePush.getState().reset();
    expect(await kvGet<boolean | 'unset'>(PUSH_ENABLED_KEY, 'unset')).toBe('unset');
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('on');
    expect(usePush.getState().checked).toBe(true);
    expect(world.requestPermission).not.toHaveBeenCalled();
    expect(world.registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(putPushBodySchema.safeParse(mocks.put.mock.calls[0]![0]).success).toBe(true);
    // and it is remembered, so a switch-off later is a real choice
    expect(await kvGet(PUSH_ENABLED_KEY, false)).toBe(true);
  });

  it('a SECOND ACCOUNT on the same phone (no note of its own) now subscribes and takes the endpoint over from the first account', async () => {
    // the phone still holds the subscription the first account made (the server moves an endpoint to whoever registers it last)
    const first = new FakeSub(keyBytes(1));
    installPushWorld({ permission: 'granted', sub: first });
    usePush.getState().reset();
    expect(await kvGet<boolean | 'unset'>(PUSH_ENABLED_KEY, 'unset')).toBe('unset');
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('on');
    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(mocks.put.mock.calls[0]![0].endpoint).toBe(first.endpoint);
    expect(world.requestPermission).not.toHaveBeenCalled();
  });

  it('an explicit off (the Settings switch turned it off for this account) keeps it off: nothing is subscribed, registered or asked', async () => {
    installPushWorld({ permission: 'granted', sub: null });
    usePush.getState().reset();
    await kvSet(PUSH_ENABLED_KEY, false);
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('off');
    expect(usePush.getState().checked).toBe(true);
    expect(mocks.key).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
    expect(world.registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(world.requestPermission).not.toHaveBeenCalled();
  });

  it('switching off in Settings and starting again does not switch it back on by itself', async () => {
    installPushWorld({ permission: 'default', answer: 'granted' });
    usePush.getState().reset();
    await usePush.getState().turnOn();
    await usePush.getState().turnOff();
    expect(usePush.getState().state).toBe('off');
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('off');
    expect(world.sub).toBeNull();
  });

  it('a browser that blocked notifications stays blocked: nothing is subscribed even though the note is missing', async () => {
    installPushWorld({ permission: 'denied', sub: null });
    usePush.getState().reset();
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('blocked');
    expect(mocks.key).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("never asks the browser's question on its own: permission \"default\" stays off, whatever the note says", async () => {
    installPushWorld({ permission: 'default' });
    usePush.getState().reset();
    await kvSet(PUSH_ENABLED_KEY, true);
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('off');
    expect(world.requestPermission).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('says "off" without calling the server when the dentist was never asked, and "blocked" when the browser says no', async () => {
    installPushWorld({ permission: 'default' });
    usePush.getState().reset();
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('off');
    expect(mocks.put).not.toHaveBeenCalled();
    world.permission = 'denied';
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('blocked');
  });

  it('says "unsupported" without touching anything where the browser has no push', async () => {
    usePush.getState().reset();
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('unsupported');
    expect(usePush.getState().checked).toBe(true);
  });

  it('keeps what is true on the device when the server cannot be reached', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    usePush.getState().reset();
    mocks.key.mockRejectedValue(new Error('offline'));
    await usePush.getState().sync();
    expect(usePush.getState().state).toBe('on');
    expect(usePush.getState().checked).toBe(true);
  });

  it('runs one look at a time', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    usePush.getState().reset();
    await Promise.all([usePush.getState().sync(), usePush.getState().sync()]);
    expect(mocks.put).toHaveBeenCalledTimes(1);
  });
});

describe('a stop and a start straight after each other', () => {
  it('still finishes the look, so the ask card is not held back', async () => {
    installPushWorld({ permission: 'default' });
    usePush.getState().reset();
    void usePush.getState().sync();
    usePush.getState().reset();
    expect(usePush.getState().checked).toBe(false);

    await usePush.getState().sync();

    expect(usePush.getState().checked).toBe(true);
    expect(usePush.getState().state).toBe('off');
  });
});

describe('sign-out', () => {
  it('removes this device from the account first and then from the browser', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    const sub = world.sub!;
    sub.unsubscribe.mockImplementation(async () => {
      world.calls.push('unsubscribe');
      return true;
    });
    await usePush.getState().forgetForSignOut();
    expect(world.calls).toEqual(['remove', 'unsubscribe']);
    expect(mocks.remove).toHaveBeenCalledWith(sub.endpoint);
  });

  it('still unsubscribes when the server cannot be reached, and does nothing without a subscription', async () => {
    installPushWorld({ permission: 'granted', sub: new FakeSub(keyBytes(1)) });
    mocks.remove.mockRejectedValue(new Error('offline'));
    const sub = world.sub!;
    await usePush.getState().forgetForSignOut();
    expect(sub.unsubscribe).toHaveBeenCalled();
    mocks.remove.mockClear();
    await usePush.getState().forgetForSignOut();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
