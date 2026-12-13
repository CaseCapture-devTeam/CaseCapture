/** A made-up browser for the notification tests: service worker registration, push manager, subscriptions and the Notification permission. Never imported by app code. */
import { vi } from 'vitest';

/** 65 bytes like an uncontrolled P-256 point: what the server's key is, as base64url (87 characters). */
export const keyBytes = (seed = 1) => Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : (i * seed) % 256));
export const toB64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
export const SERVER_KEY = toB64Url(keyBytes(1));
export const OTHER_SERVER_KEY = toB64Url(keyBytes(3));

let counter = 0;

export class FakeSub {
  endpoint = `https://push.example/send/${++counter}`;
  options: { applicationServerKey: ArrayBuffer | null };
  unsubscribe = vi.fn(async () => {
    if (world.sub === this) world.sub = null;
    return true;
  });
  constructor(key: Uint8Array | null) {
    this.options = { applicationServerKey: key ? (key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer) : null };
  }
  toJSON() {
    return { endpoint: this.endpoint, keys: { p256dh: toB64Url(keyBytes(5)), auth: toB64Url(Uint8Array.from({ length: 16 }, (_, i) => i + 1)) } };
  }
}

interface World {
  sub: FakeSub | null;
  permission: NotificationPermission;
  /** What the browser's permission question is answered with. */
  answer: NotificationPermission;
  calls: string[];
  registration: { active: object; pushManager: { getSubscription: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> } };
  requestPermission: ReturnType<typeof vi.fn>;
  /** Messages posted to the page by the (made-up) service worker. */
  post: (data: unknown) => void;
  listeners: Set<(e: MessageEvent) => void>;
}

export let world: World;

export function installPushWorld(opts: { permission?: NotificationPermission; answer?: NotificationPermission; sub?: FakeSub | null; hasRegistration?: boolean } = {}): World {
  const listeners = new Set<(e: MessageEvent) => void>();
  const calls: string[] = [];
  const pushManager = {
    getSubscription: vi.fn(async () => world.sub),
    subscribe: vi.fn(async (o: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
      calls.push('subscribe');
      world.sub = new FakeSub(new Uint8Array(o.applicationServerKey));
      return world.sub;
    }),
  };
  const registration = { active: {}, pushManager };
  const requestPermission = vi.fn(async () => {
    calls.push('permission');
    world.permission = world.answer;
    return world.answer;
  });
  world = {
    sub: opts.sub ?? null,
    permission: opts.permission ?? 'default',
    answer: opts.answer ?? 'granted',
    calls,
    registration,
    requestPermission,
    listeners,
    post: (data) => listeners.forEach((fn) => fn({ data } as MessageEvent)),
  };
  class FakeNotification {
    static get permission() {
      return world.permission;
    }
    static requestPermission = requestPermission;
  }
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('PushManager', class {});
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => (opts.hasRegistration === false ? undefined : registration)),
      ready: Promise.resolve(registration),
      addEventListener: (_t: string, fn: (e: MessageEvent) => void) => void listeners.add(fn),
      removeEventListener: (_t: string, fn: (e: MessageEvent) => void) => void listeners.delete(fn),
    },
  });
  return world;
}

export function removePushWorld(): void {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
}
