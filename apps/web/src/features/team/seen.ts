import { useCallback, useEffect, useState } from 'react';
import { db } from '@/storage/db';

/**
 * When the viewer last looked at a shared case, kept in the per-user `kv` (key `team.seen.<teamCaseId>`; follows the account as ONE synced preference `teamSeen`, see `prefs/flags.ts`; every `team.` key stays out of
 * backups). The Activity tab marks what other people did after that moment as "new". If the device storage cannot be read or written (a private window, a
 * database that is not open), the moment is kept in memory for this session instead, so the page still behaves.
 */

export const SEEN_PREFIX = 'team.seen.';
export const seenRow = (teamCaseId: string): string => `${SEEN_PREFIX}${teamCaseId}`;

const memory = new Map<string, number>();
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The moment the case was last seen, or null when it never was. */
export async function readSeen(teamCaseId: string): Promise<number | null> {
  try {
    const row = await db.kv.get(seenRow(teamCaseId));
    if (isTime(row?.value)) return row!.value as number;
  } catch {
    /* fall through to the memory copy */
  }
  return memory.get(teamCaseId) ?? null;
}

export async function writeSeen(teamCaseId: string, at: number): Promise<void> {
  memory.set(teamCaseId, at);
  try {
    await db.kv.put({ key: seenRow(teamCaseId), value: at });
  } catch {
    /* the memory copy is enough for this session */
  }
}

/** Forget the in-memory copies (tests). */
export const forgetSeenMemory = (): void => memory.clear();

export interface LastSeen {
  /** The stored moment has been read. */
  loaded: boolean;
  /** The moment of the visit before this one (null = never seen). Fixed for the whole visit, so "new" does not change while the viewer reads. */
  before: number | null;
  /** The viewer has looked at the activity during this visit: the badge clears. */
  seen: boolean;
  /** Record "seen now". */
  markSeen: () => void;
}

/** Reads the last visit once, and writes "now" when asked and when the page is left. */
export function useLastSeen(teamCaseId: string, enabled: boolean): LastSeen {
  const [state, setState] = useState<{ id: string; before: number | null } | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let on = true;
    setSeen(false);
    void readSeen(teamCaseId).then((v) => on && setState({ id: teamCaseId, before: v }));
    return () => {
      on = false;
    };
  }, [teamCaseId, enabled]);

  // Leaving the page counts as having seen it.
  const loadedFor = state?.id === teamCaseId;
  useEffect(() => {
    if (!enabled || !loadedFor) return;
    return () => void writeSeen(teamCaseId, Date.now());
  }, [teamCaseId, enabled, loadedFor]);

  const markSeen = useCallback(() => {
    setSeen(true);
    void writeSeen(teamCaseId, Date.now());
  }, [teamCaseId]);

  return { loaded: loadedFor, before: loadedFor ? state!.before : null, seen, markSeen };
}
