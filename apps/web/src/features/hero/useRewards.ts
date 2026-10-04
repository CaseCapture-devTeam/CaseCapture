import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { kvGet, kvSet } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { celebrate } from '@/features/engagement/celebrate';
import { haptic } from '@/features/engagement/haptics';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import type { Medal } from './heroModel';
import { acknowledge, initialAck, newMedal, unseenGifts, useGiftSignals, type GiftAck, type UnseenGifts } from './rewardSignals';

/** Device-only (the `hero.` prefix never travels): which gifts were acknowledged, and the highest medal already looked at. */
export const GIFTS_SEEN_KEY = 'hero.giftsSeen';
export const MEDAL_SEEN_KEY = 'hero.medalSeen';
/** Device-only: the day each medal was first seen reached ({ "50": ms }); only medals that were reached while the app was in use have one. */
export const MEDAL_DATES_KEY = 'hero.medalDates';
/** How long the rewards box must have been on screen before leaving the page counts as "seen". */
export const GLOW_SEEN_AFTER_MS = 10_000;
/** How long a new medal shines before it counts as seen. */
const MEDAL_SHINE_MS = 4_000;

const EMPTY: UnseenGifts = { total: 0, items: [], lines: [], more: 0, ids: [], latestAt: 0 };

export interface Rewards {
  /** The gifts not acknowledged yet (empty while the device notes are still loading). */
  gifts: UnseenGifts;
  /** "Got it": the gifts will not glow again on this device. */
  acknowledgeGifts: () => void;
  /**
   * A medal reached since the last look: it shines once. It goes back to null about 4 seconds after it shows (that is when it
   * counts as seen), so anything that must stay on screen longer has to keep its own copy (the smart line does).
   */
  shineMedal: number | null;
  /** The device notes (gifts seen, medal seen) are read: before that `gifts` and `shineMedal` are still empty, not "none". */
  loaded: boolean;
}

/**
 * What the rewards box needs beyond the model: new gifts (from the notifications sync already delivered, the wallet ledger when
 * the Plans page loaded it, and signals other features push; see rewardSignals.ts), and a new medal. No network call.
 */
export function useRewards(medals: Medal[] | null): Rewards {
  const notifications = useBilling((s) => s.notifications);
  const ledger = useBilling((s) => s.wallet?.ledger ?? null);
  const signals = useGiftSignals((s) => s.signals);
  // The licence card's recent gifts: the only place a streak or weekly-goal gift shows up (they have no notification).
  const recent = useSession((s) => s.licence?.rewards?.recent) ?? null;
  const price = useCreditPrice();
  const stored = useLiveQuery(() => kvGet<GiftAck | null>(GIFTS_SEEN_KEY, null), [], undefined);
  const medalStored = useLiveQuery(() => kvGet<number | null>(MEDAL_SEEN_KEY, null), [], undefined);

  // The first time on this device: start counting from yesterday, so a brand-new account's welcome gift still shows once.
  const first = useMemo(() => initialAck(Date.now()), []);
  useEffect(() => {
    if (stored === null) void kvSet(GIFTS_SEEN_KEY, first);
  }, [stored, first]);
  const ack = stored === undefined ? null : (stored ?? first);

  const gifts = useMemo(() => (ack ? unseenGifts({ notifications, ledger, signals, licence: recent, pricePerCase: price, now: Date.now() }, ack) : EMPTY), [ack, notifications, ledger, signals, recent, price]);
  const latest = useRef({ ack, gifts });
  latest.current = { ack, gifts };
  const acknowledgeGifts = useCallback(() => {
    const { ack: a, gifts: g } = latest.current;
    if (a && g.total > 0) void kvSet(GIFTS_SEEN_KEY, acknowledge(a, g));
  }, []);

  // A streak or weekly-goal gift that arrives while the app is open (a card with a gift this device had not seen before) gets the happy moment too:
  // confetti (not under reduced motion) and one tick. The first card seen only notes where things stand.
  const knownGifts = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!recent) return;
    const known = knownGifts.current;
    knownGifts.current = new Set(recent.map((g) => g.id));
    if (!known) return;
    if (recent.some((g) => !known.has(g.id) && (g.kind === 'streak' || g.kind === 'weekly'))) {
      void celebrate('credits');
      haptic('success');
    }
  }, [recent]);

  // Leaving the page after the gift had been on screen for a while counts as seen.
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    if (gifts.total > 0 && shownAt.current === null) shownAt.current = Date.now();
    if (gifts.total === 0) shownAt.current = null;
  }, [gifts.total]);
  useEffect(
    () => () => {
      if (shownAt.current !== null && Date.now() - shownAt.current >= GLOW_SEEN_AFTER_MS) acknowledgeGifts();
    },
    [acknowledgeGifts],
  );

  // Medals: the first look just notes where the dentist stands; a medal reached later shines once, then counts as seen.
  const latestMedal = medals?.find((m) => m.latest)?.n ?? 0;
  const dated = useRef<number | null>(null);
  const shineMedal = newMedal(medals, medalStored === undefined ? null : medalStored);
  useEffect(() => {
    if (!medals || medalStored === undefined) return;
    if (medalStored === null) {
      void kvSet(MEDAL_SEEN_KEY, latestMedal);
      return;
    }
    if (latestMedal > medalStored) {
      if (dated.current !== latestMedal) {
        dated.current = latestMedal;
        void noteMedalDates(medals, medalStored, Date.now());
      }
      const id = window.setTimeout(() => void kvSet(MEDAL_SEEN_KEY, latestMedal), MEDAL_SHINE_MS);
      return () => window.clearTimeout(id);
    }
  }, [medals, medalStored, latestMedal]);

  return { gifts, acknowledgeGifts, shineMedal, loaded: stored !== undefined && medalStored !== undefined };
}

/** Remember the day medals above `seen` were first seen reached (never overwrites a date already kept). Never throws. */
export async function noteMedalDates(medals: Medal[], seen: number, now: number): Promise<void> {
  try {
    const dates = await kvGet<Record<string, number>>(MEDAL_DATES_KEY, {});
    const next = { ...dates };
    for (const m of medals) if (m.reached && m.n > seen && next[m.n] === undefined) next[m.n] = now;
    if (Object.keys(next).length !== Object.keys(dates).length) await kvSet(MEDAL_DATES_KEY, next);
  } catch {
    /* the date is a nicety */
  }
}

/** Device-only: the dentist's own choice for the phone's rewards row (open or closed), and the "almost there" level already pointed out. */
export const REWARDS_OPEN_KEY = 'hero.rewardsOpen';
export const ALMOST_SEEN_KEY = 'hero.almostSeen';
/** How long an "almost there" level is on screen before it counts as pointed out. */
const ALMOST_SHOW_MS = 4_000;

/** The box is open until the dentist says otherwise (the phone box has room now). */
const REWARDS_OPEN_DEFAULT = true;

/**
 * The phone's rewards row is an accordion: open by default and remembered, so a saved "closed" stays closed. It opens by itself while
 * something worth seeing is there (a new gift, a new medal, or an "almost there" level pointed out for the first time) so a gift is
 * never hidden behind a tap; after "Got it" (or when the medal / pointer has been shown) it goes back to the dentist's own choice.
 * `almostKey` names the next level while it is almost reached.
 *
 * The tap lives in React state and answers on the same frame; the saved value is only where the NEXT visit starts. An automatic open
 * happens only when a reason ARRIVES (a gift total that goes up, a different medal, a different almost-there level), never because
 * a reason that was already there expired, so closing the box while a gift is waiting is not undone four seconds later.
 * Until the saved choice has been read `open` is false (the row stays, the body is held back), so a saved "closed" never flashes
 * open and the row does not jump; a tap in that moment still works and wins.
 */
export function useRewardsOpen(giftsTotal: number, shineMedal: number | null, almostKey: string | null) {
  const stored = useLiveQuery(() => kvGet<boolean>(REWARDS_OPEN_KEY, REWARDS_OPEN_DEFAULT), [], undefined);
  const almostSeen = useLiveQuery(() => kvGet<string | null>(ALMOST_SEEN_KEY, null), [], undefined);
  const newAlmost = almostKey !== null && almostSeen !== undefined && almostSeen !== almostKey;
  const almost = newAlmost ? almostKey : null;

  /** The dentist's tap in this visit (null: not tapped yet). */
  const [choice, setChoice] = useState<boolean | null>(null);
  /** A reason to be open that arrived and has not been answered by a tap. */
  const [auto, setAuto] = useState(false);
  const [last, setLast] = useState<{ gifts: number; medal: number | null; almost: string | null }>({ gifts: 0, medal: null, almost: null });

  // Compared while rendering (not in an effect) so there is no frame where a new reason is there but the box has not opened yet.
  if (last.gifts !== giftsTotal || last.medal !== shineMedal || last.almost !== almost) {
    const arrived = giftsTotal > last.gifts || (shineMedal !== null && shineMedal !== last.medal) || (almost !== null && almost !== last.almost);
    setLast({ gifts: giftsTotal, medal: shineMedal, almost });
    if (arrived) setAuto(true);
    else if (giftsTotal === 0 && shineMedal === null && almost === null) setAuto(false); // every reason is over: back to the saved choice
  }

  useEffect(() => {
    if (!newAlmost || almostKey === null) return;
    const id = window.setTimeout(() => void kvSet(ALMOST_SEEN_KEY, almostKey).catch(() => undefined), ALMOST_SHOW_MS);
    return () => window.clearTimeout(id);
  }, [newAlmost, almostKey]);

  const open = auto || (choice ?? stored ?? false);
  const toggle = useCallback(() => {
    const next = !open;
    setChoice(next);
    setAuto(false);
    void kvSet(REWARDS_OPEN_KEY, next).catch(() => undefined); // a failed save only means the next visit starts from the old value
  }, [open]);
  return { open, toggle };
}
