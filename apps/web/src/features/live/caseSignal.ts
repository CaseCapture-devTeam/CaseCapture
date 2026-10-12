import { TEAM_DEVICE_HEADER, type CaseSignalAction, type LiveMessage } from '@casecapture/shared';
import { db as appDb, type CaseCaptureDB } from '@/storage/db';
import { mergeTrash, trashDiffers } from '@/storage/merge';
import { lookAtDriveNow } from '@/features/drive/beat';

/**
 * THE REMOVAL SIGNAL, device side (the contract is in packages/shared/src/live.ts, the relay in apps/api/src/services/live.ts).
 *
 * A case removed on one device (moved to the trash, brought back, deleted for good) must be mirrored on the dentist's other devices at once; the Drive pass alone
 * takes 20 seconds to minutes. So the device that did it ALSO tells the server "this case code, this action, this time", and the server hands exactly that to the
 * account's other open lines.
 *
 * PRIVACY: what leaves this device is `{ code, action, at }`: `code` is the case's anonymous sync id (a random UUID, never the local id, never a name or a note),
 * `action` is one word, `at` is the time the action was stamped. The device id header is the random id the live line already uses. The server stores none of it.
 *
 * SENDING (`signalCase`) is fire-and-forget: never awaited by the action, never throws, silent when offline or signed out, and a failure is simply dropped (the
 * Drive pass carries the removal anyway).
 *
 * RECEIVING (`applyCaseSignal`) applies exactly what the Drive pass would have applied, through the same rules:
 *  - trashed / restored: `mergeTrash` decides, the LATER trash action wins. A signal not newer than the case's own `trashAct` changes nothing (that is also what
 *    makes the same signal twice, and a signal that is the echo of this device's own action, harmless). Only the trash fields are written: the case's content and its
 *    Drive stamps stay as they are, so the next Drive look brings the real copy (and the photos) the usual way.
 *  - deleted: `removeForGood`, the Drive path's own deletion (the case, its photos and versions go and a deletion note with this time is kept; a case the dentist
 *    deliberately brought back from a file after that time stays).
 *  - A case open in the editor lets go with the same notice as today (`onOpenGone`), without saving.
 *  - A code that matches no case here is ignored: the Drive pass brings the state.
 * After a change took effect, one quick look at Drive is asked for, so Drive confirms it and the rest follows.
 */

export type CaseSignalMessage = Extract<LiveMessage, { type: 'case' }>;
export type ApplyResult = 'applied' | 'ignored';

/** How soon after the last look at Drive a signal may ask for another (several removals in a row make one look). */
export const SIGNAL_DRIVE_LOOK_MIN_MS = 1_000;

/* ------------------------------ sending ------------------------------ */

/** The few modules sending needs, loaded once and only when the first removal is announced (the case list does not pay for them at start-up). */
let sender: Promise<{ session: typeof import('@/features/auth/session'); api: typeof import('@/features/auth/api'); device: typeof import('@/features/team/device') }> | null = null;
const senderModules = () =>
  (sender ??= Promise.all([import('@/features/auth/session'), import('@/features/auth/api'), import('@/features/team/device')])
    .then(([session, api, device]) => ({ session, api, device }))
    .catch((e: unknown) => {
      sender = null; // try again next time
      throw e;
    }));

async function send(code: string, action: CaseSignalAction, at: number): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const { session, api, device } = await senderModules();
    if (session.useSession.getState().status !== 'signedIn') return;
    const id = device.currentDeviceId();
    await api.authedCall('POST', '/me/case-signal', { code, action, at }, id ? { [TEAM_DEVICE_HEADER]: id } : undefined);
  } catch {
    /* the Drive pass carries the removal anyway */
  }
}

/**
 * Tell the server (and through it the other devices) what was just done to a case. `syncId`: the case's anonymous id (a case without one cannot be matched
 * elsewhere, so nothing is sent); `at`: the very stamp the action wrote. Returns at once; never throws.
 */
export function signalCase(syncId: string | undefined | null, action: CaseSignalAction, at: number): void {
  if (!syncId) return;
  void send(syncId, action, at);
}

/* ------------------------------ receiving ------------------------------ */

/** What applying a signal needs from the rest of the app (injectable for tests). */
export interface ApplyDeps {
  db: CaseCaptureDB;
  /** Is this case open in the editor? */
  isOpen(caseId: string): boolean;
  /** The editor lets go of the case (no save) and the dentist is told. */
  onOpenGone(caseId: string, why: 'deleted' | 'trashed'): void;
  /** One quick look at Drive. */
  lookAtDrive(): void;
  /** This device's id on the live line, to recognise its own echo. */
  selfDevice(): string | null;
}

async function liveDeps(): Promise<ApplyDeps> {
  const [{ useEditor }, lifecycle, { currentDeviceId }] = await Promise.all([import('@/app/stores'), import('@/features/drive/lifecycle'), import('@/features/team/device')]);
  return {
    db: appDb,
    isOpen: (caseId) => useEditor.getState().c?.id === caseId,
    onOpenGone: lifecycle.onOpenGone,
    lookAtDrive: () => void lookAtDriveNow({ ifOlderThanMs: SIGNAL_DRIVE_LOOK_MIN_MS, why: 'signal' }),
    selfDevice: currentDeviceId,
  };
}

/** Trash or bring back, by the same rule as the Drive pass: the later trash action wins. Resolves whether anything changed. */
async function applyTrash(db: CaseCaptureDB, caseId: string, on: boolean, at: number): Promise<boolean> {
  return db.transaction('rw', db.cases, async () => {
    const cur = await db.cases.get(caseId);
    if (!cur) return false;
    const trash = mergeTrash(cur, { deletedAt: on ? at : null, trashAct: { at, on } });
    if (!trashDiffers(trash, cur)) return false;
    await db.cases
      .where('id')
      .equals(caseId)
      .modify((c) => {
        c.deletedAt = trash.deletedAt;
        if (trash.trashAct) c.trashAct = trash.trashAct;
        else delete c.trashAct;
      });
    return true;
  });
}

export async function applyCaseSignal(msg: CaseSignalMessage, given?: ApplyDeps): Promise<ApplyResult> {
  const deps = given ?? (await liveDeps());
  const { db } = deps;
  if (msg.from && msg.from === deps.selfDevice()) return 'ignored'; // this device's own echo
  const local = await db.cases.filter((c) => c.syncId === msg.code).first();
  if (!local) return 'ignored'; // not on this device (yet): the Drive pass brings the state
  const caseId = local.id;

  let changed: boolean;
  if (msg.action === 'deleted') {
    const { removeForGood } = await import('@/features/drive/restore');
    changed = (await removeForGood(deps, caseId, msg.at)) === 'removed';
  } else {
    const wasOpen = deps.isOpen(caseId);
    changed = await applyTrash(db, caseId, msg.action === 'trashed', msg.at);
    if (changed && wasOpen && msg.action === 'trashed') {
      try {
        deps.onOpenGone(caseId, 'trashed');
      } catch (e) {
        console.warn('The open case could not be closed', e);
      }
    }
  }
  if (!changed) return 'ignored';
  try {
    deps.lookAtDrive();
  } catch {
    /* the Drive pass finds it anyway */
  }
  return 'applied';
}
