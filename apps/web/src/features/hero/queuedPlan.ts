import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import type { LocalizedText, NotificationDto, SubscriptionResponse } from '@casecapture/shared';
import { kvDelete, kvGet, kvSet } from '@/storage/db';
import { useBilling } from '@/features/billing/store';
import { pick } from '@/features/billing/logic';

/**
 * The plan that is already queued to start after the current one ("renewal in the queue"), worked out from what THIS DEVICE
 * knows, without a network call, so the Home box is right even when the Plans page was never opened in this session:
 *
 *  1. the loaded subscription (`useBilling.subscription.scheduled`), the server's own answer; when it is loaded it is the
 *     authority, and it also refreshes the device stamp (3) or clears it when nothing is queued any more;
 *  2. a "payment approved, scheduled" notification already delivered at app start (`useBilling.notifications`);
 *  3. a device-only stamp, `hero.queuedPlan` (the `hero.` prefix never travels in a backup), left by an earlier session, so an
 *     offline start still knows.
 *
 * A queued plan counts only while its start date is in the future. Once it has started the licence card itself shows it, and a
 * stale stamp therefore does no harm. Trade-off, on purpose: a queue the dentist (or the owner) cancelled is forgotten the next
 * time the subscription loads, not before.
 */

export const QUEUED_PLAN_KEY = 'hero.queuedPlan';

/** A queued plan as stored and as passed around: its name (both languages, or one plain string) and when it starts (ISO). */
export interface QueuedPlan {
  name: LocalizedText | string;
  startsAt: string;
}

/** What the box needs: the name in the reader's language and the start date. */
export interface QueuedPlanView {
  name: string;
  startsAt: string;
}

const isFuture = (startsAt: unknown, now: number): startsAt is string => {
  if (typeof startsAt !== 'string' || !startsAt) return false;
  const ms = Date.parse(startsAt);
  return Number.isFinite(ms) && ms > now;
};

const asName = (v: unknown): LocalizedText | string | null => {
  if (typeof v === 'string') return v.trim() ? v : null;
  if (v && typeof v === 'object') {
    const o = v as Partial<LocalizedText>;
    if (typeof o.en === 'string' || typeof o.ar === 'string') return { en: o.en ?? o.ar ?? '', ar: o.ar ?? o.en ?? '' };
  }
  return null;
};

/** The stamp as read back from storage: anything that is not a plan with a name and a start date is nothing. */
export function readStamp(raw: unknown): QueuedPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = asName(o.name);
  return name && typeof o.startsAt === 'string' ? { name, startsAt: o.startsAt } : null;
}

/** The plan that starts soonest and is still ahead (the server lists them in order; the first one wins when it is valid). */
export function fromSubscription(sub: Pick<SubscriptionResponse, 'scheduled'>, now: number): QueuedPlan | null {
  const list = (sub.scheduled ?? []).filter((s) => isFuture(s.startsAt, now));
  const first = list.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  return first ? { name: asName(first.planName) ?? first.planName, startsAt: first.startsAt } : null;
}

/** A "payment approved" notice for a plan that was queued behind the current one, and has not started yet. */
export function fromNotifications(list: readonly Pick<NotificationDto, 'type' | 'data'>[], now: number): QueuedPlan | null {
  let best: QueuedPlan | null = null;
  for (const n of list) {
    if (n.type !== 'payment_approved') continue;
    const d = n.data ?? {};
    if (d.kind === 'pack' || d.kind === 'topup' || d.scheduled !== true || !isFuture(d.startsAt, now)) continue;
    const name = asName(d.name);
    if (!name) continue;
    if (!best || Date.parse(d.startsAt as string) < Date.parse(best.startsAt)) best = { name, startsAt: d.startsAt as string };
  }
  return best;
}

export type StampWrite = { action: 'set'; value: QueuedPlan } | { action: 'clear' } | null;

export interface QueuedInput {
  subscription: Pick<SubscriptionResponse, 'scheduled'> | null;
  notifications: readonly Pick<NotificationDto, 'type' | 'data'>[];
  /** The stamp from the device; `undefined` while it is still being read. */
  stamp: QueuedPlan | null | undefined;
  now: number;
}

const same = (a: QueuedPlan | null, b: QueuedPlan | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Which queued plan to believe, and what (if anything) to write to the device stamp. Pure. */
export function resolveQueuedPlan(input: QueuedInput): { plan: QueuedPlan | null; write: StampWrite } {
  const { subscription, notifications, now } = input;
  const stamp = input.stamp === undefined ? null : input.stamp;
  if (subscription) {
    const plan = fromSubscription(subscription, now);
    if (plan) return { plan, write: same(plan, stamp) ? null : { action: 'set', value: plan } };
    // The server says nothing is queued: believe it, and forget an old stamp.
    return { plan: null, write: input.stamp === undefined || input.stamp === null ? null : { action: 'clear' } };
  }
  const fromNotice = fromNotifications(notifications, now);
  if (fromNotice) return { plan: fromNotice, write: input.stamp === undefined || same(fromNotice, stamp) ? null : { action: 'set', value: fromNotice } };
  return { plan: stamp && isFuture(stamp.startsAt, now) ? stamp : null, write: null };
}

/** The queued plan for the Home box, in the reader's language (null = none queued). Reads and keeps the device stamp. */
export function useQueuedPlan(): QueuedPlanView | null {
  const { i18n } = useTranslation();
  const subscription = useBilling((s) => s.subscription);
  const notifications = useBilling((s) => s.notifications);
  const raw = useLiveQuery(async () => kvGet<unknown>(QUEUED_PLAN_KEY, null), [], undefined);
  const stamp = raw === undefined ? undefined : readStamp(raw);
  const now = Date.now();
  const { plan, write } = resolveQueuedPlan({ subscription, notifications, stamp, now });

  const signature = write ? (write.action === 'set' ? `set:${write.value.startsAt}:${JSON.stringify(write.value.name)}` : 'clear') : '';
  useEffect(() => {
    if (!write) return;
    if (write.action === 'set') void kvSet(QUEUED_PLAN_KEY, write.value).catch(() => undefined);
    else void kvDelete(QUEUED_PLAN_KEY).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature names the write
  }, [signature]);

  if (!plan) return null;
  const name = typeof plan.name === 'string' ? plan.name : pick(plan.name, i18n.language);
  return { name, startsAt: plan.startsAt };
}
