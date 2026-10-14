import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface RegisterOpts {
  onNeedRefresh?: () => void;
  onRegisteredSW?: (url: string, reg: ServiceWorkerRegistration | undefined) => void;
}
const h = vi.hoisted(() => ({ opts: null as null | RegisterOpts }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: RegisterOpts) => {
    h.opts = opts;
    return vi.fn();
  }),
}));

import { AUTO_NOTICE_ELSEWHERE_MS, pageActions, setCurrentPath, startAppUpdate, useAppUpdate } from './appUpdate';

class FakeWorker extends EventTarget {
  postMessage = vi.fn();
  constructor(public state: string = 'installed') {
    super();
  }
}
class FakeRegistration extends EventTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  active: FakeWorker | null = new FakeWorker('activated');
  update = vi.fn().mockResolvedValue(undefined);
}
class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  registration: FakeRegistration | undefined;
  getRegistration = vi.fn(async () => this.registration);
}

let stop: (() => void) | undefined;
let reg: FakeRegistration;
let container: FakeContainer;
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  container = new FakeContainer();
  reg = new FakeRegistration();
  container.registration = reg;
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  h.opts = null;
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  window.sessionStorage.clear();
  useAppUpdate.setState({ ready: false, snoozedUntil: 0, behind: false, serverBuild: null, snoozedBehindFor: null, applying: false, autoUpdating: false, problem: null });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
  window.sessionStorage.clear();
});

describe('the invitation page is never reloaded by itself', () => {
  it('a waiting version does not start the automatic update on /j/<invite>, but does on another page', async () => {
    const w = new FakeWorker('installed');
    reg.waiting = w;
    container.controller = reg.active;
    stop = startAppUpdate();
    h.opts!.onRegisteredSW!('/sw.js', reg as unknown as ServiceWorkerRegistration);
    await vi.advanceTimersByTimeAsync(0);
    setCurrentPath('/j/AAAAAAAAAAAAAAAA');
    expect(useAppUpdate.getState().autoUpdating).toBe(false);
    await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS * 3);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(useAppUpdate.getState().ready).toBe(true); // the banner still offers it
    setCurrentPath('/cases');
    expect(useAppUpdate.getState().autoUpdating).toBe(true);
  });
});
