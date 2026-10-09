import { create } from 'zustand';

/** The three sections the short Plan page folds to one line each. */
export type FoldName = 'steps' | 'summary' | 'why';
export const FOLDS: readonly FoldName[] = ['steps', 'summary', 'why'];

/** Where the open/closed choice is kept: this device only (a plain browser preference, never sent anywhere). */
export const FOLD_KEY = 'cc.planFold';

function readSaved(): Partial<Record<FoldName, boolean>> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(FOLDS.filter((k) => (raw as Record<string, unknown>)[k] === true).map((k) => [k, true]));
  } catch {
    return {};
  }
}

function writeSaved(saved: Partial<Record<FoldName, boolean>>): void {
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify(saved));
  } catch {
    /* storage blocked: the sections simply start closed next time */
  }
}

interface FoldState {
  /** What the dentist left open, remembered on this device. A section is closed by default. */
  saved: Partial<Record<FoldName, boolean>>;
  /** Sections opened by themselves (a link led into them, or something inside needs him) until he closes them: never remembered. */
  forced: Partial<Record<FoldName, boolean>>;
  /** He tapped the section's header: open becomes closed and the other way round, and that is remembered. */
  toggle: (name: FoldName) => void;
  /** Something led into this section (a link, a need): it opens now, without changing what is remembered. */
  request: (name: FoldName) => void;
}

export const isFoldOpen = (s: Pick<FoldState, 'saved' | 'forced'>, name: FoldName): boolean => !!s.saved[name] || !!s.forced[name];

export const usePlanFold = create<FoldState>((set, get) => ({
  saved: readSaved(),
  forced: {},
  toggle: (name) => {
    const s = get();
    const saved = { ...s.saved };
    if (isFoldOpen(s, name)) delete saved[name];
    else saved[name] = true;
    writeSaved(saved);
    set({ saved, forced: { ...s.forced, [name]: false } });
  },
  request: (name) => set((s) => (isFoldOpen(s, name) ? s : { forced: { ...s.forced, [name]: true } })),
}));

/** Open a section of the Plan page from anywhere (a link, a need). A no-op while the page is not showing folds. */
export const requestPlanSection = (name: FoldName): void => usePlanFold.getState().request(name);

/** `#steps`, `#summary` or `#why` at the end of the address: the section it names. */
export const foldOfHash = (hash: string): FoldName | null => FOLDS.find((k) => hash === `#${k}`) ?? null;
