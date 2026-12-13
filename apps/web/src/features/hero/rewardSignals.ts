import { create } from 'zustand';
import { creditsOf, type LicenceRewards, type NotificationDto, type WalletLedgerEntryDto } from '@casecapture/shared';

/**
 * "A new gift arrived": the signals behind the glow of the rewards box. Pure functions plus one tiny store; nothing here
 * calls the network. A gift is free cases the system gave the dentist (an invite reward, a loyalty-level gift, a campaign, an
 * owner-granted bonus). Three sources, most reliable first:
 *
 *  1. In-app notifications that sync already delivers (`referral_reward`, `level_reached`): each has a stable id.
 *  2. The wallet ledger, when the Plans page has loaded it: 'bonus' rows with no payment request (a gift, not the bonus that
 *     comes with a recharge). Adjustments are NOT counted: a staff correction is not a gift, and the ledger hides the reason.
 *  3. Signals pushed by other features through `pushGiftSignal` (see below), for example an announcement of a campaign gift.
 *
 * The licence card's `rewards.recent` (the last few gifts of 30 days, with the same ids as their wallet-ledger rows) is a fourth source: it is the only one that
 * knows a streak or weekly-goal gift (those have no notification), and it needs no extra request. Its ids are the ledger ids (`l:<id>`), so the same
 * gift from the card and from the ledger is one gift, and "Got it" works once.
 *
 * A rise of `giftsEarned` is not used as a fourth source: it comes from the same wallet answer as the ledger, so it could only
 * ever repeat (or double count) what source 2 already says.
 *
 * REGISTRATION POINT: another feature that gives a gift calls `pushGiftSignal({ ids: ['campaign:eid-2026'], cases: 3,
 * reason: 'campaign', at: Date.now(), label: 'Eid gift' })`. The `id` must be stable (the same gift never gets two ids), because
 * it is what "Got it" remembers. `label` replaces the default reason text. Nothing else is needed: the box picks it up.
 */

type GiftReason = 'invite' | 'shared' | 'colleague' | 'invited' | 'level' | 'campaign' | 'granted' | 'gift' | 'streak' | 'weekly';

export interface Gift {
  /** Every id this one gift is known by (its notification and its ledger row are one gift). */
  ids: string[];
  /** Whole free cases. */
  cases: number;
  reason: GiftReason;
  /** `level` gifts: the level that was reached. */
  levelId?: string;
  /** Replaces the default words for the reason (a campaign's own name). */
  label?: string;
  /** ms epoch when the gift was given. */
  at: number;
}

/** What the dentist has already seen: the gift ids and the newest time. Kept on this device (kv `hero.giftsSeen`). */
export interface GiftAck {
  ids: string[];
  at: number;
}

export interface GiftInputs {
  notifications: Pick<NotificationDto, 'id' | 'type' | 'data' | 'createdAt'>[];
  /** null while the wallet is not loaded. */
  ledger: Pick<WalletLedgerEntryDto, 'id' | 'kind' | 'amount' | 'paymentRequestId' | 'levelId' | 'createdAt'>[] | null;
  signals: Gift[];
  /** The licence card's recent gifts (`rewards.recent`); null / missing on an older card or server. */
  licence?: LicenceRewards['recent'] | null;
  /** Piasters per case, to turn ledger amounts into cases. */
  pricePerCase: number;
  now: number;
}

export interface UnseenGifts {
  /** Free cases in all unseen gifts together. */
  total: number;
  /** Newest first. */
  items: Gift[];
  /** The lines the box shows (at most `MAX_GIFT_LINES`). */
  lines: Gift[];
  /** Gifts that do not fit in the lines ("and 2 more"). */
  more: number;
  /** Every id of every unseen gift, for "Got it". */
  ids: string[];
  /** Newest gift time. */
  latestAt: number;
}

export const MAX_GIFT_LINES = 3;
/** A gift older than this is never announced, however long the dentist stayed away. */
export const GIFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** A notification and a ledger row this close in time, for the same number of cases, are the same gift. */
const GIFT_MATCH_MS = 10 * 60 * 1000;
/** The first time the box runs on a device, gifts from the last day still count as new (a welcome gift of a brand-new account). */
export const FIRST_RUN_WINDOW_MS = 24 * 60 * 60 * 1000;
const ACK_KEEP = 60;

export const initialAck = (now: number): GiftAck => ({ ids: [], at: now - FIRST_RUN_WINDOW_MS });

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const ms = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

/** The gifts that notifications describe. Others (payments, plans) are not gifts. */
export function giftsFromNotifications(list: GiftInputs['notifications']): Gift[] {
  const out: Gift[] = [];
  for (const n of list) {
    const d = n.data ?? {};
    if (n.type === 'referral_reward') {
      const cases = num(d.credits);
      if (cases > 0) out.push({ ids: [`n:${n.id}`], cases, reason: d.role === 'inviter' ? 'invite' : d.role === 'sharer' ? 'shared' : 'invited', at: ms(n.createdAt) });
    } else if (n.type === 'level_reached') {
      const cases = num(d.giftCredits);
      if (cases > 0) out.push({ ids: [`n:${n.id}`], cases, reason: 'level', levelId: typeof d.level === 'string' ? d.level : undefined, at: ms(n.createdAt) });
    }
  }
  return out;
}

/** The gifts the wallet ledger records: a 'bonus' row with no payment request. Whole cases only (a part of a case is not shown). */
export function giftsFromLedger(ledger: NonNullable<GiftInputs['ledger']>, pricePerCase: number): Gift[] {
  const out: Gift[] = [];
  for (const row of ledger) {
    if (row.kind !== 'bonus' || row.paymentRequestId || row.amount <= 0) continue;
    const cases = creditsOf(row.amount, pricePerCase);
    if (cases <= 0) continue;
    out.push({ ids: [`l:${row.id}`], cases, reason: row.levelId ? 'level' : 'gift', levelId: row.levelId ?? undefined, at: ms(row.createdAt) });
  }
  return out;
}

/** The gifts the licence card lists. The id is the wallet-ledger row's, so it matches the ledger source exactly. */
export function giftsFromLicence(recent: LicenceRewards['recent']): Gift[] {
  // The card's 'invite' gift can be an invite OR a shared case (it does not say which): a neutral line that is true for both. The bell
  // notice (merged in first) knows which and wins whenever it is on the device.
  const reasons = { level: 'level', streak: 'streak', weekly: 'weekly', invite: 'colleague', campaign: 'campaign' } as const;
  return recent.filter((g) => g.cases > 0).map((g) => ({ ids: [`l:${g.id}`], cases: g.cases, reason: reasons[g.kind], ...(g.levelId ? { levelId: g.levelId } : {}), at: g.at }));
}

/** One gift that two sources both report becomes one: the notification (it knows the reason) and the ledger row (same cases, within minutes). */
function mergeGifts(primary: Gift[], secondary: Gift[]): Gift[] {
  const taken = new Set<number>();
  const merged = primary.map((p) => {
    const i = secondary.findIndex((s, idx) => !taken.has(idx) && s.cases === p.cases && Math.abs(s.at - p.at) <= GIFT_MATCH_MS);
    if (i < 0) return p;
    taken.add(i);
    return { ...p, ids: [...p.ids, ...secondary[i]!.ids] };
  });
  return [...merged, ...secondary.filter((_, i) => !taken.has(i))];
}

/**
 * The gifts the dentist has not seen yet: newer than what was acknowledged, not acknowledged by id, not older than 30 days.
 * Sources are de-duplicated (a notification and its ledger row are one gift), newest first.
 */
export function unseenGifts(inputs: GiftInputs, ack: GiftAck): UnseenGifts {
  const fromNotes = giftsFromNotifications(inputs.notifications);
  const fromLedger = inputs.ledger ? giftsFromLedger(inputs.ledger, inputs.pricePerCase) : [];
  // Pushed signals are matched first against what they could duplicate, then the notification and ledger sources against each other.
  const fromLicence = inputs.licence ? giftsFromLicence(inputs.licence) : [];
  // The licence card knows the kind of every gift (streak, weekly), the ledger does not: merge the card in BEFORE the ledger so the kind survives.
  const all = mergeGifts(mergeGifts(mergeGifts(inputs.signals, fromNotes), fromLicence), fromLedger);
  const seen = new Set(ack.ids);
  const items = all
    .filter((g) => g.cases > 0 && g.at > ack.at && inputs.now - g.at <= GIFT_MAX_AGE_MS && !g.ids.some((id) => seen.has(id)))
    .sort((a, b) => b.at - a.at);
  return {
    total: items.reduce((n, g) => n + g.cases, 0),
    items,
    lines: items.slice(0, MAX_GIFT_LINES),
    more: Math.max(0, items.length - MAX_GIFT_LINES),
    ids: items.flatMap((g) => g.ids),
    latestAt: items.reduce((t, g) => Math.max(t, g.at), 0),
  };
}

/** After "Got it": remember the gifts' ids and the newest time (bounded, newest ids kept). */
export function acknowledge(ack: GiftAck, gifts: UnseenGifts): GiftAck {
  return { ids: [...ack.ids, ...gifts.ids].slice(-ACK_KEEP), at: Math.max(ack.at, gifts.latestAt) };
}

/** Gifts pushed by other features (see the note at the top). */
export const useGiftSignals = create<{ signals: Gift[] }>(() => ({ signals: [] }));

export function pushGiftSignal(gift: Gift): void {
  useGiftSignals.setState((s) => (s.signals.some((x) => x.ids.some((id) => gift.ids.includes(id))) ? s : { signals: [...s.signals, gift].slice(-20) }));
}

/** The medal that was reached since the dentist last looked (it shines once), or null. `seen` null = never looked: nothing is new. */
export function newMedal(medals: { n: number; latest: boolean }[] | null, seen: number | null): number | null {
  if (!medals || seen === null) return null;
  const latest = medals.find((m) => m.latest);
  return latest && latest.n > seen ? latest.n : null;
}
