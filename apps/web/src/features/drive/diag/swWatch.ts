/**
 * The installed app's service worker, for the "Sync details" screen: is one controlling this page, is a new version installing or waiting, and did an install run
 * (it downloads the app's whole file list) while a sync pass was running. States and times only.
 */

export interface SwInstall {
  start: number;
  /** null while it is still running. */
  end: number | null;
  /** 'installing' | 'installed' | 'activated' | 'redundant' as the browser reports it. */
  state: string;
}

const installs: SwInstall[] = [];
let started = false;
const realClock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let clock: () => number = realClock;
export function setSwClock(fn: (() => number) | null): void {
  clock = fn ?? realClock;
}
export function resetSwWatch(): void {
  installs.length = 0;
  started = false;
}

/** The listener (and tests) record an install. Returns the record so its state can follow. */
export function noteInstallStart(): SwInstall {
  const rec: SwInstall = { start: clock(), end: null, state: 'installing' };
  installs.push(rec);
  if (installs.length > 20) installs.shift();
  return rec;
}
export function noteInstallState(rec: SwInstall, state: string): void {
  rec.state = state;
  if (state !== 'installing' && rec.end === null) rec.end = clock();
}

function follow(worker: ServiceWorker): void {
  const rec = noteInstallStart();
  if (worker.state !== 'installing') noteInstallState(rec, worker.state);
  worker.addEventListener('statechange', () => noteInstallState(rec, worker.state));
}

/** Starts listening (once). Safe where there is no service worker. */
export function startSwWatch(): void {
  if (started || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  started = true;
  try {
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!reg) return;
        if (reg.installing) follow(reg.installing);
        reg.addEventListener('updatefound', () => {
          if (reg.installing) follow(reg.installing);
        });
      })
      .catch(() => undefined);
  } catch {
    /* untracked */
  }
}

/** Milliseconds of [from, to] during which an install was running, and the state of the latest install that touched it (null: none). */
export function installDuring(from: number, to: number): { ms: number; state: string | null } {
  let ms = 0;
  let state: string | null = null;
  for (const i of installs) {
    const end = i.end ?? to;
    const a = Math.max(from, i.start);
    const b = Math.min(to, end);
    if (b > a) {
      ms += b - a;
      state = i.state;
    }
  }
  return { ms, state };
}

export interface SwNow {
  supported: boolean;
  controlled: boolean;
  installing: boolean;
  waiting: boolean;
}
/** Where the service worker stands right now. Never throws. */
export async function swNow(): Promise<SwNow> {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!sw) return { supported: false, controlled: false, installing: false, waiting: false };
  try {
    const reg = await Promise.race([sw.getRegistration(), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 2_000))]);
    return { supported: true, controlled: !!sw.controller, installing: !!reg?.installing, waiting: !!reg?.waiting };
  } catch {
    return { supported: true, controlled: !!sw.controller, installing: false, waiting: false };
  }
}
