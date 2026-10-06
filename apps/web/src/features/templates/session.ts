import { create } from 'zustand';
import type { ContentIssue } from '@casecapture/shared';
import type { Specialty } from '@/features/specialties/catalog';
import type { CustomTemplate } from '@/storage/db';
import { trackFeature } from '@/features/sync/caseEvents';
import { normalizeDraft, validateDraft, validateOwnName, type DraftSpecialty } from './convert';
import { buildTemplateRow, currentStandardVersion, isOwnTemplateId, startDraft, writeTemplate } from './repo';
import { toolOf } from '@/features/specialties/widgets/registry';
import { validateClinical, type ClinicalIssue } from './clinicalOps';
import type { NextSlots } from './types';

/** A tool's standard schema when it is loaded (the checks of norms and limits need it; without it they wait for the next edit). */
const schemaOf = (id: string) => toolOf(id)?.schema;
/**
 * One dentist editing one specialty template.
 *  - Edits change a draft in memory (checked with the owner's content rules on every change).
 *  - ~0.6 s after the last edit the draft is written to the database ("autosave", the same pause as the case editor) - but
 *    only while it is valid; a draft that breaks a rule waits on screen until it is fixed.
 *  - Nothing is written until the first edit: opening "Customise" and leaving changes nothing.
 *  - Undo / redo work for this session (typing is merged into one step).
 */

export const TEMPLATE_AUTOSAVE_MS = 600;
const HISTORY = 60;
const MERGE_WINDOW_MS = 900;

export type TemplateSaveState = 'idle' | 'saving' | 'saved' | 'error' | 'invalid';

export interface SessionState {
  status: 'idle' | 'loading' | 'ready' | 'missing';
  id: string | null;
  draft: DraftSpecialty | null;
  /** The standard this session started from (it supplies everything a dentist cannot edit). For an own template: its saved row without the bookkeeping. */
  std: Specialty | null;
  /** The dentist's OWN template (made from scratch): it also saves its name and icon, and has no standard. */
  own: boolean;
  /** The saved copy when the session started or last saved. */
  existing: CustomTemplate | undefined;
  nextSlot: NextSlots;
  issues: ContentIssue[];
  /** Problems in the clinical-records settings (they block saving, like the others). */
  clinicalIssues: ClinicalIssue[];
  /** Edits not yet written to the database. */
  dirty: boolean;
  save: TemplateSaveState;
  savedAt: number;
  past: DraftSpecialty[];
  future: DraftSpecialty[];
  /** The name every column had at some point in this session (a removed column is still named in the warning). */
  names: Record<string, string>;
  open: (id: string) => Promise<void>;
  close: () => Promise<void>;
  /** Read the saved copy again (after "Keep mine" or "Add the new items" changed it); the undo history starts over. */
  reload: () => Promise<void>;
  edit: (fn: (sp: DraftSpecialty) => DraftSpecialty) => void;
  undo: () => void;
  redo: () => void;
  flush: () => Promise<boolean>;
}

export interface SessionDeps {
  delay: number;
  now: () => number;
  track: (specialty: string) => void;
  /** A saved change, counted at most once per `EDIT_COUNT_EVERY_MS` (autosave writes after every pause in typing, which must not flood the counts). */
  trackEdit?: (specialty: string) => void;
}

export const EDIT_COUNT_EVERY_MS = 60_000;

/** What counts as "the same kind of edit": the length of every list. Typing inside an item keeps it; adding or removing does not. */
function shapeOf(d: DraftSpecialty): string {
  return JSON.stringify([
    d.caseTypes.length,
    d.findings.length,
    d.cc.length,
    d.problem.map((c) => [c.slot, c.presets.length]),
    d.steps.map((c) => [c.slot, c.presets.length]),
    d.plan.map((r) => [r.presets.length, r.why.length]),
    d.photoCats.map((c) => c.id),
    d.shots.length,
    d.icon,
    // the clinical settings: the list of tools (which, on or off, in which order) and how many things each holds
    d.clinical?.tools.map((t) => [t.id, t.on, t.export === false, t.sets?.length ?? 0, t.hide?.length ?? 0, Object.keys(t.edits ?? {}).length, (t.own ?? []).map((o) => [o.id, o.kind, o.options?.length ?? 0])]),
  ]);
}

const initial = {
  status: 'idle' as const,
  id: null,
  draft: null,
  std: null,
  own: false,
  existing: undefined,
  nextSlot: { problem: 0, steps: 0 },
  issues: [] as ContentIssue[],
  clinicalIssues: [] as ClinicalIssue[],
  dirty: false,
  save: 'idle' as TemplateSaveState,
  savedAt: 0,
  past: [] as DraftSpecialty[],
  future: [] as DraftSpecialty[],
  names: {} as Record<string, string>,
};

/** All problems of a draft: the sections (with the owner's rules) and, for an own template, its name. */
const issuesOf = (d: DraftSpecialty, own: boolean): ContentIssue[] => (own ? [...validateOwnName(d), ...validateDraft(d)] : validateDraft(d));

const nameKey = (kind: 'problem' | 'steps', slot: number) => `${kind}.${slot}`;

function rememberNames(names: Record<string, string>, d: DraftSpecialty): Record<string, string> {
  let out = names;
  for (const kind of ['problem', 'steps'] as const) {
    for (const c of d[kind]) {
      if (c.slot === undefined || !c.label.trim()) continue;
      const k = nameKey(kind, c.slot);
      if (out[k] !== c.label) out = { ...out, [k]: c.label };
    }
  }
  return out;
}

export function createTemplateSession(deps: SessionDeps) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<boolean> | null = null;
  let last = { shape: '', at: 0 };
  let tracked = false;
  let lastEditCountedAt = Number.NEGATIVE_INFINITY;
  let openSeq = 0;

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return create<SessionState>((set, get) => {
    const schedule = () => {
      clearTimer();
      const blocked = get().issues.length + get().clinicalIssues.length > 0;
      set({ save: blocked ? 'invalid' : 'saving' });
      if (blocked) return;
      timer = setTimeout(() => void get().flush(), deps.delay);
    };

    const apply = (draft: DraftSpecialty, extra: Partial<SessionState> = {}) => {
      const s = get();
      const { draft: norm, next } = normalizeDraft(draft, s.nextSlot);
      set({ draft: norm, nextSlot: next, issues: issuesOf(norm, s.own), clinicalIssues: validateClinical(norm.clinical, schemaOf), dirty: true, names: rememberNames(s.names, norm), ...extra });
      schedule();
    };

    /** Read the saved copy (or the standard) and make it the draft. A later open/close makes an earlier, slower load give up. */
    const load = async (id: string) => {
      const seq = ++openSeq;
      const start = await startDraft(id);
      if (seq !== openSeq) return;
      if (!start) return void set({ status: 'missing' });
      last = { shape: '', at: 0 };
      set({
        status: 'ready',
        id,
        draft: start.draft,
        std: start.std,
        own: start.own,
        existing: start.existing,
        nextSlot: start.nextSlot,
        issues: issuesOf(start.draft, start.own),
        clinicalIssues: validateClinical(start.draft.clinical, schemaOf),
        dirty: false,
        past: [],
        future: [],
        names: rememberNames({}, start.draft),
        save: start.existing ? 'saved' : 'idle',
        savedAt: start.existing?.updatedAt ?? 0,
      });
    };

    return {
      ...initial,

      async open(id) {
        if (get().id === id && get().status === 'ready') return;
        await get().flush();
        clearTimer();
        tracked = false;
        set({ ...initial, status: 'loading', id });
        await load(id);
      },

      async reload() {
        const id = get().id;
        if (!id) return;
        await get().flush();
        clearTimer();
        await load(id);
      },

      async close() {
        openSeq++;
        await get().flush();
        clearTimer();
        set({ ...initial });
      },


      edit(fn) {
        const s = get();
        if (!s.draft || s.status !== 'ready') return;
        const next = fn(s.draft);
        if (next === s.draft) return;
        const now = deps.now();
        const shape = shapeOf(next);
        // Typing inside one item is a single undo step; adding, removing or moving starts a new one.
        const merge = shape === last.shape && now - last.at < MERGE_WINDOW_MS;
        last = { shape, at: now };
        apply(next, { past: merge ? s.past : [...s.past.slice(-HISTORY), s.draft], future: [] });
      },

      undo() {
        const { past, draft, future } = get();
        if (!past.length || !draft) return;
        last = { shape: '', at: 0 };
        apply(past[past.length - 1]!, { past: past.slice(0, -1), future: [draft, ...future] });
      },

      redo() {
        const { future, draft, past } = get();
        if (!future.length || !draft) return;
        last = { shape: '', at: 0 };
        apply(future[0]!, { future: future.slice(1), past: [...past, draft] });
      },

      async flush() {
        clearTimer();
        if (inflight) await inflight;
        const s = get();
        if (!s.draft || !s.std || !s.id || !s.dirty) return true;
        if (s.issues.length + s.clinicalIssues.length > 0) {
          set({ save: 'invalid' });
          return false;
        }
        const { id, draft, std, existing, nextSlot, own } = s;
        set({ save: 'saving' });
        inflight = (async () => {
          try {
            const row = buildTemplateRow({ id, draft, std, existing, nextSlot, version: currentStandardVersion(), now: deps.now(), own });
            await writeTemplate(row);
            // Only mark clean if nothing changed while it was being written (otherwise the next autosave handles it).
            const unchanged = get().draft === draft;
            set({ existing: row, dirty: !unchanged, save: unchanged ? 'saved' : 'saving', savedAt: row.updatedAt });
            if (!unchanged) schedule();
            if (!tracked) {
              tracked = true;
              deps.track(id);
            }
            const at = deps.now();
            if (deps.trackEdit && at - lastEditCountedAt >= EDIT_COUNT_EVERY_MS) {
              lastEditCountedAt = at;
              deps.trackEdit(id);
            }
            return true;
          } catch (e) {
            console.error(e);
            set({ save: 'error' });
            return false;
          } finally {
            inflight = null;
          }
        })();
        return inflight;
      },
    };
  });
}

export const useTemplateSession = createTemplateSession({
  delay: TEMPLATE_AUTOSAVE_MS,
  now: () => Date.now(),
  // Anonymous: only that the feature was used, with the specialty id. Once per editing session.
  // An own template has a random id: only the feature is counted for it, never the id.
  track: (specialty) => void trackFeature('specialty_template', isOwnTemplateId(specialty) ? undefined : specialty),
  trackEdit: (specialty) => void trackFeature('template_edit', isOwnTemplateId(specialty) ? undefined : specialty),
});

if (typeof window !== 'undefined') {
  const flushNow = () => void useTemplateSession.getState().flush();
  window.addEventListener('pagehide', flushNow);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushNow());
}
