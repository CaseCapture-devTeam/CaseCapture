import type { LiveNotes } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { combineFeatures } from '@/features/appconfig/features';
import { useSession } from '@/features/auth/session';
import { useDrive } from '@/features/drive/store';
import { useMirror, recheckMirrorKey } from '@/features/live/mirror';
import { isSample } from '@/features/sample/flag';
import { db as appDb } from '@/storage/db';
import { editorAccess } from './bridge';
import { DEVICE_SWITCH_KEY, createNotes, wireBridge, type Notes, type SegmentPort } from './runtime';
import { recordArrival, useNotes } from './store';

/**
 * CHANGE NOTES in the running app: the one runtime of this device, wired to the editor, the live line, Google Drive and the screens. The owner's switch is the global feature `syncNotes`
 * (console, Features); a device can also be switched off on its own (Sync details), for an emergency. When either is off, nothing here does anything and the app works exactly as before.
 *
 * Only ONE tab of a browser makes notes (they share one numbered list of notes): the tab on screen holds a lock (Web Locks) and takes it over when another tab comes forward. A tab without the
 * lock behaves exactly as before for its edits (the whole case goes through the instant mirror and Google Drive).
 */

let runtime: Notes | null = null;
let segmentPort: SegmentPort | null = null;
let sender: ((frame: string) => boolean) | null = null;
let deviceOff = false;
let leader = true;
let userKey = '';
let stopper: (() => void) | null = null;

const featureOn = (): boolean => combineFeatures(useSession.getState().licence?.globalFeatures, useAppConfig.getState().config?.globalFeatures).syncNotes !== false;
const enabled = (): boolean => featureOn() && !deviceOff && leader && userKey !== '';

function app(): Notes {
  return (runtime ??= createNotes({
    getDb: () => appDb,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    deviceId: async () => (await import('@/features/drive/beat')).ensureDeviceId(),
    lock: async (keyText) => (await import('@/features/team/accountBox')).boxOf(keyText),
    unlock: async (box) => (await import('@/features/team/accountBox')).openBoxText(box),
    hasKey: async () => !!(await (await import('@/features/team/accountLock')).accountPublicKey()),
    sendFrame: (frame) => sender?.(frame) ?? false,
    enabled,
    disabledWhy: () => (!featureOn() ? 'off' : deviceOff ? 'deviceOff' : !leader ? 'otherTab' : 'off'),
    editor: () => editorAccess(),
    typing: () => useEditor.getState().save === 'saving',
    askDrive: (cases) => void import('@/features/drive/beat').then((beat) => beat.lookAtDriveNow({ targets: { cases, library: false } })).catch(() => undefined),
    segments: () => segmentPort,
    isSample: (c) => isSample(c as never),
    keyProblem: () => recheckMirrorKey(),
  }));
}

/** Google Drive (when connected on this device) offers its side of the catch-up segments; null when it stops. */
export function setNotesSegmentPort(port: SegmentPort | null): void {
  segmentPort = port;
  if (port) {
    try {
      app().refreshState();
    } catch {
      /* nothing to show */
    }
  }
}

/** The live line opened and its hello said whether the server relays notes; `send` puts a text on that line. */
export function attachNotesLine(send: (frame: string) => boolean, serverNotes: boolean): void {
  try {
    sender = send;
    app().setLine(true, serverNotes);
  } catch {
    /* the line works without it */
  }
}

/** The live line is down. */
export function detachNotesLine(): void {
  try {
    sender = null;
    runtime?.setLine(false, false);
  } catch {
    /* nothing to undo */
  }
}

/** A `notes` message arrived on the live line. Never throws. */
export function receiveNotes(msg: LiveNotes): Promise<void> {
  try {
    return app().receive(msg);
  } catch {
    return Promise.resolve();
  }
}

/** The switch of this device alone (Sync details). Remembered on the device. */
export async function setNotesDeviceOff(off: boolean): Promise<void> {
  deviceOff = off;
  try {
    if (off) await appDb.kv.put({ key: DEVICE_SWITCH_KEY, value: 'off' });
    else await appDb.kv.delete(DEVICE_SWITCH_KEY);
  } catch {
    /* the switch still holds for this session */
  }
  runtime?.refreshState();
  useNotes.setState({ state: enabled() ? 'on' : deviceOff ? 'deviceOff' : 'off' });
}
export const notesDeviceOff = (): boolean => deviceOff;
/** Are change notes working on this device right now (the owner's switch, this device's switch, this window)? */
export const notesActive = (): boolean => enabled();
export const notesFeatureOn = featureOn;

/** Sign-out or account switch: everything in memory is dropped. */
export function stopNotes(): void {
  stopper?.();
  stopper = null;
  try {
    runtime?.reset();
  } catch {
    /* nothing to undo */
  }
  runtime = null;
  sender = null;
  userKey = '';
  leader = true;
  useNotes.setState({ state: 'off', arrivals: [], lastCatchUp: null });
}

/** Start change notes for the signed-in dentist (called with the other per-account engines). Returns the stop function. */
export function startNotes(userId: string): () => void {
  stopNotes();
  userKey = userId;
  runtime = null;
  leader = true;
  const unsubs: Array<() => void> = [];
  let alive = true;
  const rt = app();
  unsubs.push(wireBridge(rt));
  void appDb.kv
    .get(DEVICE_SWITCH_KEY)
    .then((row) => {
      if (alive) {
        deviceOff = row?.value === 'off';
        rt.refreshState();
        if (enabled()) void rt.recover().catch(() => undefined);
      }
    })
    .catch(() => undefined);

  // Only one tab makes notes.
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks) {
    leader = false;
    const take = (steal: boolean): void => {
      if (!alive) return;
      void locks
        .request(`cc-notes-leader:${userId}`, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
          if (!lock) return undefined;
          leader = true;
          rt.forget();
          rt.refreshState();
          return new Promise<void>(() => undefined); // held until the tab is closed or another tab takes it
        })
        .catch(() => undefined)
        .then(() => {
          if (leader && alive) {
            leader = false;
            rt.forget();
            rt.refreshState();
          }
        });
    };
    take(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !leader) take(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    unsubs.push(() => document.removeEventListener('visibilitychange', onVisible));
  }

  // The notes not yet in Google Drive are written at once when the page goes away.
  const onHide = () => {
    if (document.visibilityState === 'hidden') void rt.writeSegments().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide);
  unsubs.push(() => {
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onHide);
  });
  // A lost message is never noticed otherwise: Google Drive is looked at every few minutes while the app is on screen.
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible' && enabled()) void rt.catchUp('timer').catch(() => undefined);
  }, 10 * 60_000);
  unsubs.push(() => clearInterval(timer));

  // Whole-case arrivals (the instant mirror, Google Drive) are listed beside the notes' arrivals, so the two can be compared on the Sync details screen.
  unsubs.push(
    useMirror.subscribe((s, prev) => {
      if (s.lastArrival && s.lastArrival !== prev.lastArrival) recordArrival({ at: s.lastArrival.at, afterMs: s.lastArrival.afterMs, how: 'mirror' });
    }),
    useDrive.subscribe((s, prev) => {
      if (s.lastArrival && s.lastArrival !== prev.lastArrival) recordArrival({ at: s.lastArrival.at, afterMs: s.lastArrival.afterMs, how: 'drive' });
    }),
  );
  stopper = () => {
    alive = false;
    for (const u of unsubs) u();
  };
  return stopNotes;
}
