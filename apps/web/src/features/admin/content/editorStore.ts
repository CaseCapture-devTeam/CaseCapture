import { create } from 'zustand';
import { defaultContentDoc, validateContent, withNewDefaultTools, withToolOrder, type ContentDoc, type ContentDraftResponse, type ContentIssue, type SpecialtyContent } from '@casecapture/shared';
import { contentAdminApi } from '@/features/content/adminApi';
import { updateSpecialty } from './docOps';

/**
 * The one place the whole Content section keeps what the owner is editing, so moving between its screens never loses
 * anything.
 *  - The draft is loaded once and edited locally. Every edit is checked with the SAME rules the server uses.
 *  - It is saved by itself ~1.5 s after the last edit ("autosave") - but only while it is valid: the server refuses an
 *    invalid draft, so edits that break a rule stay on this screen until they are fixed.
 *  - A failed save keeps every edit and can be retried.
 */

export const AUTOSAVE_MS = 1500;

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'error' | 'invalid';

/** The one word the header shows. `problems` = how many rules the draft breaks right now. */
export function deriveSaveState(s: { unsaved: boolean; saving: boolean; failed: boolean; problems: number }): SaveState {
  if (s.saving) return 'saving';
  if (!s.unsaved) return 'saved';
  if (s.problems > 0) return 'invalid';
  return s.failed ? 'error' : 'unsaved';
}

export interface DraftMeta {
  source: ContentDraftResponse['source'];
  publishedVersion: number;
  /** The saved draft differs from the published content. */
  dirty: boolean;
  updatedAt: string | null;
  updatedBy: { id: string; name: string } | null;
}

const metaOf = (r: ContentDraftResponse): DraftMeta => ({ source: r.source, publishedVersion: r.publishedVersion, dirty: r.dirty, updatedAt: r.updatedAt, updatedBy: r.updatedBy });

export interface EditorDeps {
  api: Pick<typeof contentAdminApi, 'draft' | 'saveDraft' | 'discardDraft' | 'import' | 'version'>;
  delay: number;
  now: () => number;
}

export interface EditorState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  loadError: unknown;
  /** The working copy. */
  doc: ContentDoc | null;
  /**
   * Tools the app gained since the owner last published, already switched on in the working copy (specialty id -> tool ids). The editor
   * shows them once; publishing records them as seen, so a tool the owner removes stays removed.
   */
  newTools: Record<string, string[]>;
  meta: DraftMeta | null;
  /** Every rule the working copy breaks (empty = it can be saved and published). */
  issues: ContentIssue[];
  /** Counts edits; `savedRev` is the count the server has. They differ while there is something unsaved. */
  rev: number;
  savedRev: number;
  saving: boolean;
  /** The last save failed (set until one succeeds). */
  failed: unknown;
  lastSavedAt: number | null;

  /** Load the draft the first time (or when forced). Does nothing while edits exist that are not on the server. */
  load: (force?: boolean) => Promise<void>;
  /** Change the working copy. */
  edit: (fn: (doc: ContentDoc) => ContentDoc) => void;
  editSpecialty: (id: string, fn: (sp: SpecialtyContent) => SpecialtyContent) => void;
  /** Save now (used by the retry button and before publishing). Resolves true when everything is on the server. */
  flush: () => Promise<boolean>;
  discardDraft: () => Promise<void>;
  importDoc: (doc: unknown) => Promise<void>;
  /** After a publish: take the server's fresh state (the draft is no longer different from what is published). */
  syncAfterPublish: () => Promise<void>;
  /** The published content of `publishedVersion` (or the built-in content), remembered per version. */
  loadPublished: () => Promise<ContentDoc>;
  reset: () => void;
}

export const isUnsaved = (s: Pick<EditorState, 'rev' | 'savedRev'>): boolean => s.rev !== s.savedRev;

const initial = { status: 'idle' as const, loadError: null, doc: null, newTools: {} as Record<string, string[]>, meta: null, issues: [] as ContentIssue[], rev: 0, savedRev: 0, saving: false, failed: null, lastSavedAt: null };

export function createEditorStore(deps: EditorDeps) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<boolean> | null = null;
  const publishedCache = new Map<number, ContentDoc>();

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return create<EditorState>((set, get) => {
    const applyServer = (res: ContentDraftResponse) => {
      clearTimer();
      // Tools the app gained since the last publish are switched on in the working copy (and the whole catalogue is recorded as seen), so
      // the owner can remove the ones they do not want. It counts as an edit: it is saved as the draft like any other change.
      const rolled = withNewDefaultTools(res.doc);
      // The default order of tools is applied once and the document stamped with it, so any order the owner chooses afterwards stays his own.
      // (A stamp alone is not an edit: it is saved with the next change. A swap of two tools is.)
      const ordered = withToolOrder(rolled.doc);
      const added = Object.keys(rolled.added).length > 0 || rolled.specialtiesAdded.length > 0 || ordered.specialties !== rolled.doc.specialties;
      set({
        doc: ordered,
        newTools: rolled.added,
        meta: metaOf(res),
        issues: validateContent(ordered),
        rev: added ? 1 : 0,
        savedRev: 0,
        failed: null,
        status: 'ready',
        loadError: null,
      });
      if (added) schedule();
    };

    const schedule = () => {
      clearTimer();
      const s = get();
      // An invalid draft is never sent: it waits here until the problems are fixed (the next edit schedules again).
      if (!s.doc || !isUnsaved(s) || s.issues.length > 0) return;
      timer = setTimeout(() => void get().flush(), deps.delay);
    };

    return {
      ...initial,

      async load(force = false) {
        const s = get();
        if (s.status === 'loading') return;
        if (s.status === 'ready' && !force) return;
        if (isUnsaved(s) && s.doc) return; // never overwrite work that is not on the server yet
        set({ status: 'loading', loadError: null });
        try {
          applyServer(await deps.api.draft());
        } catch (e) {
          set({ status: 'error', loadError: e });
        }
      },

      edit(fn) {
        const s = get();
        if (!s.doc) return;
        const next = fn(s.doc);
        if (next === s.doc) return;
        set({ doc: next, issues: validateContent(next), rev: s.rev + 1 });
        schedule();
      },

      editSpecialty(id, fn) {
        get().edit((d) => updateSpecialty(d, id, fn));
      },

      async flush() {
        clearTimer();
        if (inflight) await inflight;
        const s = get();
        if (!s.doc || !isUnsaved(s)) return true;
        if (s.issues.length > 0) return false;
        const rev = s.rev;
        const snapshot = s.doc;
        set({ saving: true });
        inflight = (async () => {
          try {
            const res = await deps.api.saveDraft(snapshot);
            set((cur) => ({ saving: false, failed: null, savedRev: Math.max(cur.savedRev, rev), meta: metaOf(res), lastSavedAt: deps.now() }));
            // The owner kept typing while this was on its way: save that too, after the usual pause.
            if (get().rev !== rev) schedule();
            return true;
          } catch (e) {
            set({ saving: false, failed: e });
            return false;
          } finally {
            inflight = null;
          }
        })();
        return inflight;
      },

      async discardDraft() {
        clearTimer();
        if (inflight) await inflight;
        applyServer(await deps.api.discardDraft());
      },

      async importDoc(doc) {
        clearTimer();
        if (inflight) await inflight;
        applyServer(await deps.api.import(doc));
      },

      async syncAfterPublish() {
        const res = await deps.api.draft();
        if (isUnsaved(get())) set({ meta: metaOf(res) });
        else applyServer(res);
      },

      async loadPublished() {
        const v = get().meta?.publishedVersion ?? 0;
        if (v === 0) return defaultContentDoc();
        const hit = publishedCache.get(v);
        if (hit) return hit;
        const { doc } = await deps.api.version(v);
        publishedCache.set(v, doc);
        return doc;
      },

      reset() {
        clearTimer();
        publishedCache.clear();
        set({ ...initial });
      },
    };
  });
}

export const useEditor = createEditorStore({ api: contentAdminApi, delay: AUTOSAVE_MS, now: () => Date.now() });

/** The header word for the current state of the store. */
export const selectSaveState = (s: EditorState): SaveState => deriveSaveState({ unsaved: isUnsaved(s), saving: s.saving, failed: !!s.failed, problems: s.issues.length });
