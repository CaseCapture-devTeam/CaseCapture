import { api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { db, type CaseCaptureDB } from '@/storage/db';

/**
 * What the ACCOUNT (not this device) knows about Google Drive: "this dentist backs up to Google Drive" and the Google e-mail, as a hint for
 * their other devices. Never a token: the sign-in keys stay on the device that connected (see `auth.ts`). The server keeps two plain fields.
 */

/** Device-only note (`drive.` keys never travel): this device told the account about its connection. Older devices do it once. */
export const REPORTED_KEY = 'drive.reported';

/** Does the account already back up to Google Drive (another device, or this one)? */
export const accountUsesDrive = (user: { driveConnectedAt?: string | null } | null | undefined): boolean => !!user?.driveConnectedAt;

export function useAccountUsesDrive(): boolean {
  return useSession((s) => accountUsesDrive(s.user));
}

/** The Google e-mail the account's cases are in (or null). */
export const driveHint = (user: { driveAccountHint?: string | null } | null | undefined): string | null => user?.driveAccountHint?.trim() || null;

/** Keeps an e-mail address together inside a right-to-left sentence (Unicode "isolate" marks around it). */
export const isolateText = (text: string): string => `⁨${text}⁩`;

export const sameEmail =(a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

async function updateSessionUser(patch: { driveConnectedAt: string | null; driveAccountHint: string | null }) {
  const { user, setUser } = useSession.getState();
  if (user) await setUser({ ...user, ...patch }).catch(() => undefined);
}

/**
 * Tell the account "this dentist backs up to Google Drive, with this e-mail". Called after every successful connect and, once, for a device that
 * was already connected before this existed. Never throws; offline or a server problem leaves `drive.reported` unset, so it is tried again later.
 */
export async function reportDriveHint(email: string | null, database: CaseCaptureDB = db): Promise<boolean> {
  if (!email) return false;
  try {
    await api.setDriveHint(email);
  } catch {
    return false;
  }
  await updateSessionUser({ driveConnectedAt: new Date().toISOString(), driveAccountHint: email });
  await database.kv.put({ key: REPORTED_KEY, value: Date.now() }).catch(() => undefined);
  return true;
}

let reporting = false;
/** A device that was connected before this version: tell the account once (when the e-mail is known). */
export async function reportDriveHintOnce(email: string | null, database: CaseCaptureDB = db): Promise<void> {
  if (reporting || !email) return;
  reporting = true;
  try {
    if ((await database.kv.get(REPORTED_KEY)) !== undefined) return;
    await reportDriveHint(email, database);
  } catch {
    /* the database is closing */
  } finally {
    reporting = false;
  }
}

/** "Also stop asking on my other devices": the account no longer says it uses Google Drive. Never throws. */
export async function clearDriveHint(): Promise<boolean> {
  try {
    await api.clearDriveHint();
  } catch {
    return false;
  }
  await updateSessionUser({ driveConnectedAt: null, driveAccountHint: null });
  return true;
}
