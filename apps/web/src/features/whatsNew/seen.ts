import { useLiveQuery } from 'dexie-react-hooks';
import { useSession } from '@/features/auth/session';
import { kvGet, kvSet } from '@/storage/db';
import { WHATS_NEW_ENTRIES } from './entries';
import { SEEN_ENTRY_KEY, parseSeenEntry } from './logic';

/**
 * The id of the newest line of the list this dentist has opened it with, from the device note in their own database. `undefined` while the note is being read (callers
 * wait instead of flashing), `null` when there is none. Never throws: a note that cannot be read counts as none.
 */
export function useSeenEntry(): string | null | undefined {
  return useLiveQuery(
    async () => {
      try {
        return parseSeenEntry(await kvGet<unknown>(SEEN_ENTRY_KEY, null));
      } catch {
        return null;
      }
    },
    [],
    undefined,
  );
}

/** Remember (on this device) that the dentist has opened the list: the newest line is now the one they have seen. Nothing is saved for a visitor who is not signed in. Never throws. */
export async function markEntriesSeen(): Promise<void> {
  if (useSession.getState().status !== 'signedIn') return;
  const newest = WHATS_NEW_ENTRIES[0]?.id;
  if (!newest) return;
  try {
    if ((await kvGet<unknown>(SEEN_ENTRY_KEY, null)) !== newest) await kvSet(SEEN_ENTRY_KEY, newest);
  } catch {
    /* the note could not be saved: the lines are marked new once more, which is harmless */
  }
}
