import { create } from 'zustand';
import i18n from '@/i18n';
import { toast } from '@/ui/overlays';
import { trackPhotoHealth } from '@/features/sync/caseEvents';
import { reportPicturesStuck } from '@/features/issues/reporting';
import { db } from '@/storage/db';
import { probeDevice, type DeviceProbe } from './probe';
import { bindHealth, emitHealth } from './signal';
import { beginSpan } from '@/features/drive/diag/storageTiming';

/**
 * Does this device read its stored pictures right now? One answer for the whole app: 'unknown' until the first check, 'ok', or
 * 'stuck' (Chrome's reader for the picture files is stuck: every picture is broken while the text is fine; see probe.ts). The banner
 * shows while it is stuck; the guards in front of delete and export ask for it; `start.ts` decides WHEN to check.
 * Nothing here ever throws into a screen: a check that cannot run simply changes nothing.
 */

/** A first "stuck" answer is checked once more after this long: a brief hiccup clears itself and nothing is said. */
export const RECHECK_DELAY_MS = 2000;

export type HealthState = 'unknown' | 'ok' | 'stuck';

interface PhotoHealthState {
  state: HealthState;
  /** When the device was first found stuck (ms since 1970); null otherwise. */
  since: number | null;
  /** A check is running (the banner's button shows a spinner). */
  checking: boolean;
  /** The "Refreshing to bring your pictures back…" notice is up and the page is about to reload. */
  refreshing: boolean;
  /** When the last check finished. */
  lastCheckAt: number;
  /** How many times this device was found stuck and then read its pictures again, since the app opened (for the Sync details screen). */
  healed: number;
  /** The pictures read again by another way than a check (the repair in place): same as a check that found them fine after being stuck. */
  markRecovered: () => void;
  /** Check now. Only one runs at a time: a second call joins the one under way. Resolves when done; never rejects. */
  check: (reason: string) => Promise<void>;
}

/** What the repair side (the app's own reload, see repair.ts) plugs in; the store knows nothing about reloading. */
export interface RepairHooks {
  /** The device was confirmed stuck (also on every later check that still finds it stuck). */
  stuck: () => Promise<void>;
  /** The device reads again (or was never stuck). */
  recovered: () => void;
}

let repair: RepairHooks | null = null;
export function setRepairHooks(h: RepairHooks | null): void {
  repair = h;
}

let flight: Promise<void> | null = null;
/** Bumped by `resetPhotoHealth`: a check that was running when the dentist signed out must not touch the next person's state. */
let generation = 0;
let warnedMixed = false;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function safeProbe(): Promise<DeviceProbe | null> {
  try {
    return await probeDevice();
  } catch {
    return null;
  }
}

export const usePhotoHealth = create<PhotoHealthState>((set, get) => {
  /** The device reads its pictures: if it was stuck, say so quietly and count it. */
  const recovered = (announce: boolean) => {
    const was = get().state === 'stuck';
    set({ state: 'ok', since: null, refreshing: false, ...(was ? { healed: get().healed + 1 } : {}) });
    repair?.recovered();
    if (was && announce) {
      toast(i18n.t('photoHealth.back'), { tone: 'ok' });
      void trackPhotoHealth('photos_healed');
    }
  };

  const apply = async (result: DeviceProbe | null, g: number) => {
    if (result === null || g !== generation) return;
    if (result === 'stuck') {
      if (get().state !== 'stuck') {
        set({ state: 'stuck', since: Date.now() });
        void trackPhotoHealth('photos_stuck');
        void Promise.all([db.photos.count().catch(() => null), db.cases.count().catch(() => null)]).then(([photos, cases]) => reportPicturesStuck({ healed: get().healed, photos, cases }));
      }
      await repair?.stuck();
      return;
    }
    if (result === 'mixed' && !warnedMixed) {
      // One damaged picture is not the device-wide fault: nothing is shown. Said once, with no patient data.
      warnedMixed = true;
      console.warn('One stored picture could not be read on this device.');
    }
    // 'empty' (no pictures yet) and 'mixed' both mean the device is not stuck; only a real 'ok' is worth a "back" message after a fault.
    recovered(result !== 'empty');
  };

  const run = async (): Promise<void> => {
    const g = generation;
    set({ checking: true });
    // (The whole check is storage work of its own kind in the Sync details timing.)
    const endSpan = beginSpan('health');
    try {
      let result = await safeProbe();
      if (g !== generation) return;
      if (result === 'stuck' && get().state !== 'stuck') {
        await wait(RECHECK_DELAY_MS);
        if (g !== generation) return;
        result = await safeProbe();
        if (g !== generation) return;
      }
      await apply(result, g);
    } catch (e) {
      console.warn('Picture check failed', e);
    } finally {
      endSpan();
      if (g === generation) set({ checking: false, lastCheckAt: Date.now() });
    }
  };

  return {
    state: 'unknown',
    since: null,
    checking: false,
    refreshing: false,
    lastCheckAt: 0,
    healed: 0,
    markRecovered: () => {
      if (get().state === 'stuck') recovered(true);
    },
    check: () => {
      if (!flight) {
        const f: Promise<void> = run().finally(() => {
          if (flight === f) flight = null;
        });
        flight = f;
      }
      return flight;
    },
  };
});

/** Back to "unknown" (sign-out, account switch, tests): a check still running is ignored when it ends. */
export function resetPhotoHealth(): void {
  generation++;
  flight = null;
  warnedMixed = false;
  usePhotoHealth.setState({ state: 'unknown', since: null, checking: false, refreshing: false, lastCheckAt: 0, healed: 0 });
}

bindHealth({
  check: (reason) => void usePhotoHealth.getState().check(reason).catch(() => undefined),
  stuck: () => usePhotoHealth.getState().state === 'stuck',
});

usePhotoHealth.subscribe((s, prev) => {
  if (s.state !== prev.state || s.lastCheckAt !== prev.lastCheckAt) emitHealth({ state: s.state, lastCheckAt: s.lastCheckAt });
});
