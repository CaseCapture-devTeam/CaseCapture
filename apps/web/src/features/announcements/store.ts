import { create } from 'zustand';
import type { AnnouncementDto, AnnouncementEventType } from '@casecapture/shared';
import { authedCall, isApiError } from '@/features/auth/api';
import { useBilling } from '@/features/billing/store';
import { celebrate } from '@/features/engagement/celebrate';
import { kvGet, kvSet } from '@/storage/db';
import { keepLast, parseAnnouncements } from './logic';

/**
 * The owner's in-app messages on this device. They arrive with the sync answer (`ingest`), are kept per dentist in the
 * local database (so a banner survives a reload and shows offline), and what the dentist does with them (seen, clicked,
 * dismissed) is reported to the server through a small queue that retries until it gets through.
 */

export interface QueuedEvent {
  id: string;
  type: AnnouncementEventType;
  at: number;
}

interface Persisted {
  items: AnnouncementDto[];
  /** Messages the dentist closed (kept after the server confirmed, so a slow answer cannot bring one back). */
  dismissed: string[];
  /** Pop-ups already shown on this device: a pop-up is shown once. */
  popupShown: string[];
  /** Messages whose "seen" was already sent. */
  seenSent: string[];
  /** Gifts already celebrated (confetti + wallet refresh happen once). */
  celebrated: string[];
  queue: QueuedEvent[];
}

const EMPTY: Persisted = { items: [], dismissed: [], popupShown: [], seenSent: [], celebrated: [], queue: [] };
const KEEP = 100;
const storageKey = (userId: string) => `announcements.v1.${userId}`;

export const announcementsApi = {
  event: (id: string, type: AnnouncementEventType) => authedCall<{ ok: true }>('POST', `/announcements/${id}/event`, { type }),
};

interface State extends Persisted {
  userId: string | null;
  /** True once this dentist's saved copy has been read. */
  ready: boolean;
  /** At most one pop-up per app session (a page load): set when one is shown. */
  popupThisSession: boolean;

  /** Read this dentist's saved copy (once per dentist). */
  load: (userId: string) => Promise<void>;
  /** The list the server just sent: replaces what we hold, celebrates new gifts, tries the event queue. */
  ingest: (userId: string, list: unknown) => Promise<void>;
  dismiss: (id: string) => void;
  markPopupShown: (id: string) => void;
  /** Tell the server what happened ('seen' is sent once per message). */
  report: (id: string, type: AnnouncementEventType) => void;
  flush: () => Promise<void>;
  reset: () => void;
}

let loading: { userId: string; promise: Promise<void> } | null = null;
let flushing = false;

export const useAnnouncements = create<State>((set, get) => {
  const save = () => {
    const s = get();
    if (!s.userId) return;
    const data: Persisted = { items: s.items, dismissed: s.dismissed, popupShown: s.popupShown, seenSent: s.seenSent, celebrated: s.celebrated, queue: s.queue };
    void kvSet(storageKey(s.userId), data).catch(() => undefined);
  };
  const patch = (change: Partial<Persisted>) => {
    set(change);
    save();
  };

  return {
    ...EMPTY,
    userId: null,
    ready: false,
    popupThisSession: false,

    load(userId) {
      if (loading?.userId === userId) return loading.promise;
      if (get().userId === userId && get().ready) return Promise.resolve();
      const promise = (async () => {
        let stored: Partial<Persisted> = {};
        try {
          stored = await kvGet<Partial<Persisted>>(storageKey(userId), {});
        } catch {
          /* the database is not open: start empty */
        }
        const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
        const queue = Array.isArray(stored.queue)
          ? stored.queue.filter((q): q is QueuedEvent => !!q && typeof q.id === 'string' && ['seen', 'clicked', 'dismissed'].includes(q.type) && typeof q.at === 'number')
          : [];
        set({
          userId,
          ready: true,
          items: parseAnnouncements(stored.items),
          dismissed: strings(stored.dismissed),
          popupShown: strings(stored.popupShown),
          seenSent: strings(stored.seenSent),
          celebrated: strings(stored.celebrated),
          queue,
        });
      })().finally(() => {
        loading = null;
      });
      loading = { userId, promise };
      return promise;
    },

    async ingest(userId, list) {
      await get().load(userId);
      if (get().userId !== userId) return;
      const received = parseAnnouncements(list);
      const dismissed = new Set(get().dismissed);
      const items = received.filter((a) => !dismissed.has(a.id));
      // A gift: the wallet already has the money (the licence of the same answer carries it); refresh the wallet screens and celebrate once.
      const celebrated = new Set(get().celebrated);
      const gifts = items.filter((a) => a.gift && !celebrated.has(a.id));
      for (const a of gifts) celebrated.add(a.id);
      patch({ items, celebrated: keepLast([...celebrated], KEEP) });
      if (gifts.length > 0) {
        void useBilling.getState().loadWallet();
        void celebrate('credits');
      }
      void get().flush();
    },

    dismiss(id) {
      const dismissed = get().dismissed.includes(id) ? get().dismissed : keepLast([...get().dismissed, id], KEEP);
      patch({ items: get().items.filter((a) => a.id !== id), dismissed });
      get().report(id, 'dismissed');
    },

    markPopupShown(id) {
      if (get().popupShown.includes(id)) return;
      set({ popupThisSession: true });
      patch({ popupShown: keepLast([...get().popupShown, id], KEEP) });
    },

    report(id, type) {
      if (type === 'seen') {
        if (get().seenSent.includes(id)) return;
        set({ seenSent: keepLast([...get().seenSent, id], KEEP) });
      }
      // The same event twice in the line adds nothing (the server keeps the first time anyway).
      if (get().queue.some((q) => q.id === id && q.type === type)) return;
      patch({ queue: [...get().queue, { id, type, at: Date.now() }] });
      void get().flush();
    },

    async flush() {
      if (flushing || get().queue.length === 0) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      flushing = true;
      try {
        // Always the head of the line, so an event added while we are sending is picked up in this same run.
        for (let n = 0; n < 500 && get().queue.length > 0; n++) {
          const q = get().queue[0]!;
          try {
            await announcementsApi.event(q.id, q.type);
          } catch (e) {
            // The server will never accept this one (not ours, not found, malformed): drop it. Anything else (offline, a server hiccup): keep it for later.
            if (!(isApiError(e) && (e.status === 404 || e.status === 422))) break;
          }
          patch({ queue: get().queue.filter((x) => !(x.id === q.id && x.type === q.type)) });
        }
      } finally {
        flushing = false;
      }
    },

    reset() {
      loading = null;
      set({ ...EMPTY, userId: null, ready: false, popupThisSession: false });
    },
  };
});
