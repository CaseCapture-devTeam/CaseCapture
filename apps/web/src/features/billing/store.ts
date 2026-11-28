import { create } from 'zustand';
import type { NotificationDto, PaymentRequestDto, PlansResponse, SubscriptionResponse, WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { kvGet, kvSet, type PendingRequestRow } from '@/storage/db';
import { metaStore } from '@/storage/metaDb';
import { toast } from '@/ui/overlays';
import { celebrate, markLevelCelebrated } from '@/features/engagement/celebrate';
import { useReferral } from '@/features/referral/store';
import { billingApi } from './api';
import { announcementDuration, createNotificationHandler, notificationText } from './notifications';
import { createPendingFlusher, dexiePendingStore, newPendingRow } from './pending';
import type { SubmissionFields } from './logic';

/**
 * One place for everything the plan screens show: plans (cached for offline), the subscription, payment requests,
 * requests waiting to be sent, and notifications. No react-query: each part has `status` + `error` so every screen
 * can draw loading / empty / error states.
 */

interface Load {
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Machine word of the failure (offline, unknown, …) — the screen translates it. */
  error: string | null;
}
const IDLE: Load = { status: 'idle', error: null };
const LOADING: Load = { status: 'loading', error: null };
const READY: Load = { status: 'ready', error: null };

const errorCode = (e: unknown): string => (isApiError(e) ? e.code : 'unknown');

const PLANS_CACHE_KEY = 'billing.plans';
const NOTIFIED_KEY = 'billing.notified';
const NOTIFIED_KEEP = 60;

export interface BillingState {
  plans: PlansResponse | null;
  plansState: Load;
  /** True while the plans on screen come from the copy saved on this device (offline). */
  plansStale: boolean;
  subscription: SubscriptionResponse | null;
  subState: Load;
  requests: PaymentRequestDto[] | null;
  requestsState: Load;
  /** The pay-as-you-go wallet (balance, tiers, last 50 movements). */
  wallet: WalletResponse | null;
  walletState: Load;
  pending: PendingRequestRow[];
  notifications: NotificationDto[];
  unreadCount: number;

  loadPlans: () => Promise<void>;
  loadSubscription: () => Promise<void>;
  loadRequests: () => Promise<void>;
  loadWallet: () => Promise<void>;
  /** Plans + subscription + requests (each fails on its own). */
  load: () => Promise<void>;
  /** Same as load, for "something changed" moments (a payment was approved, a request was sent). */
  refresh: () => Promise<void>;
  cancelRequest: (id: string) => Promise<void>;

  loadPending: () => Promise<void>;
  queuePending: (fields: SubmissionFields, receipt: File) => Promise<PendingRequestRow>;
  discardPending: (id: string) => Promise<void>;
  retryPending: (id: string) => Promise<void>;
  flushPending: () => Promise<void>;

  loadNotifications: () => Promise<void>;
  ingestNotifications: (list: NotificationDto[]) => Promise<void>;
  markAllRead: () => Promise<void>;

  reset: () => void;
}

/* -------- "already announced" memory (per dentist, on this device) -------- */

let seenIds: Set<string> | null = null;
let seenOwner: string | null = null;

/* -------- "marked as read" memory (this session) --------
 * Opening the bell marks every notice up to the newest one it shows, on the server too. While that request is on its way, and for
 * any answer that was asked before it finished, the device must not count those notices as unread again. */

/** Notices created at or before this moment (server clock, ISO) were marked read by this device. */
let markedUpTo: string | null = null;
/** When they were marked (stamped on the notices as their `readAt`). */
let markedAt: string | null = null;
/** Marks currently on their way to the server. */
let marksInFlight = 0;
/** Changes whenever a mark starts or ends: a list answer asked before the change may be out of date. */
let markEpoch = 0;
/** Changes on reset (sign-out), so an old request does not touch the next account's state. */
let markGeneration = 0;

/** The load in progress (one per dentist): two deliveries at the same moment (sync + the bell) must share ONE load. */
let seenLoading: { owner: string | null; promise: Promise<Set<string>> } | null = null;

async function ensureSeen(): Promise<Set<string>> {
  const owner = useSession.getState().user?.id ?? null;
  if (seenIds && seenOwner === owner) return seenIds;
  // A second caller waits for the first load instead of starting its own: otherwise the second load would replace the set the first caller
  // had just added ids to (its write to storage not finished yet), and the same notice would pop up twice.
  if (seenLoading?.owner === owner) return seenLoading.promise;
  const promise = (async () => {
    let stored: string[] = [];
    try {
      stored = await kvGet<string[]>(NOTIFIED_KEY, []);
    } catch {
      /* database not open: start empty */
    }
    // Keep ids this dentist's notices were already announced with while the storage read was on its way.
    const set = new Set([...stored, ...(seenIds && seenOwner === owner ? seenIds : [])]);
    seenIds = set;
    seenOwner = owner;
    return set;
  })();
  seenLoading = { owner, promise };
  try {
    return await promise;
  } finally {
    if (seenLoading?.promise === promise) seenLoading = null;
  }
}

const handleNotifications = createNotificationHandler({
  seen: {
    has: (id) => seenIds?.has(id) ?? false,
    add: async (ids) => {
      // Update the in-memory set before anything is awaited, so an overlapping call already sees these ids.
      const set = (seenIds ??= new Set());
      ids.forEach((id) => set.add(id));
      try {
        await kvSet(NOTIFIED_KEY, [...set].slice(-NOTIFIED_KEEP));
      } catch {
        /* not fatal: at worst the message shows once more */
      }
    },
  },
  refreshSession: () => useSession.getState().refresh(),
  refreshBilling: () => useBilling.getState().refresh(),
  announce: (n) => {
    // A new level may already have been celebrated from the charge answer; do not repeat it.
    if (n.type === 'level_reached') {
      const id = String((n.data as { level?: unknown }).level ?? '');
      if (id && !markLevelCelebrated(id)) return;
      void celebrate('level');
    } else if (n.type === 'payment_approved' && (n.data as { kind?: unknown }).kind === 'topup') {
      void celebrate('credits');
    } else if (n.type === 'referral_reward') {
      void celebrate('credits');
      void useReferral.getState().load();
    }
    const text = notificationText(n, i18n.t.bind(i18n), i18n.language, useBilling.getState().wallet?.pricePerCase ?? useSession.getState().licence?.wallet?.pricePerCase);
    toast(text.body ? `${text.title} — ${text.body}` : text.title, { tone: n.type === 'payment_rejected' ? 'error' : n.type === 'payment_approved' ? 'ok' : 'default', duration: announcementDuration(n) });
  },
});

/* -------- requests waiting for the internet -------- */

const flusher = createPendingFlusher({
  store: dexiePendingStore,
  submit: (fields, receipt, fileName) => billingApi.submit(fields, receipt, fileName),
  isOnline: () => (typeof navigator === 'undefined' || navigator.onLine !== false) && useSession.getState().online,
  onSent: async (_row, request) => {
    toast(i18n.t('billing.offlineSent', { code: request.referenceCode }), { tone: 'ok' });
    await useBilling.getState().loadPending();
    await useBilling.getState().loadRequests();
  },
  onFailed: async () => {
    toast(i18n.t('billing.offlineFailedToast'), { tone: 'error' });
    await useBilling.getState().loadPending();
  },
});

export const useBilling = create<BillingState>((set, get) => ({
  plans: null,
  plansState: IDLE,
  plansStale: false,
  subscription: null,
  subState: IDLE,
  requests: null,
  requestsState: IDLE,
  wallet: null,
  walletState: IDLE,
  pending: [],
  notifications: [],
  unreadCount: 0,

  async loadPlans() {
    if (!get().plans) {
      // Asking again: a failure left by an earlier attempt is over until this one says otherwise (no error flash while the saved copy is read).
      if (get().plansState.status !== 'ready') set({ plansState: LOADING });
      // Show the saved copy straight away (prices rarely change), then check the server.
      try {
        const cached = await metaStore.kvGet<PlansResponse>(PLANS_CACHE_KEY);
        if (cached?.plans?.length) set({ plans: cached, plansStale: true, plansState: READY });
      } catch {
        /* no saved copy */
      }
    }
    if (get().plansState.status !== 'ready') set({ plansState: LOADING });
    try {
      const fresh = await billingApi.plans();
      set({ plans: fresh, plansStale: false, plansState: READY });
      void metaStore.kvSet(PLANS_CACHE_KEY, fresh).catch(() => undefined);
    } catch (e) {
      // Keep whatever is on screen; only show an error when there is nothing to show.
      set(get().plans ? { plansStale: true, plansState: READY } : { plansState: { status: 'error', error: errorCode(e) } });
    }
  },

  async loadSubscription() {
    if (!get().subscription) set({ subState: LOADING });
    try {
      set({ subscription: await billingApi.subscription(), subState: READY });
    } catch (e) {
      set({ subState: { status: 'error', error: errorCode(e) } });
    }
  },

  async loadRequests() {
    if (!get().requests) set({ requestsState: LOADING });
    try {
      set({ requests: await billingApi.requests(), requestsState: READY });
    } catch (e) {
      set({ requestsState: { status: 'error', error: errorCode(e) } });
    }
  },

  async loadWallet() {
    if (!get().wallet) set({ walletState: LOADING });
    try {
      set({ wallet: await billingApi.wallet(), walletState: READY });
    } catch (e) {
      set({ walletState: { status: 'error', error: errorCode(e) } });
    }
  },

  async load() {
    await Promise.all([get().loadPlans(), get().loadSubscription(), get().loadRequests(), get().loadWallet(), get().loadPending()]);
  },
  refresh: () => get().load(),

  async cancelRequest(id) {
    const updated = await billingApi.cancel(id);
    set({ requests: (get().requests ?? []).map((r) => (r.id === id ? updated : r)) });
  },

  async loadPending() {
    try {
      set({ pending: await dexiePendingStore.list() });
    } catch {
      set({ pending: [] });
    }
  },
  async queuePending(fields, receipt) {
    const row = newPendingRow(fields, receipt);
    await dexiePendingStore.add(row);
    await get().loadPending();
    return row;
  },
  async discardPending(id) {
    await dexiePendingStore.remove(id);
    await get().loadPending();
  },
  async retryPending(id) {
    await dexiePendingStore.update(id, { failed: false, error: null });
    await get().loadPending();
    await get().flushPending();
  },
  async flushPending() {
    const r = await flusher.flush();
    if (r.sent || r.failed) await get().loadPending();
  },

  async loadNotifications() {
    const epoch = markEpoch;
    const generation = markGeneration;
    try {
      const res = await billingApi.notifications();
      await get().ingestNotifications(res.notifications);
      // An answer asked before a "mark all read" started or finished may still list those notices as unread: ingest already
      // counted them as read, so the count it set (from the notices the device holds) stands until the next answer.
      if (epoch !== markEpoch || generation !== markGeneration || marksInFlight > 0) return;
      const answered = new Set(res.notifications.map((n) => n.id));
      // The server's count covers every unread notice; add the ones the device already holds that this answer did not list yet.
      set((s) => ({ unreadCount: res.unreadCount + s.notifications.filter((n) => !n.readAt && !answered.has(n.id)).length }));
    } catch {
      /* offline: the bell keeps what it has */
    }
  },

  async ingestNotifications(list) {
    if (!Array.isArray(list) || list.length === 0) return;
    await ensureSeen();
    set((s) => {
      const byId = new Map(s.notifications.map((n) => [n.id, n]));
      for (const n of list) byId.set(n.id, byId.get(n.id)?.readAt ? byId.get(n.id)! : n);
      // Notices this device already marked read stay read when an older answer lists them as unread.
      if (markedUpTo && markedAt) {
        for (const [id, n] of byId) if (!n.readAt && n.createdAt <= markedUpTo) byId.set(id, { ...n, readAt: markedAt });
      }
      const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
      return { notifications: merged, unreadCount: merged.filter((n) => !n.readAt).length };
    });
    await handleNotifications(list);
  },

  async markAllRead() {
    const before = get();
    const unread = before.notifications.filter((n) => !n.readAt);
    if (unread.length === 0 && before.unreadCount === 0) return;
    const at = new Date().toISOString();
    // Up to the newest notice this device has seen (the server's own clock, so a wrong clock on the phone cannot hide a newer notice).
    // Anything that arrives after stays unread. With nothing on the device yet, "now" is all there is.
    const upTo = before.notifications.reduce((max, n) => (n.createdAt > max ? n.createdAt : max), '') || at;
    const previous = { upTo: markedUpTo, at: markedAt, count: before.unreadCount };
    const changed = new Set(unread.map((n) => n.id));
    if (!markedUpTo || upTo > markedUpTo) {
      markedUpTo = upTo;
      markedAt = at;
    }
    const generation = markGeneration;
    marksInFlight += 1;
    markEpoch += 1;
    set((s) => ({ notifications: s.notifications.map((n) => (n.readAt ? n : { ...n, readAt: at })), unreadCount: 0 }));
    try {
      await billingApi.markAllRead(upTo);
    } catch {
      // Could not tell the server (offline): put everything back, so the badge is honest and the next opening tries again.
      if (generation === markGeneration) {
        if (markedUpTo === upTo) {
          markedUpTo = previous.upTo;
          markedAt = previous.at;
        }
        set((s) => ({
          notifications: s.notifications.map((n) => (changed.has(n.id) && n.readAt === at ? { ...n, readAt: null } : n)),
          // Whatever arrived while the request was away is counted already: add what was there before.
          unreadCount: previous.count + s.unreadCount,
        }));
      }
    } finally {
      if (generation === markGeneration) {
        marksInFlight -= 1;
        markEpoch += 1;
      }
    }
  },

  reset() {
    seenIds = null;
    seenOwner = null;
    seenLoading = null;
    markedUpTo = null;
    markedAt = null;
    marksInFlight = 0;
    markEpoch += 1;
    markGeneration += 1;
    set({
      plansState: get().plans ? READY : IDLE,
      subscription: null,
      subState: IDLE,
      requests: null,
      requestsState: IDLE,
      wallet: null,
      walletState: IDLE,
      pending: [],
      notifications: [],
      unreadCount: 0,
    });
  },
}));

export const resetBilling = () => useBilling.getState().reset();
