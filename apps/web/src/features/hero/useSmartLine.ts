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

/** How long the line waits for the invite numbers (one request to the server) before it carries on without them. */
export const INVITE_WAIT_MS = 3000;

/**
 * The Home box's smart line: ONE nudge from what this device knows (see `pickSmartLine`). The cases come from the page and the
 * notes are on the device; the one thing that comes from the network is the invite numbers, which are the chip's own shared copy
 * (one request, started by whichever of the chip and the line mounts first). While anything the line depends on is still loading it returns null, so the line never
 * shows one sentence and then swaps to another:
 *  - on a day the invite could be shown, it waits for the invite numbers (only when no earlier rule has a line already; an answer of
 *    "offline" or "failed" counts as an answer), and gives up after `INVITE_WAIT_MS` so a request that hangs cannot leave the place
 *    empty for good;
 *  - once a line is on show without them, numbers that arrive later (a slow answer, or the connection coming back) are left for the
 *    next visit, like the medal (`useLatchedMedal`).
 * When the invite nudge is the one shown it stamps today's day (device-only), which starts its quiet week.
 */
export function useSmartLine({ model, work, newMedal, notesLoaded }: SmartLineSources): SmartLine | null {
  const engagement = useAppConfig((s) => s.config?.engagement);
  const { data, state, visible } = useInviteData();
  const stamp = useLiveQuery(async () => kvGet<string | null>(INVITE_NUDGE_KEY, null), [], undefined);
  const now = Date.now();
  const referrals = engagement?.referrals.enabled ?? true;

  // The invite request is on its way (not answered, not failed, not offline) and nothing has been kept from an earlier one.
  const pending = referrals && !data && (state === 'idle' || state === 'loading');
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (!pending || gaveUp) return;
    const id = window.setTimeout(() => setGaveUp(true), INVITE_WAIT_MS);
    return () => window.clearTimeout(id);
  }, [pending, gaveUp]);
  // A line that is already showing is never swapped for the invite when its numbers arrive late.
  const [late, setLate] = useState(false);

  const input: SmartLineInput = {
    ready: !!model && notesLoaded && stamp !== undefined && work !== null,
    now,
    switches: {
      celebrations: engagement?.celebrations ?? true,
      levels: engagement?.levels.enabled ?? true,
      referrals,
    },
    level: model?.level ?? null,
    streak: model?.streak ?? null,
    newMedal,
    work: work ?? null,
    invite: data && !late ? { visible, inviterCredits: data.inviterCredits, inviteeCredits: data.inviteeCredits } : null,
    inviteLoading: pending && !gaveUp,
    inviteShownDay: typeof stamp === 'string' ? stamp : null,
  };
  const line = pickSmartLine(input);
  if (line && !data && !late) setLate(true);

  const today = dayKey(now);
  const showingInvite = line?.id === 'invite';
  useEffect(() => {
    if (showingInvite && stamp !== today) void kvSet(INVITE_NUDGE_KEY, today).catch(() => undefined);
  }, [showingInvite, stamp, today]);

  return line;
}
