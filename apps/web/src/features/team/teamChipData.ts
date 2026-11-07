import { useLiveQuery } from 'dexie-react-hooks';

import { useSession } from '@/features/auth/session';
import { db } from '@/storage/db';

export interface TeamChipData {
  count: number | null;
  unread: number;
}

const WATCHED = new Set(['comment', 'proposal', 'photo_added']);

export function useTeamChipData(teamId: string | undefined): TeamChipData | null {
  const me = useSession((s) => s.user?.id);
  return (
    useLiveQuery(
      async (): Promise<TeamChipData | null> => {
        if (!teamId) return null;
        const row = await db.teamCases.get(teamId);
        const roster = Array.isArray(row?.roster) ? (row!.roster as Array<{ role?: string; removedAt?: number | null }>) : null;
        const count = roster ? roster.filter((m) => m && m.role !== 'lead' && (m.removedAt ?? null) === null).length : null;
        const entries = Array.isArray(row?.entries) ? (row!.entries as Array<{ authorId?: string; entry?: { type?: string; at?: number } }>) : [];
        const seen = row?.seenAt ?? 0;
        const unread = entries.filter((r) => r.authorId !== me && WATCHED.has(r.entry?.type ?? '') && (r.entry?.at ?? 0) > seen).length;
        return { count, unread };
      },
      [teamId, me],
      null,
    ) ?? null
  );
}
