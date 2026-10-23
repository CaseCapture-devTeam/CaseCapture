import { create } from 'zustand';
import { db, kvGet, kvSet, type CustomTemplate } from '@/storage/db';
import { sanitizeClinicalRow } from '@/features/specialties/widgets/clinicalConfig';
import type { Specialty } from '@/features/specialties/catalog';
import { useContent } from '@/features/content/store';
import { listSpecialties, resolveSpecialty } from '@/features/content/merge';
import type { CaseRecord, OutputFormat, PhotoRecord } from '@/domain/types';
import { caseHasProgress, getCase, listPhotos, saveCase, snapshot } from '@/features/cases/repo';
import { withTiny } from '@/features/photos/tinyStore';
import { ensureSyncId } from '@/features/sync/syncId';
import type { DriveSyncMode } from '@/features/drive/fastCheck';
import { DRIVE_EXPORT_FORMATS, normalizeDriveFormats } from '@/features/drive/exportFormats';
import { keepChartDecisions } from '@/features/team/charts/layer';
import { noteChipChanges } from '@/features/cases/chipLog';
import { isSample } from '@/features/sample/flag';
import { postAccount } from './crossTab';
import { editorSaved } from '@/features/live/afterSave';
import { editorChanged, editorFlushStart, editorFlushed, setEditorAccess } from '@/features/syncnotes/bridge';
import { applyWrites } from '@/features/syncnotes/apply';
import { emitPrefChange } from '@/features/prefs/changes';
import { setReportsEnabled } from '@/features/diagnostics/session';
import type { PatientReminders } from '@casecapture/shared';
import { defaultReminders, normalizeReminders } from '@/features/patientPage/retention/prefs';

const UNSAVED_KEY = (id: string) => `cc:unsaved:${id}`;

function persistUnsaved(c: CaseRecord) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(UNSAVED_KEY(c.id), JSON.stringify({ c, at: Date.now() }));
  } catch {
    /* storage may be full or blocked; fall back to the async flush below */
  }
}

function clearUnsaved(id: string) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(UNSAVED_KEY(id));
  } catch {
    /* ignore */
  }
}

function takeUnsaved(id: string): CaseRecord | null {
  if (typeof sessionStorage === 'undefined') return null;
  const raw = sessionStorage.getItem(UNSAVED_KEY(id));
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as { c: CaseRecord }).c;
  } catch {
    return null;
  }
}

/* ---------------- App settings (profile, branding, defaults) ---------------- */
export interface AppSettings {
  doctor: string;
  clinic: string;
  /** The clinic's WhatsApp number (digits, optional leading +) for the patient page's "I have a question" button. Empty = none. */
  clinicWhatsApp: string;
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
  /** "E-mail me about shared cases" (the server's "it is your turn" e-mails). On by default; follows the account as the synced preference `teamEmails`. */
  teamEmails: boolean;
  /** "Sound for notifications": play a short chime when a phone notification arrives while CaseCapture is open. On by default; follows the account as the synced preference `notifySound`. */
  notifySound: boolean;
  /** "Send problem reports": the app reports its own troubles (slow or failed syncs, crashes, a video that could not be made) to our server. On by default; follows the account as the synced preference `issueReports`. */
  issueReports: boolean;
  /** "Help improve photo sorting": the app may send the shared photo sorter a numeric fingerprint of a photo (never the photo) with its kind and specialty when a category is chosen. On by default; follows the account as the synced preference `sorterShare`. */
  sorterShare: boolean;
  /** "Patient reminders": what the patient page sends and asks (the rhythm of each specialty, which messages, the Google review link, the time of day). One object; follows the account as the synced preference `patientReminders`. */
  patientReminders: PatientReminders;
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
  clinicWhatsApp: '',
  logoDataUrl: null,
  defaultSpecialty: null,
  defaultFormats: ['pptx'],
  recentSpecialties: [],
  onboarded: false,
  driveSaveExports: true,
  driveExportFormats: [...DRIVE_EXPORT_FORMATS],
  showMadeWith: true,
  teamEmails: true,
  notifySound: true,
  issueReports: true,
  sorterShare: true,
  patientReminders: defaultReminders(),
  driveExportsDefaultApplied: true,
  driveSyncMode: 'standard',
};

/**
 * Settings are saved one patch at a time, in the order they were made, each as "read what is saved, change only the patched keys, write" inside ONE
 * database transaction: a second tab (or an older copy in this tab's memory) can never wipe a key another tab saved a moment ago, two quick patches
 * cannot interleave their read and write, and the browser itself keeps another tab's transaction from running in between.
 */
const settingsQueue: Array<() => Promise<void>> = [];
let settingsDraining: Promise<void> | null = null;
function queueSettingsWrite(job: () => Promise<void>) {
  settingsQueue.push(job);
  // The first job starts right now (not a tick later), so a sign-out straight after a change still finds its database open.
  settingsDraining ??= (async () => {
    while (settingsQueue.length > 0) {
      try {
        await settingsQueue.shift()!();
      } catch (e) {
        console.warn('Could not save the settings', e instanceof Error ? e.message : e);
      }
    }
    settingsDraining = null;
  })();
}

/** Resolves once every settings patch made so far has reached the on-device database (tests, and anything that must read the saved copy). */
export const settingsSaved = (): Promise<void> => settingsDraining ?? Promise.resolve();

export const useSettings = create<AppSettings & { loaded: boolean; load: () => Promise<void>; patch: (p: Partial<AppSettings>) => void }>(
  (set, get) => ({
    ...DEFAULT_SETTINGS,
    loaded: false,
    async load() {
      const s = await kvGet<Partial<AppSettings>>('settings', {});
      // Settings saved before this choice existed (or a damaged value) mean "all three kinds".
      let applied = { ...DEFAULT_SETTINGS, ...s, driveExportFormats: normalizeDriveFormats(s.driveExportFormats), showMadeWith: s.showMadeWith !== false, teamEmails: s.teamEmails !== false, notifySound: s.notifySound !== false, issueReports: s.issueReports !== false, sorterShare: s.sorterShare !== false, patientReminders: normalizeReminders(s.patientReminders) };
      // A retired choice ("Colleagues can find me by name": every active dentist is findable now) may still be in the saved copy: it is not part of the settings any more.
      delete (applied as Record<string, unknown>).findable;
      // Once: settings saved before the default changed (no flag yet) get "save exports to Drive" ON; a later switch-off is respected.
      if (s.driveExportsDefaultApplied !== true) {
        applied = { ...applied, driveSaveExports: true, driveExportsDefaultApplied: true };
        await kvSet('settings', { ...s, driveSaveExports: true, driveExportsDefaultApplied: true }).catch(() => undefined);
      }
      set({ ...applied, loaded: true });
    },
    patch(p) {
      set(p);
      // The "default applied" flag goes in with the first patch of a device that never saved settings, so a later load() cannot take it for an old copy.
      const flag = get().driveExportsDefaultApplied;
      // The database of the dentist who made the change: a sign-out or account switch before the write runs must not move it into another account.
      const target = db;
      queueSettingsWrite(async () => {
        await target.transaction('rw', target.kv, async () => {
          const stored = ((await target.kv.get('settings'))?.value ?? {}) as Partial<AppSettings>;
          await target.kv.put({ key: 'settings', value: { ...(stored.driveExportsDefaultApplied === undefined ? { driveExportsDefaultApplied: flag } : {}), ...stored, ...p } });
        });
        // The other tabs of this dentist read the saved copy (and do not send it to the account again).
        postAccount('settings');
      });
    },
  }),
);

setReportsEnabled(DEFAULT_SETTINGS.issueReports);
useSettings.subscribe((s) => setReportsEnabled(s.issueReports));

export function noteSpecialtyUsed(id: string) {
  const s = useSettings.getState();
  s.patch({ recentSpecialties: [id, ...s.recentSpecialties.filter((x) => x !== id)].slice(0, 6) });
}

/* ---------------- Theme ---------------- */
export type ThemeMode = 'light' | 'dark' | 'system';
/** When (ms) the dentist last chose a theme on this device. Missing = never chose here (the theme is "system"): such a device takes the account's. */
export const THEME_AT_KEY = 'cc.themeAt';
export function themeChosenAt(): number | null {
  try {
    const n = Number(localStorage.getItem(THEME_AT_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
const isThemeMode = (v: unknown): v is ThemeMode => v === 'light' || v === 'dark' || v === 'system';
function applyTheme(mode: ThemeMode) {
  const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0c1016' : '#f5f6f8');
}
function storedTheme(): ThemeMode {
  try {
    const v = localStorage.getItem('cc.theme');
    return isThemeMode(v) ? v : 'system';
  } catch {
    return 'system';
  }
}
export const useTheme = create<{
  mode: ThemeMode;
  /** `fromAccount`: the theme came from the dentist's account, not from a choice made here: no change time is stamped and nothing is sent back. */
  setMode: (m: ThemeMode, opts?: { fromAccount?: boolean }) => void;
  /** Another tab changed the theme: read it again from the shared place. Sends nothing. */
  readStored: () => void;
}>((set, get) => {
  const mode: ThemeMode = storedTheme();
  if (typeof window !== 'undefined') {
    applyTheme(mode);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(useTheme.getState().mode));
  }
  return {
    mode,
    setMode(m, opts = {}) {
      try {
        localStorage.setItem('cc.theme', m);
        if (!opts.fromAccount) localStorage.setItem(THEME_AT_KEY, String(Date.now()));
      } catch {
        /* ignore */
      }
      applyTheme(m);
      set({ mode: m });
      postAccount('theme');
      if (!opts.fromAccount) emitPrefChange('theme');
    },
    readStored() {
      const m = storedTheme();
      if (m === get().mode) return;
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
  /**
   * Change the open case. `opts.auto`: the APP changed it (a page brought up to date, a charge memory, the team engine's work), not the dentist: the save that follows still reaches
   * the other devices but is not a "last edited" moment (see `saveCase`). If a real edit is waiting to be saved too, the save counts as an edit.
   */
  update: (fn: (d: CaseRecord) => void, coalesce?: string, opts?: { auto?: boolean }) => void;
  replace: (c: CaseRecord, label?: string) => void;
  undo: () => void;
  redo: () => void;
  refreshPhotos: () => Promise<void>;
  flush: () => Promise<void>;
  /**
   * The open case was replaced in the database by a newer copy from another device: load it into the open editor, in place (the step, the chapter and
   * the scroll position are the page's own and stay). The undo and redo history is CLEARED: an older state in it would bring the old version back and
   * save it over the other device's work. Typing made in the few milliseconds between the replacement and this call is dropped for the same reason.
   * Resolves with whether it was loaded (false: another case is open now, or the case is gone).
   */
  reloadFromDb: (id: string) => Promise<boolean>;
  /**
   * The open case was removed (deleted for good, or moved to the trash) on another device: drop it from the editor WITHOUT saving. The pending autosave and the
   * undo history go with it, so nothing of this copy is written back; the page shows its "not found" screen. Does nothing when another case is open.
   * Returns whether the case was open.
   */
  letGo: (id: string, why?: 'deleted' | 'trashed') => boolean;
  /** Why the open case went away under the dentist's eyes (see `letGo`): the "not found" screen then says so. Null for an ordinary missing case. */
  gone: 'deleted' | 'trashed' | null;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** The case whose newer copy is being loaded into the open editor (see `reloadFromDb`): nothing of the old copy may be saved meanwhile. */
let reloadingId: string | null = null;
let lastCoalesce = { key: '', at: 0 };
/** A real edit by the dentist (not an automatic change of the app) is waiting to be saved: the next save counts as an edit (see `saveCase`). */
let editPending = false;
const HISTORY = 60;

/**
 * A case brought back from the undo history or a saved version keeps the patient page the case has NOW (or none, if it was stopped since): a page
 * holds the only copy of its key and is not part of what an undo is about, so an undo can never lose a live link or bring a stopped one back.
 */
function withCurrentPage(from: CaseRecord | null | undefined, to: CaseRecord): CaseRecord {
  const next = { ...to };
  if (from?.patientPage) next.patientPage = from.patientPage;
  else delete next.patientPage;
  // The "keep it up to date by itself" choice for the shared-case link is the dentist's setting, not an edit: an undo never takes it back.
  if (from?.shareAuto === false) next.shareAuto = false;
  else delete next.shareAuto;
  // The photo picked for the chat link card (and the patient's agreement to it) is a decision, not an edit: an undo never takes it back or brings an old one back.
  if (from?.previewPhoto) next.previewPhoto = from.previewPhoto;
  else delete next.previewPhoto;
  // Likewise the memory that the page was charged: an undo can never make a paid page look unpaid (or the other way round).
  if (from?.patientPageCharge) next.patientPageCharge = from.patientPageCharge;
  else delete next.patientPageCharge;
  // Team sharing is the same: its key is the only copy on the lead's side, and the memory that it was paid for must not be undone.
  if (from?.team) next.team = from.team;
  else delete next.team;
  if (from?.teamCharge) next.teamCharge = from.teamCharge;
  else delete next.teamCharge;
  // The memory that the case's video was paid for is the same: an undo can never make a paid video look unpaid.
  if (from?.videoCharge) next.videoCharge = from.videoCharge;
  else delete next.videoCharge;
  if (from?.videoCleanCharge) next.videoCleanCharge = from.videoCleanCharge;
  else delete next.videoCleanCharge;
  // The studio choices are saved by the studio, not by an edit: an undo never takes them back.
  if (from?.videoStudio) next.videoStudio = from.videoStudio;
  else delete next.videoStudio;
  // The lead's answers to a colleague's tooth-chart edit are the same: a restored copy keeps them, so a batch the lead already approved or refused never comes back
  // as "waiting" (an undo of an unrelated edit is covered too: the answers are written into every step of the history, see `mutateCaseQuietly`).
  return keepChartDecisions(from, next);
}

/**
 * The memory of when chips appeared and were removed (`chipLog`), brought up to date for ONE action of the dentist: `to` is the case after the action, `from` the case
 * before it. Every way the open case changes (a change, a replacement, an undo, a redo) goes through here, so the log is only ever written from the editor's own
 * before/after, never from a comparison with what is in the database (see `noteChipChanges`).
 */
function withChipLog(from: CaseRecord, to: CaseRecord, now: number): CaseRecord {
  const log = noteChipChanges(from, to, now);
  if (log) to.chipLog = log;
  else delete to.chipLog;
  return to;
}

/**
 * A case made before the tooth chart's rows existed (or on a device that does not know them) is read with what is linked to an option's old row carried to the rows of today (photos, choices,
 * treatments, the chip and key finding the app wrote). Done in memory only: the next change the dentist makes saves it (see cycle/upgradeRows.ts). The chip memory notes the replaced chips.
 */
async function withRowsUpgraded(c: CaseRecord): Promise<CaseRecord> {
  try {
    const { upgradeRows } = await import('@/features/cases/cycle/upgradeRows');
    const next = upgradeRows(c);
    return next ? withChipLog(c, next, Date.now()) : c;
  } catch (e) {
    console.error('the rows of the tooth chart could not be carried', e);
    return c;
  }
}

export const useEditor = create<EditorState>((set, get) => {
  const scheduleSave = (auto = false) => {
    if (!auto) editPending = true;
    set({ save: 'saving' });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void get().flush(), 600);
  };
  return {
    c: null,
    photos: [],
    loading: false,
    missing: false,
    gone: null,
    save: 'idle',
    savedAt: 0,
    past: [],
    future: [],

    async open(id) {
      if (get().c?.id === id) return;
      await get().flush();
      editPending = false;
      set({ loading: true, missing: false, gone: null, c: null, photos: [], past: [], future: [] });
      // The photos carry the small display copy of each thumbnail in memory (see withTiny); it is never written back.
      let c = await getCase(id);
      const photos = await listPhotos(id).then(withTiny);
      if (!c) return set({ loading: false, missing: true });
      // Older cases get their anonymous sync id now, so the copy in memory always has the one saved in the database.
      c.syncId = await ensureSyncId(c);
      // The clinical tools of this case load now (its specialty's, the ones it holds data for, and the ones those read), so every
      // synchronous reader of a tool (steps, forms, slides, the preview) finds them. Other cases never pay for them.
      await ensureCaseToolsOf(c).catch((e: unknown) => console.error('clinical tools did not load', e));
      const pending = takeUnsaved(id);
      if (pending && pending.updatedAt >= c.updatedAt) {
        c = withCurrentPage(c, pending);
        await saveCase(c);
        if (!isSample(c)) editorSaved(c.id);
      }
      clearUnsaved(id);
      set({ c: await withRowsUpgraded(c), photos, loading: false, save: 'saved', savedAt: c.updatedAt });
    },

    close() {
      void get().flush();
      set({ c: null, photos: [], past: [], future: [] });
    },

    update(fn, coalesce, opts) {
      const cur = get().c;
      if (!cur) return;
      const next = structuredClone(cur);
      fn(next);
      // Once a case has real clinical work it leaves Draft automatically; the dentist can still mark it completed or archived by hand.
      if (next.status === 'draft' && !isSample(next) && caseHasProgress(next)) next.status = 'active';
      const now = Date.now();
      withChipLog(cur, next, now);
      const merge = !!coalesce && lastCoalesce.key === coalesce && now - lastCoalesce.at < 900;
      lastCoalesce = { key: coalesce ?? '', at: now };
      set({
        c: next,
        past: merge ? get().past : [...get().past.slice(-HISTORY), cur],
        future: [],
      });
      // The dentist's own action: change notes are made from the case before and after (features/syncnotes). A hook that never throws.
      editorChanged(cur, next);
      scheduleSave(opts?.auto === true);
    },

    replace(c, label) {
      const cur = get().c;
      if (cur && label) void snapshot(cur, label);
      const next = withCurrentPage(cur, structuredClone(c));
      if (cur) withChipLog(cur, next, Date.now());
      set({ c: next, past: cur ? [...get().past, cur] : [], future: [] });
      if (cur) editorChanged(cur, next);
      scheduleSave();
    },

    undo() {
      const { past, c } = get();
      if (!past.length || !c) return;
      const next = withChipLog(c, withCurrentPage(c, past[past.length - 1]!), Date.now());
      set({ c: next, past: past.slice(0, -1), future: [c, ...get().future] });
      lastCoalesce = { key: '', at: 0 };
      editorChanged(c, next);
      scheduleSave();
    },
    redo() {
      const { future, c } = get();
      if (!future.length || !c) return;
      const next = withChipLog(c, withCurrentPage(c, future[0]!), Date.now());
      set({ c: next, future: future.slice(1), past: [...get().past, c] });
      editorChanged(c, next);
      scheduleSave();
    },

    async refreshPhotos() {
      const c = get().c;
      if (c) set({ photos: await withTiny(await listPhotos(c.id)) });
    },

    async reloadFromDb(id) {
      if (get().c?.id !== id) return false;
      // Whatever was waiting to be saved belongs to the old copy: it must not be written over the new one.
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      clearUnsaved(id);
      // While the new copy is being read, a save asked from anywhere (the page going to the background, a step change) would write the OLD copy over it,
      // stamped as newer, and this device would then send it over the other device's work: `flush` saves nothing for this case until the load is over.
      reloadingId = id;
      try {
        const [c, photos] = await Promise.all([getCase(id), listPhotos(id).then(withTiny)]);
        if (!c || get().c?.id !== id) return false;
        c.syncId = await ensureSyncId(c);
        await ensureCaseToolsOf(c).catch((e: unknown) => console.error('clinical tools did not load', e));
        const upgraded = await withRowsUpgraded(c);
        if (get().c?.id !== id) return false;
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }
        lastCoalesce = { key: '', at: 0 };
        editPending = false;
        set({ c: upgraded, photos, past: [], future: [], save: 'saved', savedAt: c.updatedAt });
        return true;
      } finally {
        reloadingId = null;
      }
    },

    letGo(id, why) {
      if (get().c?.id !== id) return false;
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      clearUnsaved(id);
      lastCoalesce = { key: '', at: 0 };
      editPending = false;
      // `save: 'idle'` and no case: `flush` has nothing to write, whatever asks for it.
      set({ c: null, photos: [], past: [], future: [], loading: false, missing: true, gone: why ?? null, save: 'idle' });
      return true;
    },

    async flush() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      const c = get().c;
      if (!c || get().save !== 'saving') return;
      // A newer copy of this case is being loaded right now: what is in memory is the old one and must not be written (see `reloadFromDb`).
      if (reloadingId === c.id) return;
      // Only the app's own changes are waiting: the save keeps the time of the dentist's last real edit. (A real edit made while this save runs starts the flag again.)
      const auto = !editPending;
      editPending = false;
      try {
        // (Change notes: which notes this save holds. Taken before the save starts: the case in memory holds every note made so far.)
        const mark = editorFlushStart(c.id);
        await saveCase(c, { auto });
        editorFlushed(c.id, mark);
        clearUnsaved(c.id);
        set({ save: 'saved', savedAt: Date.now() });
        // The dentist's own edit is on this device: the instant mirror may now carry it to the other devices (a copy that only arrived here never gets this far).
        // (The made-up sample case is never mirrored to another device.)
        if (!isSample(c)) editorSaved(c.id);
      } catch (e) {
        console.error(e);
        if (c) persistUnsaved(c);
        if (!auto) editPending = true;
        set({ save: 'error' });
      }
    },
  };
});

// A note from another device for the case that is open here is written into the open copy (and into its undo history), see features/syncnotes/runtime.ts.
setEditorAccess({
  openId: () => useEditor.getState().c?.id ?? null,
  current: () => useEditor.getState().c,
  replaceOpen(id, doc, writes) {
    const s = useEditor.getState();
    if (s.c?.id !== id) return false;
    // The undo history holds earlier copies of the case: what the other device did is written into them too, so an undo takes back only the dentist's own action.
    // (Copies in the history are never shared with the open one, so they are changed in place.)
    for (const snap of s.past) applyWrites(snap as unknown as Record<string, unknown>, writes);
    for (const snap of s.future) applyWrites(snap as unknown as Record<string, unknown>, writes);
    useEditor.setState({ c: doc });
    return true;
  },
});

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    const s = useEditor.getState();
    if (s.save === 'saving' && s.c) persistUnsaved(s.c);
    void s.flush();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    const s = useEditor.getState();
    if (s.save === 'saving' && s.c) persistUnsaved(s.c);
    void s.flush();
  });
}
