import { create } from 'zustand';
import { db } from '@/storage/db';
import { lastStorageTest } from '@/features/sync/storageTest';
import { pushSupport } from '@/features/push/support';
import { dataWarnings, evaluate, persistAsked, readFacts, requestPersistence, type DeviceLine } from './check';

/** The result of the last device check on this device (kept in memory only; it is cheap to ask again). */
interface DeviceCheckState {
  lines: DeviceLine[] | null;
  /** When the lines were worked out (ms); 0 before the first check. */
  at: number;
  running: boolean;
  /** Reads the device again. `network`: also times our server and Google Drive (on demand only). */
  run: (opts?: { network?: boolean }) => Promise<void>;
  /** Asks the browser to protect the saved cases (from a tap), then reads the device again. Returns the browser's answer (null: it could not say). */
  protect: () => Promise<boolean | null>;
}

async function check(network: boolean): Promise<DeviceLine[]> {
  const test = await lastStorageTest(db).catch(() => null);
  const facts = await readFacts({
    network,
    pushSupport: (() => {
      try {
        return pushSupport();
      } catch {
        return 'unsupported' as const;
      }
    })(),
    storageTest: test ? { verdict: test.verdict, pictureMs: test.pictureMs, at: test.at } : null,
  });
  return evaluate(facts);
}

export const useDeviceCheck = create<DeviceCheckState>((set, get) => ({
  lines: null,
  at: 0,
  running: false,
  run: async (opts = {}) => {
    if (get().running) return;
    set({ running: true });
    try {
      const lines = await check(!!opts.network);
      // A cheap check (no network) keeps the network line the dentist asked for earlier.
      const earlier = (get().lines ?? []).find((l) => l.id === 'network');
      set({ lines: sortLines(opts.network || !earlier ? lines : [...lines, earlier]), at: Date.now() });
    } catch {
      /* the check is a help; a failure leaves what was known */
    } finally {
      set({ running: false });
    }
  },
  protect: async () => {
    const answer = await requestPersistence();
    await get().run();
    return answer;
  },
}));

const ORDER = ['persistent', 'space', 'installed', 'network', 'storageSpeed', 'notifications', 'huawei'];
const sortLines = (lines: DeviceLine[]): DeviceLine[] => [...lines].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));

/* ------------------------------------------------ the check at start ------------------------------------------------ */

/** The check at start waits this long after sign-in (the first backup pass, the pictures and the lists come first). */
export const START_CHECK_DELAY_MS = 12_000;
let startTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * The cheap check when the app opens for a signed-in dentist: storage promise, room left, permission, installed or not (no network request). If the browser has not promised to keep the data
 * and we never asked, the browser is asked ONCE (Chrome decides by itself, silently; Firefox shows its own question). Never throws, never shows anything by itself: the Home banner and the
 * Sync details screen read the result.
 */
export function startDeviceCheck(): void {
  stopDeviceCheck();
  startTimer = setTimeout(() => {
    startTimer = null;
    void (async () => {
      await useDeviceCheck.getState().run();
      const lines = useDeviceCheck.getState().lines ?? [];
      const unprotected = lines.some((l) => l.id === 'persistent' && l.status === 'warn');
      if (unprotected && !persistAsked()) {
        await requestPersistence();
        await useDeviceCheck.getState().run();
      }
    })();
  }, START_CHECK_DELAY_MS);
}

export function stopDeviceCheck(): void {
  if (startTimer !== null) clearTimeout(startTimer);
  startTimer = null;
  useDeviceCheck.setState({ lines: null, at: 0, running: false });
}

/* ------------------------------------------------ the Home banner: at most once a week ------------------------------------------------ */

const BANNER_KEY = 'cc.deviceCheck.bannerDismissedAt';
export const BANNER_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

export function bannerDismissedAt(): number | null {
  try {
    const v = Number(localStorage.getItem(BANNER_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
export function dismissBanner(now = Date.now()): void {
  try {
    localStorage.setItem(BANNER_KEY, String(now));
  } catch {
    /* it comes back next time, at worst */
  }
}

/** Should the Home banner show? Only for a warning about the cases' safety, and not again for a week once it was closed. */
export function bannerDue(lines: readonly DeviceLine[] | null, dismissedAt: number | null, now: number): boolean {
  if (!lines || dataWarnings(lines).length === 0) return false;
  return dismissedAt === null || now - dismissedAt >= BANNER_EVERY_MS;
}
