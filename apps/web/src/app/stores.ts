import { create } from 'zustand';
import { db, kvGet, kvSet, type CustomTemplate } from '@/storage/db';
import { sanitizeClinicalRow } from '@/features/specialties/widgets/clinicalConfig';
import type { Specialty } from '@/features/specialties/catalog';
import { useContent } from '@/features/content/store';
import { listSpecialties, resolveSpecialty } from '@/features/content/merge';
import type { CaseRecord, OutputFormat, PhotoRecord } from '@/domain/types';
import { getCase, listPhotos, saveCase, snapshot } from '@/features/cases/repo';
import { ensureSyncId } from '@/features/sync/syncId';
import type { DriveSyncMode } from '@/features/drive/fastCheck';
import { DRIVE_EXPORT_FORMATS, normalizeDriveFormats } from '@/features/drive/exportFormats';

/* ---------------- App settings (profile, branding, defaults) ---------------- */
export interface AppSettings {
  doctor: string;
  clinic: string;
  logoDataUrl: string | null;
  defaultSpecialty: string | null;
  defaultFormats: OutputFormat[];
  recentSpecialties: string[];
  onboarded: boolean;
  /** Save every export to Google Drive right after it is made (on by default; the Settings switch turns it off). Only does anything while Drive is connected. */
  driveSaveExports: boolean;
  /** Which export kinds that automatic save sends (always at least one; all three until the dentist unticks one). Files of the other kinds are made as usual, just not uploaded. */
  driveExportFormats: OutputFormat[];
  /** Print the small "Made with CaseCapture · Create your free account" line at the end of every exported file. On by default; a paid plan can turn it off (the free trial always has it). */
  showMadeWith: boolean;
  /**
   * Set once "save exports to Drive" was made ON by default (it used to be off, and an earlier "off" cannot be told from the old
   * default). From then on the switch is the dentist's own choice and is never changed again.
   */
  driveExportsDefaultApplied: boolean;
  /** How often this device looks at Google Drive for cases from the dentist's other device ("Keep my devices in step"). */
  driveSyncMode: DriveSyncMode;
}
export const DEFAULT_SETTINGS: AppSettings = {
  doctor: '',
  clinic: '',
  logoDataUrl: null,
  defaultSpecialty: null,
  defaultFormats: ['pptx'],
  recentSpecialties: [],
  onboarded: false,
  driveSaveExports: true,
  driveExportFormats: [...DRIVE_EXPORT_FORMATS],
  showMadeWith: true,
  driveExportsDefaultApplied: true,
  driveSyncMode: 'standard',
};

export const useSettings = create<AppSettings & { loaded: boolean; load: () => Promise<void>; patch: (p: Partial<AppSettings>) => void }>(
  (set, get) => ({
    ...DEFAULT_SETTINGS,
    loaded: false,
    async load() {
      const s = await kvGet<Partial<AppSettings>>('settings', {});
      // Settings saved before this choice existed (or a damaged value) mean "all three kinds".
      let applied = { ...DEFAULT_SETTINGS, ...s, driveExportFormats: normalizeDriveFormats(s.driveExportFormats), showMadeWith: s.showMadeWith !== false };
      // Once: settings saved before the default changed (no flag yet) get "save exports to Drive" ON; a later switch-off is respected.
      if (s.driveExportsDefaultApplied !== true) {
        applied = { ...applied, driveSaveExports: true, driveExportsDefaultApplied: true };
        await kvSet('settings', { ...s, driveSaveExports: true, driveExportsDefaultApplied: true }).catch(() => undefined);
      }
      set({ ...applied, loaded: true });
    },
    patch(p) {
      set(p);
      const { loaded: _l, load: _a, patch: _b, ...rest } = { ...get(), ...p };
      void kvSet('settings', rest);
    },
  }),
);

export function noteSpecialtyUsed(id: string) {
  const s = useSettings.getState();
  s.patch({ recentSpecialties: [id, ...s.recentSpecialties.filter((x) => x !== id)].slice(0, 6) });
}

/* ---------------- Theme ---------------- */
export type ThemeMode = 'light' | 'dark' | 'system';
function applyTheme(mode: ThemeMode) {
  const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0c1016' : '#f5f6f8');
}
export const useTheme = create<{ mode: ThemeMode; setMode: (m: ThemeMode) => void }>((set) => {
  let mode: ThemeMode = 'system';
  try {
    mode = (localStorage.getItem('cc.theme') as ThemeMode) || 'system';
  } catch {
    /* ignore */
  }
  if (typeof window !== 'undefined') {
    applyTheme(mode);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(useTheme.getState().mode));
  }
  return {
    mode,
    setMode(m) {
      try {
        localStorage.setItem('cc.theme', m);
      } catch {
        /* ignore */
      }
      applyTheme(m);
      set({ mode: m });
    },
  };
});

/* ---------------- Specialties (built-in + user templates) ---------------- */
export const useSpecialties = create<{ custom: CustomTemplate[]; load: () => Promise<void> }>((set) => ({
  custom: [],
  async load() {
    set({ custom: (await db.templates.toArray()).map(sanitizeClinicalRow) });
  },
}));

/** One specialty by id: the dentist's own template, else the owner's published content, else the built-in one. Always resolves. */
export function getSpecialty(id: string): Specialty {
  return resolveSpecialty(id, useContent.getState().doc, useSpecialties.getState().custom);
}
/** Load the clinical tools a case needs (the registry is a lazy chunk, so the main bundle does not carry the clinical engine). */
export async function ensureCaseToolsOf(c: CaseRecord): Promise<void> {
  const { ensureCaseTools } = await import('@/features/specialties/widgets/registry');
  await ensureCaseTools(c, getSpecialty(c.specialty).widgets);
}
/** What a dentist can pick for a NEW case (published, enabled, in order; then their own templates). */
export function allSpecialties(): Specialty[] {
  return listSpecialties(useContent.getState().doc, useSpecialties.getState().custom);
}
// New published content: nudge everything that shows specialties (they already re-render when `custom` changes).
useContent.subscribe((s, prev) => {
  if (s.doc !== prev.doc) useSpecialties.setState((st) => ({ custom: [...st.custom] }));
});

/* ---------------- Case editor (autosave + undo/redo) ---------------- */
type SaveState = 'idle' | 'saving' | 'saved' | 'error';
interface EditorState {
  c: CaseRecord | null;
  photos: PhotoRecord[];
  loading: boolean;
  missing: boolean;
  save: SaveState;
  savedAt: number;
  past: CaseRecord[];
  future: CaseRecord[];
  open: (id: string) => Promise<void>;
  close: () => void;
  update: (fn: (d: CaseRecord) => void, coalesce?: string) => void;
  replace: (c: CaseRecord, label?: string) => void;
  undo: () => void;
  redo: () => void;
  refreshPhotos: () => Promise<void>;
  flush: () => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastCoalesce = { key: '', at: 0 };
const HISTORY = 60;

export const useEditor = create<EditorState>((set, get) => {
  const scheduleSave = () => {
    set({ save: 'saving' });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void get().flush(), 600);
  };
  return {
    c: null,
    photos: [],
    loading: false,
    missing: false,
    save: 'idle',
    savedAt: 0,
    past: [],
    future: [],

    async open(id) {
      if (get().c?.id === id) return;
      await get().flush();
      set({ loading: true, missing: false, c: null, photos: [], past: [], future: [] });
      const [c, photos] = await Promise.all([getCase(id), listPhotos(id)]);
      if (!c) return set({ loading: false, missing: true });
      // Older cases get their anonymous sync id now, so the copy in memory always has the one saved in the database.
      c.syncId = await ensureSyncId(c);
      // The clinical tools of this case load now (its specialty's, the ones it holds data for, and the ones those read), so every
      // synchronous reader of a tool (steps, forms, slides, the preview) finds them. Other cases never pay for them.
      await ensureCaseToolsOf(c).catch((e: unknown) => console.error('clinical tools did not load', e));
      set({ c, photos, loading: false, save: 'saved', savedAt: c.updatedAt });
    },

    close() {
      void get().flush();
      set({ c: null, photos: [], past: [], future: [] });
    },

    update(fn, coalesce) {
      const cur = get().c;
      if (!cur) return;
      const next = structuredClone(cur);
      fn(next);
      const now = Date.now();
      const merge = !!coalesce && lastCoalesce.key === coalesce && now - lastCoalesce.at < 900;
      lastCoalesce = { key: coalesce ?? '', at: now };
      set({
        c: next,
        past: merge ? get().past : [...get().past.slice(-HISTORY), cur],
        future: [],
      });
      scheduleSave();
    },

    replace(c, label) {
      const cur = get().c;
      if (cur && label) void snapshot(cur, label);
      set({ c: structuredClone(c), past: cur ? [...get().past, cur] : [], future: [] });
      scheduleSave();
    },

    undo() {
      const { past, c } = get();
      if (!past.length || !c) return;
      set({ c: past[past.length - 1], past: past.slice(0, -1), future: [c, ...get().future] });
      lastCoalesce = { key: '', at: 0 };
      scheduleSave();
    },
    redo() {
      const { future, c } = get();
      if (!future.length || !c) return;
      set({ c: future[0], future: future.slice(1), past: [...get().past, c] });
      scheduleSave();
    },

    async refreshPhotos() {
      const c = get().c;
      if (c) set({ photos: await listPhotos(c.id) });
    },

    async flush() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      const c = get().c;
      if (!c || get().save !== 'saving') return;
      try {
        await saveCase(c);
        set({ save: 'saved', savedAt: Date.now() });
      } catch (e) {
        console.error(e);
        set({ save: 'error' });
      }
    },
  };
});

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void useEditor.getState().flush());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void useEditor.getState().flush());
}
