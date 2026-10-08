import { create } from 'zustand';
import { putPushBodySchema, type PushLang, type PutPushBody } from '@casecapture/shared';
import i18n from '@/i18n';
import { kvGet, kvSet } from '@/storage/db';
import { toast } from '@/ui/overlays';
import { pushApi } from './api';
import { base64UrlToBytes, sameBytes } from './bytes';
import { pushSupport } from './support';

/**
 * Phone notifications for every dentist (team cases, support replies, payments and the plan, rewards), per DEVICE (not a synced preference): this browser's push subscription, registered with the server for the signed-in
 * dentist. The sentences and the showing of a notification are in `public/push-sw.js`; this file is the switch.
 *
 *  - unsupported / needs-install : the device cannot (yet): see `support.ts`
 *  - off      : could be turned on
 *  - on       : this device has a subscription and the server knows it
 *  - blocked  : the dentist said no in the browser: only the browser's site settings can undo that
 *  - working  : turning on or off right now
 *
 * Nothing here throws into the screens: a failure becomes a quiet "could not turn on" message and the state falls back to what is true.
 */
export type PushState = 'unsupported' | 'needs-install' | 'off' | 'on' | 'blocked' | 'working';

/**
 * Per dentist (each account has its own on-device database): the note of the Settings switch. `false` = this account switched the phone's alerts OFF, so nothing is
 * ever subscribed for it by itself. `true` = on. A MISSING note means ON: notifications are on by default, so a phone whose browser already allowed them subscribes
 * and registers by itself at the next start (`sync`). The browser's own question is still only ever asked from a tap.
 */
export const PUSH_ENABLED_KEY = 'push.enabled';
/** How long to wait for the app's service worker to become ready before giving up (it is not running in development). */
const READY_WAIT_MS = 5000;
/** A tap on "Turn on" waits longer: on a first visit the app is still being saved to the phone, and that can take a minute. */
const TURN_ON_WAIT_MS = 45_000;

const appLang = (): PushLang => (i18n.language === 'ar' ? 'ar' : 'en');

/** What is true of this device before anything is asked of the server. */
export function baseState(): PushState {
  const s = pushSupport();
  if (s !== 'ok') return s;
  return Notification.permission === 'denied' ? 'blocked' : 'off';
}

/** The app's service worker registration, once it is active (waits a few seconds for it; null when there is none). */
async function registration(waitMs = READY_WAIT_MS): Promise<ServiceWorkerRegistration | null> {
  const sw = navigator.serviceWorker;
  const existing = await sw.getRegistration().catch(() => undefined);
  if (existing?.active) return existing;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ready = await Promise.race([sw.ready.catch(() => null), new Promise<null>((r) => (timer = setTimeout(() => r(null), waitMs)))]);
  clearTimeout(timer);
  return ready;
}

/** The registration if there is one right now (never waits): enough for finding and removing a subscription. */
async function existingRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    return (await navigator.serviceWorker.getRegistration()) ?? null;
  } catch {
    return null;
  }
}

/** A subscription made with the server's current key: the one we have if it matches, otherwise a new one (an old one with another key is dropped first). */
async function subscribeWith(reg: ServiceWorkerRegistration, current: PushSubscription | null, key: Uint8Array<ArrayBuffer>): Promise<PushSubscription> {
  const have = current?.options?.applicationServerKey;
  if (current && (have == null || sameBytes(have, key))) return current;
  if (current) await current.unsubscribe().catch(() => false);
  const make = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    return await make();
  } catch (e) {
    // A browser can refuse a new key while a subscription made with the old one is still around: remove it and try once more.
    const left = await reg.pushManager.getSubscription();
    if (!left) throw e;
    await left.unsubscribe().catch(() => false);
    return make();
  }
}

/** Tell the server about this device (also refreshes when it was last seen and the language it should be worded in). */
async function register(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  const body: PutPushBody = putPushBodySchema.parse({ endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth }, lang: appLang() });
  await pushApi.put(body);
}

interface PushStore {
  state: PushState;
  /** False until the first look at this device (and the server) has finished: the ask card waits for it, so it never flashes up for a phone that is already on. */
  checked: boolean;
  /** Must run from a tap: asks the browser for permission, subscribes and registers. Resolves true when the phone is on. */
  turnOn: () => Promise<boolean>;
  turnOff: () => Promise<void>;
  /** App start for a signed-in dentist (and when the language or the browser's permission changes): make the server and this device agree. */
  sync: () => Promise<void>;
  /** Sign-out: remove this device from the account, then from the browser. Call it BEFORE the session pass is dropped. */
  forgetForSignOut: () => Promise<void>;
  reset: () => void;
}

let syncRun: Promise<void> | null = null;

export const usePush = create<PushStore>((set, get) => ({
  state: baseState(),
  checked: false,

  async turnOn() {
    const now = get().state;
    if (now === 'working' || now === 'on' || now === 'unsupported' || now === 'needs-install') return now === 'on';
    set({ state: 'working' });
    let sub: PushSubscription | null = null;
    try {
      // The permission question comes first and straight from the tap: some browsers refuse it after a wait.
      const answer = await Notification.requestPermission();
      if (answer !== 'granted') {
        set({ state: answer === 'denied' ? 'blocked' : 'off' });
        return false;
      }
      const reg = await registration(TURN_ON_WAIT_MS);
      if (!reg) {
        // Nothing is wrong: the app has not finished settling on this phone yet. Allowed already, so the next tap asks nothing.
        set({ state: baseState() });
        toast(i18n.t('push.notReady'));
        return false;
      }
      const key = base64UrlToBytes(await pushApi.key());
      sub = await subscribeWith(reg, await reg.pushManager.getSubscription(), key);
      await register(sub);
      await kvSet(PUSH_ENABLED_KEY, true).catch(() => undefined);
      set({ state: 'on', checked: true });
      return true;
    } catch (e) {
      console.warn('Push: could not turn on', e instanceof Error ? e.message : e);
      // Do not leave a subscription behind that the server does not know.
      await sub?.unsubscribe().catch(() => false);
      set({ state: baseState() });
      toast(i18n.t('push.failed'), { tone: 'error' });
      return false;
    }
  },

  async turnOff() {
    if (get().state !== 'on') return;
    set({ state: 'working' });
    try {
      const reg = await existingRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        // The server may be unreachable: the phone stops listening either way (the server drops an endpoint that no longer answers).
        await pushApi.remove(sub.endpoint).catch(() => undefined);
        await sub.unsubscribe();
      }
      await kvSet(PUSH_ENABLED_KEY, false).catch(() => undefined);
      set({ state: baseState() });
    } catch (e) {
      console.warn('Push: could not turn off', e instanceof Error ? e.message : e);
      set({ state: 'on' });
      toast(i18n.t('push.failedOff'), { tone: 'error' });
    }
  },

  sync() {
    if (syncRun) return syncRun;
    const run = (async () => {
      const base = baseState();
      if (base !== 'off') {
        set({ state: base, checked: true });
        return;
      }
      if (get().state === 'working') return;
      // Never allowed (the usual case): nothing to look at, and no waiting for the service worker.
      if (Notification.permission !== 'granted') {
        set({ state: 'off', checked: true });
        return;
      }
      let sub: PushSubscription | null = null;
      try {
        // ON BY DEFAULT: the browser allowed notifications already, and this account has not switched them off here (only an explicit `false` note, written by the
        // Settings switch, keeps them off; a missing note means on). So the phone subscribes and registers by itself. No question is ever asked here.
        const note = await kvGet<boolean | 'unset'>(PUSH_ENABLED_KEY, 'unset').catch(() => 'unset' as const);
        if (note === false) {
          set({ state: 'off', checked: true });
          return;
        }
        const reg = await registration();
        sub = reg ? await reg.pushManager.getSubscription() : null;
        if (!reg) {
          set({ state: 'off', checked: true });
          return;
        }
        const key = base64UrlToBytes(await pushApi.key());
        const live = await subscribeWith(reg, sub, key);
        sub = live;
        await register(live);
        await kvSet(PUSH_ENABLED_KEY, true).catch(() => undefined);
        set({ state: 'on', checked: true });
      } catch (e) {
        console.warn('Push: could not check the notifications of this phone', e instanceof Error ? e.message : e);
        // Offline or a server hiccup: say what is true on the device. The next start tries again.
        set({ state: sub ? 'on' : 'off', checked: true });
      }
    })().finally(() => {
      if (syncRun === run) syncRun = null;
    });
    syncRun = run;
    return run;
  },

  async forgetForSignOut() {
    if (pushSupport() !== 'ok') return;
    try {
      const reg = await existingRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return;
      await pushApi.remove(sub.endpoint).catch(() => undefined);
      await sub.unsubscribe().catch(() => false);
    } catch (e) {
      console.warn('Push: could not remove this phone at sign-out', e instanceof Error ? e.message : e);
    } finally {
      set({ state: baseState() });
    }
  },

  // A look that started before the reset belongs to the session that just ended: the next start looks again (a stop and a start can follow each other at once).
  reset: () => {
    syncRun = null;
    set({ state: baseState(), checked: false });
  },
}));
