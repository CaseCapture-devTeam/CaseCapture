import { openUserDb } from '@/storage/db';

/**
 * THE DEVICE'S OWN STORAGE MUST BE READY BEFORE THE KEY IS LOOKED FOR. A link page that lost its `#` part finds the case key on the dentist's own device (what this device keeps for the link,
 * the case it leads, the account lock that opens the link's locked copy). All of that lives in the per-account database, and that database is opened by the app's sign-in a moment AFTER
 * the silent refresh answers. A page that looked at once found a closed database, read nothing, and told a signed-in owner "open this on a device signed in to your account" - and a minute later,
 * with the database open, the very same link worked. So: the page opens the database of the account that just signed in itself (the opening is shared with the app's own, see `openUserDb`),
 * looks, and, when nothing was found, looks ONE more time after a short pause. The page stays on its calm "checking" state meanwhile. Pure: everything comes in through {@link ReadyDeps}.
 */

/** The pause before the second look. Long enough for the app's own sign-in to finish opening the storage on a slow phone, short enough to feel like part of the loading. */
export const DB_RETRY_MS = 900;

export interface ReadyDeps {
  /** Opens the database of this account (shared with any other opening of it). */
  open: (userId: string) => Promise<unknown>;
  wait: (ms: number) => Promise<void>;
}

export const browserReadyDeps: ReadyDeps = { open: openUserDb, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

/** Open the account's database. False when the account is not known yet or the storage would not open (never throws). */
export async function openAccountDb(userId: string | null, d: ReadyDeps = browserReadyDeps): Promise<boolean> {
  if (!userId) return false;
  try {
    await d.open(userId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Look for the key with the storage open. `look` is the real search (it may throw what the API throws: a 404 for a stranger, offline...; those go straight to the page). A search that found
 * no key is made once more after a pause, with the storage opened again if it did not open the first time.
 */
export async function lookWithStorage<T extends { caseKey: string | null }>(a: { userId: () => string | null; look: () => Promise<T>; deps?: ReadyDeps }): Promise<T> {
  const d = a.deps ?? browserReadyDeps;
  const ready = await openAccountDb(a.userId(), d);
  const first = await a.look();
  if (first.caseKey) return first;
  await d.wait(DB_RETRY_MS);
  if (!ready) await openAccountDb(a.userId(), d);
  return a.look();
}
