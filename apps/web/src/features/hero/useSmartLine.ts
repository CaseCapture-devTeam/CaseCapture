import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { kvGet, kvSet } from '@/storage/db';
import { useAppConfig } from '@/features/appconfig/store';
import { useInviteData } from '@/features/referral/useInviteData';
import type { HeroModel } from './heroModel';
import type { HeroWork } from './heroWork';
import { dayKey, INVITE_NUDGE_KEY, pickSmartLine, type SmartLine, type SmartLineInput } from './smartLine';

/**
 * Keep the first medal that is reported for as long as the component that calls this stays mounted. `useRewards` clears its
 * medal about 4 seconds after it first shows (that is when it counts as seen), and a line that swaps by itself while the dentist
 * reads it would be worse than no line. A higher medal reached while the page is open replaces it. The state is set during
 * render (not by a timer), so nothing lags behind.
 */
export function useLatchedMedal(medal: number | null): number | null {
  const [latched, setLatched] = useState<number | null>(null);
  if (medal !== null && (latched === null || medal > latched)) setLatched(medal);
  return latched ?? medal;
}

export interface SmartLineSources {
  model: HeroModel | null;
  /** The page's own work: `null` = still loading (no line yet), `undefined` = the page does not tell (no "start" or "continue"). */
  work: HeroWork | null | undefined;
  /** The medal reached since the last visit, already latched with `useLatchedMedal`. */
  newMedal: number | null;
  /** The device notes behind the medal (and the gifts) are read. */
  notesLoaded: boolean;
}

/**
 * The Home box's smart line: ONE nudge from what this device knows (see `pickSmartLine`). Nothing here calls the network: the
 * invite numbers are the chip's own shared copy, the cases come from the page, and the notes are on the device. While anything
 * the line depends on is still loading it returns null, so the line never shows one sentence and then swaps to another.
 * When the invite nudge is the one shown it stamps today's day (device-only), which starts its quiet week.
 */
export function useSmartLine({ model, work, newMedal, notesLoaded }: SmartLineSources): SmartLine | null {
  const engagement = useAppConfig((s) => s.config?.engagement);
  const { data, visible } = useInviteData();
  const stamp = useLiveQuery(async () => kvGet<string | null>(INVITE_NUDGE_KEY, null), [], undefined);
  const now = Date.now();

  const input: SmartLineInput = {
    ready: !!model && notesLoaded && stamp !== undefined && work !== null,
    now,
    switches: {
      celebrations: engagement?.celebrations ?? true,
      levels: engagement?.levels.enabled ?? true,
      referrals: engagement?.referrals.enabled ?? true,
    },
    level: model?.level ?? null,
    streak: model?.streak ?? null,
    newMedal,
    work: work ?? null,
    invite: data ? { visible, inviterCredits: data.inviterCredits, inviteeCredits: data.inviteeCredits } : null,
    inviteShownDay: typeof stamp === 'string' ? stamp : null,
  };
  const line = pickSmartLine(input);

  const today = dayKey(now);
  const showingInvite = line?.id === 'invite';
  useEffect(() => {
    if (showingInvite && stamp !== today) void kvSet(INVITE_NUDGE_KEY, today).catch(() => undefined);
  }, [showingInvite, stamp, today]);

  return line;
}
