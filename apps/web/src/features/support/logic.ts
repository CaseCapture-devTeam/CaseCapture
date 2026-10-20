import {
  isRealTime,
  SUPPORT_BODY_MAX,
  SUPPORT_PAGE_SIZE,
  SUPPORT_POLL_ACTIVE_MS,
  SUPPORT_POLL_IDLE_AFTER_MS,
  SUPPORT_POLL_IDLE_MS,
  type SupportContextMeta,
  type SupportMessageDto,
  type SupportSender,
} from '@casecapture/shared';

/** Pure pieces of the support chat (poll rhythm, reveal timing, grouping, merging). No React, no network. */

/** How long to wait before the next poll; `null` = do not poll (the tab is hidden). Errors slow the rhythm down (x2 each, at most a minute). */
export function nextPollDelay(opts: { hidden: boolean; idleMs: number; failures?: number }): number | null {
  if (opts.hidden) return null;
  const base = opts.idleMs >= SUPPORT_POLL_IDLE_AFTER_MS ? SUPPORT_POLL_IDLE_MS : SUPPORT_POLL_ACTIVE_MS;
  const failures = Math.max(0, opts.failures ?? 0);
  return Math.min(base * 2 ** failures, 60_000);
}

/** How long the typing dots show before an automatic message appears: 600 to 1200 ms (`rand` is 0..1). */
export function revealDelay(rand: number): number {
  return 600 + Math.round(Math.min(1, Math.max(0, rand)) * 600);
}

/** Add new messages to the ones already shown: no duplicates, always in id order. */
export function mergeMessages(existing: readonly SupportMessageDto[], incoming: readonly SupportMessageDto[]): SupportMessageDto[] {
  const byId = new Map<number, SupportMessageDto>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export const lastMessageId = (messages: readonly SupportMessageDto[]): number | undefined => (messages.length > 0 ? Math.max(...messages.map((m) => m.id)) : undefined);

/** A message the dentist wrote that the server has not confirmed yet (or could not take). */
export interface LocalMessage {
  clientId: string;
  body: string;
  createdAt: string;
  status: 'sending' | 'failed';
  /** A picture waiting to be confirmed: kept (with its blob) so a failed send can be tried again. */
  image?: { blob: Blob; url: string; width: number; height: number; context: SupportContextMeta };
}

/** Unsent messages that the server already returned (a poll can beat the reply to the send) are not shown twice. */
export function visiblePending(pending: readonly LocalMessage[], messages: readonly SupportMessageDto[]): LocalMessage[] {
  const known = new Set(messages.map((m) => m.clientId).filter((c): c is string => c !== null));
  return pending.filter((p) => !known.has(p.clientId));
}

/** The assistant's greeting is shown locally (before anything is sent) while the whole history is loaded and holds none. */
export function shouldShowLocalGreeting(messages: readonly SupportMessageDto[], complete: boolean): boolean {
  return complete && !messages.some((m) => m.botKey === 'greeting');
}

export function isHistoryComplete(received: number): boolean {
  return received < SUPPORT_PAGE_SIZE;
}

export const unreadBadge = (n: number): string => (n > 9 ? '9+' : String(n));

export function canSend(body: string, opts: { online: boolean; sending?: boolean }): boolean {
  const len = body.trim().length;
  return opts.online && len > 0 && body.length <= SUPPORT_BODY_MAX && !opts.sending;
}

/** The counter appears only when the limit is near. */
export const showCounter = (length: number): boolean => length >= SUPPORT_BODY_MAX - 200;

// ---------------------------------------------------------------- grouping

export interface MessageLike {
  id: number | string;
  sender: SupportSender;
  authorName: string | null;
  createdAt: string;
}

export interface Cluster<T extends MessageLike> {
  sender: SupportSender;
  authorName: string | null;
  messages: T[];
}

export interface DayGroup<T extends MessageLike> {
  /** Local calendar day, YYYY-MM-DD. */
  key: string;
  clusters: Cluster<T>[];
}

const CLUSTER_GAP_MS = 5 * 60_000;

export function localDayKey(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The same day key for a moment in ms. A moment that is not real (0, missing, NaN) is filed under today instead of crashing or printing 1970. */
export function localDayKeyOfMs(ms: number): string {
  return localDayKey(new Date(isRealTime(ms) ? ms : Date.now()).toISOString());
}

/**
 * Messages (oldest first) grouped by calendar day, and inside a day into clusters of the same sender written
 * within five minutes of each other: a cluster shows its name and avatar once.
 */
export function groupMessages<T extends MessageLike>(messages: readonly T[]): DayGroup<T>[] {
  const days: DayGroup<T>[] = [];
  let lastTime = 0;
  for (const m of messages) {
    const key = localDayKey(m.createdAt);
    const time = Date.parse(m.createdAt);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, clusters: [] };
      days.push(day);
    }
    const cluster = day.clusters[day.clusters.length - 1];
    if (cluster && cluster.sender === m.sender && cluster.authorName === m.authorName && time - lastTime <= CLUSTER_GAP_MS) cluster.messages.push(m);
    else day.clusters.push({ sender: m.sender, authorName: m.authorName, messages: [m] });
    lastTime = time;
  }
  return days;
}

export type DayLabel = { kind: 'today' } | { kind: 'yesterday' } | { kind: 'date'; date: Date };

/** "Today", "Yesterday" or the date, for a day key, relative to `now`. */
export function dayLabelOf(key: string, now: Date = new Date()): DayLabel {
  const today = localDayKey(now.toISOString());
  if (key === today) return { kind: 'today' };
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === localDayKey(yesterday.toISOString())) return { kind: 'yesterday' };
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return { kind: 'date', date: new Date(y, m - 1, d) };
}
