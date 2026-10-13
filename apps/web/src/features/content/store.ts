import { create } from 'zustand';
import { parseContent, readablePublished, type ContentDoc, type ContentResponse } from '@casecapture/shared';
import { api } from '@/features/auth/api';
import { metaStore, type MetaStore } from '@/storage/metaDb';

/**
 * The dental content the owner publishes (specialties, export design access, export defaults).
 *  - It is the same for every dentist on this device, so it lives in the device-wide meta database (not per dentist).
 *  - It is downloaded after sign-in, when a sync says a newer version exists, and every 6 hours.
 *  - A download is checked with the same validation the server uses BEFORE it is kept: an invalid document is thrown
 *    away and the previous good copy (or the built-in content) stays in use.
 *  - Until a document arrives (first run, offline) the built-in content is used: `doc` is null.
 */

const CACHE_KEY = 'content.doc';
export const CONTENT_REFRESH_MS = 6 * 60 * 60 * 1000;

export interface ContentState {
  /** The published content, or null → use the built-in content. */
  doc: ContentDoc | null;
  /** True once the remembered copy has been read (so screens know "built-in" is the real answer, not "not loaded yet"). */
  ready: boolean;
  /** When the server was last asked (ms epoch), or null. */
  checkedAt: number | null;
  /** Read the remembered copy from the device. Never throws. */
  loadCached: () => Promise<void>;
  /** Ask the server for anything newer than what we hold. Resolves true if a new document was kept. Never throws. */
  refresh: () => Promise<boolean>;
  /** A sync answer told us the newest version number: fetch only if it is newer than ours. */
  noteServerVersion: (version: number | null | undefined) => Promise<boolean>;
  /** Check and keep a document handed over by hand (also used for tests). Returns false if it was rejected. */
  accept: (candidate: unknown) => Promise<boolean>;
}

export interface ContentDeps {
  meta: Pick<MetaStore, 'kvGet' | 'kvSet'>;
  /** GET /v1/content?since=… — resolves undefined for "204, you are up to date". */
  fetch: (since: number | undefined) => Promise<ContentResponse | undefined>;
  now: () => number;
}

const defaultDeps: ContentDeps = {
  meta: metaStore,
  fetch: (since) => api.content(since),
  now: () => Date.now(),
};

export function createContentStore(deps: ContentDeps = defaultDeps) {
  let inflight: Promise<boolean> | null = null;

  return create<ContentState>((set, get) => ({
    doc: null,
    ready: false,
    checkedAt: null,

    async loadCached() {
      try {
        const raw = await deps.meta.kvGet<unknown>(CACHE_KEY);
        if (raw !== undefined) {
          const r = parseContent(readablePublished(raw));
          // A remembered copy that no longer passes the rules (an older app version) is not used.
          if (r.ok && (get().doc?.version ?? -1) < r.doc.version) set({ doc: r.doc });
        }
      } catch {
        /* storage unavailable: built-in content it is */
      }
      set({ ready: true });
    },

    async accept(candidate) {
      const r = parseContent(readablePublished(candidate));
      if (!r.ok) return false;
      const held = get().doc;
      // Never go backwards on a late or repeated answer. A rollback is a NEW, higher version, so this is safe.
      if (held && r.doc.version < held.version) return false;
      try {
        await deps.meta.kvSet(CACHE_KEY, r.doc);
      } catch {
        /* could not remember it; still use it for this session */
      }
      set({ doc: r.doc });
      return true;
    },

    refresh() {
      // Concurrent callers share one request.
      inflight ??= (async () => {
        try {
          const held = get().doc;
          const res = await deps.fetch(held?.version);
          set({ checkedAt: deps.now() });
          if (!res || res.version === 0) return false; // 0 = nothing published: the built-in content is the content
          // The envelope and the document must agree; anything else is treated as a bad answer.
          if (res.doc?.version !== res.version) return false;
          return await get().accept(res.doc);
        } catch {
          return false; // offline / server down: keep what we have
        } finally {
          inflight = null;
        }
      })();
      return inflight;
    },

    async noteServerVersion(version) {
      if (typeof version !== 'number' || !Number.isFinite(version)) return false;
      if (version <= (get().doc?.version ?? 0)) return false;
      return get().refresh();
    },
  }));
}

export const useContent = createContentStore();

/* ---------------------------- background refresh ---------------------------- */

let timer: number | null = null;
let onlineHandler: (() => void) | null = null;

/** Start (or restart) the every-6-hours refresh, plus one right now and one whenever the internet comes back. Safe to call twice. */
export function startContentRefresh(): void {
  stopContentRefresh();
  void useContent.getState().refresh();
  timer = window.setInterval(() => void useContent.getState().refresh(), CONTENT_REFRESH_MS);
  onlineHandler = () => {
    const at = useContent.getState().checkedAt;
    // Coming back online: refresh unless we asked very recently.
    if (!at || Date.now() - at > 60_000) void useContent.getState().refresh();
  };
  window.addEventListener('online', onlineHandler);
}

export function stopContentRefresh(): void {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  if (onlineHandler) window.removeEventListener('online', onlineHandler);
  onlineHandler = null;
}

/** App start: read the remembered copy (works offline, no sign-in needed). */
export function startContent(): void {
  void useContent.getState().loadCached();
}
