import { useCallback } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { kvGet, kvSet } from '@/storage/db';
import { FLAG_KV_KEY, flagFromStored } from '@/features/prefs/flagRules';
import type { GuideId } from './guides';

/**
 * Which guides' buttons have already drawn attention once. It is the account preference `guidesSeen` (a list of guide ids): kept in the dentist's own
 * database like the story's "watched parts", and carried to every device by the preferences sync (a write here is noticed by the sync by itself), so the
 * attention is once per ACCOUNT, not once per device.
 */
export const GUIDES_SEEN_KEY = FLAG_KV_KEY.guidesSeen;

/** The ids stored (only well-formed ones, sorted). Never throws. */
export async function readGuidesSeen(): Promise<string[]> {
  try {
    return flagFromStored('guidesSeen', await kvGet<unknown>(GUIDES_SEEN_KEY, [])) ?? [];
  } catch {
    return [];
  }
}

/** Remember that this guide's button has drawn attention. Never throws (a note that cannot be saved means the ring may show once more). */
export async function markGuideSeen(id: GuideId): Promise<void> {
  try {
    const now = await readGuidesSeen();
    if (!now.includes(id)) await kvSet(GUIDES_SEEN_KEY, flagFromStored('guidesSeen', [...now, id]) ?? now);
  } catch {
    /* harmless */
  }
}

/**
 * The guides already pointed out, read live (a change from the account arrives by itself). `null` while the note is being read: the button then waits instead of
 * flashing a ring that was not needed. A note that cannot be read at all counts as "everything seen": the ring is a nicety and never shown by mistake.
 */
export function useGuidesSeen(): { seen: readonly string[] | null; mark: (id: GuideId) => void } {
  const seen = useLiveQuery(
    async (): Promise<string[] | 'unreadable'> => {
      try {
        return flagFromStored('guidesSeen', await kvGet<unknown>(GUIDES_SEEN_KEY, [])) ?? [];
      } catch {
        return 'unreadable';
      }
    },
    [],
    undefined,
  );
  const mark = useCallback((id: GuideId) => void markGuideSeen(id), []);
  return { seen: seen === undefined ? null : seen === 'unreadable' ? ['*'] : seen, mark };
}

export const isGuideSeen = (seen: readonly string[], id: GuideId): boolean => seen.includes('*') || seen.includes(id);
