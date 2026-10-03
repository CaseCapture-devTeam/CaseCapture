import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { kvGet, kvSet } from '@/storage/db';
import { useBilling } from '@/features/billing/store';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import type { Medal } from './heroModel';
import { acknowledge, initialAck, newMedal, unseenGifts, useGiftSignals, type GiftAck, type UnseenGifts } from './rewardSignals';

/** Device-only (the `hero.` prefix never travels): which gifts were acknowledged, and the highest medal already looked at. */
export const GIFTS_SEEN_KEY = 'hero.giftsSeen';
export const MEDAL_SEEN_KEY = 'hero.medalSeen';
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
  const price = useCreditPrice();
  const stored = useLiveQuery(() => kvGet<GiftAck | null>(GIFTS_SEEN_KEY, null), [], undefined);
  const medalStored = useLiveQuery(() => kvGet<number | null>(MEDAL_SEEN_KEY, null), [], undefined);

  // The first time on this device: start counting from yesterday, so a brand-new account's welcome gift still shows once.
  const first = useMemo(() => initialAck(Date.now()), []);
  useEffect(() => {
    if (stored === null) void kvSet(GIFTS_SEEN_KEY, first);
  }, [stored, first]);
  const ack = stored === undefined ? null : (stored ?? first);

  const gifts = useMemo(() => (ack ? unseenGifts({ notifications, ledger, signals, pricePerCase: price, now: Date.now() }, ack) : EMPTY), [ack, notifications, ledger, signals, price]);
  const latest = useRef({ ack, gifts });
  latest.current = { ack, gifts };
  const acknowledgeGifts = useCallback(() => {
    const { ack: a, gifts: g } = latest.current;
    if (a && g.total > 0) void kvSet(GIFTS_SEEN_KEY, acknowledge(a, g));
  }, []);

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
  const shineMedal = newMedal(medals, medalStored === undefined ? null : medalStored);
  useEffect(() => {
    if (!medals || medalStored === undefined) return;
    if (medalStored === null) {
      void kvSet(MEDAL_SEEN_KEY, latestMedal);
      return;
    }
    if (latestMedal > medalStored) {
      const id = window.setTimeout(() => void kvSet(MEDAL_SEEN_KEY, latestMedal), MEDAL_SHINE_MS);
      return () => window.clearTimeout(id);
    }
  }, [medals, medalStored, latestMedal]);

  return { gifts, acknowledgeGifts, shineMedal, loaded: stored !== undefined && medalStored !== undefined };
}

/** Device-only: the dentist's own choice for the phone's rewards row (open or closed), and the "almost there" level already pointed out. */
export const REWARDS_OPEN_KEY = 'hero.rewardsOpen';
export const ALMOST_SEEN_KEY = 'hero.almostSeen';
/** How long an "almost there" level is on screen before it counts as pointed out. */
const ALMOST_SHOW_MS = 4_000;

/**
 * The phone's rewards row is an accordion: open by default (the box has room now) and remembered, so a saved "closed" stays closed. It opens by itself while something worth seeing
 * is there (a new gift, a new medal, or an "almost there" level pointed out for the first time) so a gift is never hidden behind
 * a tap; after "Got it" it goes back to the dentist's own choice. `almostKey` names the next level while it is almost reached.
 */
export function useRewardsOpen(giftsTotal: number, shineMedal: number | null, almostKey: string | null) {
  const stored = useLiveQuery(() => kvGet<boolean>(REWARDS_OPEN_KEY, true), [], undefined);
  const almostSeen = useLiveQuery(() => kvGet<string | null>(ALMOST_SEEN_KEY, null), [], undefined);
  const newAlmost = almostKey !== null && almostSeen !== undefined && almostSeen !== almostKey;
  const [auto, setAuto] = useState(false);
  const hadGifts = useRef(false);

  useEffect(() => {
    if (giftsTotal > 0 || shineMedal !== null || newAlmost) setAuto(true);
  }, [giftsTotal, shineMedal, newAlmost]);
  useEffect(() => {
    if (giftsTotal > 0) hadGifts.current = true;
    else if (hadGifts.current) {
      hadGifts.current = false;
      setAuto(false);
    }
  }, [giftsTotal]);
  useEffect(() => {
    if (!newAlmost || almostKey === null) return;
    const id = window.setTimeout(() => void kvSet(ALMOST_SEEN_KEY, almostKey), ALMOST_SHOW_MS);
    return () => window.clearTimeout(id);
  }, [newAlmost, almostKey]);

  const open = (stored ?? true) || auto;
  const toggle = useCallback(() => {
    setAuto(false);
    void kvSet(REWARDS_OPEN_KEY, !open);
  }, [open]);
  return { open, toggle };
}
