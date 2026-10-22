import { isOnHomeScreens, isSafeToAutoUpdate, pageActions } from '@/app/appUpdate';
import { db } from '@/storage/db';
import { probeDevice } from './probe';
import { setRepairHooks, usePhotoHealth } from './store';

/**
 * The self-repair ladder, second and third rung. (First rung, in the store: a "stuck" answer is checked again after 2 seconds, silently.)
 * Still stuck: first IN PLACE (the picture database is closed and opened again, at a safe moment: the page stays as it is). Only if that did not help, reload the app once.
 * A reload gives Chrome a fresh reader for the picture files, but it looks like a crash, so it waits for a calm place as well as the safe moment the automatic update waits
 * for (no dialog, no typing, no long job, nothing unsaved): the dentist must be on the home screen or the case list, never in the middle of a task. Until then the banner
 * stays and the next check tries again; a page that is opened afresh needs no reload at all.
 * If the page that comes back is still stuck, no more reloads: the banner stays (it says what to do) until a later check passes.
 */

/** Never more than one reload for the pictures in this long, whatever happens (a guard against a reload loop). */
export const PICTURE_RELOAD_GAP_MS = 10 * 60 * 1000;
/** How long "Refreshing to bring your pictures back…" is shown before the reload. */
export const PICTURE_NOTICE_MS = 2000;
/** The time of the last such reload is kept under this key, in both session storage and local storage. */
export const PICTURE_RELOAD_KEY = 'cc.photoHealth.reload';

function readLastReload(): number | null {
  let best: number | null = null;
  for (const area of ['sessionStorage', 'localStorage'] as const) {
    try {
      const raw = window[area].getItem(PICTURE_RELOAD_KEY);
      const at = raw ? Number(raw) : NaN;
      if (Number.isFinite(at) && (best === null || at > best)) best = at;
    } catch {
      /* storage blocked: the other copy and the in-memory guard still hold */
    }
  }
  return best;
}

function writeLastReload(at: number): void {
  for (const area of ['sessionStorage', 'localStorage'] as const) {
    try {
      window[area].setItem(PICTURE_RELOAD_KEY, String(at));
    } catch {
      /* storage blocked */
    }
  }
}

/** What the repair in place does (a test passes its own): true when the pictures can be read again afterwards. */
export type InPlaceRepair = () => Promise<boolean>;

const reopenAndLook: InPlaceRepair = async () => {
  try {
    db.close();
    await db.open();
    const answer = await probeDevice();
    if (answer === null || answer === 'stuck') return false;
    usePhotoHealth.getState().markRecovered();
    return true;
  } catch {
    return false;
  }
};

let inPlace: InPlaceRepair = reopenAndLook;
/** The repair in place was tried for this stuck period (it is tried once; the next period starts when the pictures read again). */
let triedInPlace = false;

/** A reload for the pictures was already made and the device is stuck again: no more until it reads once (kept in memory, so a page never loops). */
let givenUp = false;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function onStuck(): Promise<void> {
  if (givenUp) return;
  if (!triedInPlace && isSafeToAutoUpdate()) {
    triedInPlace = true;
    if (await inPlace()) return;
  }
  const last = readLastReload();
  if (last !== null && Date.now() - last < PICTURE_RELOAD_GAP_MS) {
    // The reload happened less than 10 minutes ago and the device is stuck again: the banner stays, nothing else is tried.
    givenUp = true;
    return;
  }
  // Not a calm place (a case being edited, a tool open) or not a safe moment (typing, a dialog, a long job…): the banner shows; the next check that still finds it stuck tries again.
  if (!isOnHomeScreens() || !isSafeToAutoUpdate()) return;
  usePhotoHealth.setState({ refreshing: true });
  await wait(PICTURE_NOTICE_MS);
  const s = usePhotoHealth.getState();
  if (!s.refreshing || s.state !== 'stuck' || !isOnHomeScreens() || !isSafeToAutoUpdate()) {
    // It healed meanwhile, or something came up during the notice: cancel quietly.
    usePhotoHealth.setState({ refreshing: false });
    return;
  }
  writeLastReload(Date.now());
  pageActions.reload();
}

/** Plugs the ladder into the store (called when the app starts for a signed-in dentist). */
export function startRepair(opts: { inPlace?: InPlaceRepair } = {}): void {
  givenUp = false;
  triedInPlace = false;
  inPlace = opts.inPlace ?? reopenAndLook;
  setRepairHooks({
    stuck: onStuck,
    recovered: () => {
      givenUp = false;
      triedInPlace = false;
    },
  });
}

export function stopRepair(): void {
  setRepairHooks(null);
  givenUp = false;
  triedInPlace = false;
}
