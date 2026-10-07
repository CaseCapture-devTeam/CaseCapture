import { Suspense, lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Users } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { db } from '@/storage/db';
import { cx } from '@/ui/primitives';

// The sharing dialog is its own chunk, fetched when the chip is first tapped.
const InviteDialog = lazy(() => import('./InviteDialog').then((m) => ({ default: m.InviteDialog })));

export interface TeamChipData {
  /** Colleagues on the case now (the lead is not counted); null when this device has not read the roster yet. */
  count: number | null;
  /** Comments, suggestions and pictures by colleagues since the lead last opened the team page. */
  unread: number;
}

const WATCHED = new Set(['comment', 'proposal', 'photo_added']);

/** What the chip says about a shared case, from what this device already holds (live: no request, so a list of cards stays cheap). */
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

/**
 * "Shared · 2": the case is shared with colleagues. A button that opens the sharing dialog; a badge says how much colleagues did since the lead looked.
 * Draws nothing while the owner's team switch is off or the case is not shared.
 */
export function TeamChip({ c, className }: { c: CaseRecord; className?: string }) {
  const { t } = useTranslation();
  const on = useGlobalFeatures().teams;
  const data = useTeamChipData(on ? c.team?.id : undefined);
  const [open, setOpen] = useState(false);
  // Once opened the dialog stays mounted (closed), so it can give focus back to the chip when it closes.
  const [used, setUsed] = useState(false);
  if (!on || !c.team) return null;
  const count = data?.count ?? null;
  const unread = data?.unread ?? 0;
  const label = count && count > 0 ? t('team.chip.sharedN', { count }) : t('team.chip.shared');
  return (
    <>
      <button
        type="button"
        data-team-chip
        aria-label={unread > 0 ? t('team.chip.openNews', { count: unread }) : t('team.chip.open')}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setUsed(true);
          setOpen(true);
        }}
        className={cx(
          "relative inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 text-[11.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft/70",
          // The drawn chip is small; on touch screens the tap area is 44 px tall.
          "pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:inset-x-0 pointer-coarse:after:content-['']",
          className,
        )}
      >
        <Users className="size-3" aria-hidden />
        <span aria-hidden>{label}</span>
        {unread > 0 && (
          <span aria-hidden className="ms-0.5 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10.5px] leading-4 text-on-accent tnum">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {used && (
        <Suspense fallback={null}>
          <InviteDialog open={open} onOpenChange={setOpen} c={c} />
        </Suspense>
      )}
    </>
  );
}
