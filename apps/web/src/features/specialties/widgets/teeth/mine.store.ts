/**
 * The dentist's own tooth-chart options in memory (`toothOptions.mine` in the device database). Small and free of the built-in option
 * tree, so the first download can hold it: the app loads it with the other library stores, and the option tree (`options.store.ts`) reads
 * it when a chart or an export asks "which options are there?".
 *
 * Editing: `edit` changes the working copy at once (a screen shows it), and a save follows ~600 ms after the last change. A value that
 * breaks a rule (an own option still without a name) is NOT saved and is not used by the charts; the screen says so. A saved change tells
 * the library sync (`noteLibraryChange('toothOptions')`), so the other devices get it.
 */
import { create } from 'zustand';
import { kvGet, kvSet } from '@/storage/db';
import { noteLibraryChange } from '@/features/library/changes';
import { trackToothOptionOwn } from '@/features/sync/caseEvents';
import {
  MY_TOOTH_OPTIONS_KEY,
  emptyMyToothOptions,
  hasMyToothOptions,
  parseMyToothOptions,
  validateMyToothOptions,
  type MyOptionsIssue,
  type MyToothOptions,
} from '../toothOptionsConfig';

export const MINE_AUTOSAVE_MS = 600;

export type MineSave = 'idle' | 'dirty' | 'saving' | 'saved' | 'invalid' | 'error';

interface MineState {
  /** The saved copy has been read (until then the charts use the standard options). */
  ready: boolean;
  /** The working copy: what the screen shows and the charts use. */
  mine: MyToothOptions;
  save: MineSave;
  issues: MyOptionsIssue[];
  load: () => Promise<void>;
  /** Change the working copy. `fn` gets the current copy and the time to stamp it with, and returns the next one (it must not change its input). */
  edit: (fn: (m: MyToothOptions, at: number) => MyToothOptions) => void;
  /** Save now. Resolves true when what the screen shows is on the device (or there is nothing to save). */
  flush: () => Promise<boolean>;
  /** Forget the working copy (signing out). */
  clear: () => void;
}

const sameValue = (a: MyToothOptions, b: MyToothOptions): boolean => JSON.stringify(a) === JSON.stringify(b);

let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<boolean> | null = null;
const clearTimer = () => {
  if (timer !== null) clearTimeout(timer);
  timer = null;
};

export const useToothOptions = create<MineState>((set, get) => ({
  ready: false,
  mine: emptyMyToothOptions(),
  save: 'idle',
  issues: [],

  async load() {
    // Edits that are not saved yet are never overwritten by a read.
    if (timer !== null || get().save === 'dirty' || get().save === 'saving' || get().save === 'invalid') {
      set({ ready: true });
      return;
    }
    let stored: MyToothOptions;
    try {
      stored = parseMyToothOptions(await kvGet<unknown>(MY_TOOTH_OPTIONS_KEY, null));
    } catch {
      stored = emptyMyToothOptions();
    }
    const held = get().mine;
    // The same object when nothing changed, so a screen that compares by identity does not redraw.
    set({ ready: true, mine: sameValue(held, stored) ? held : stored, save: 'idle', issues: [] });
  },

  edit(fn) {
    const held = get().mine;
    const next = fn(held, Date.now());
    if (next === held) return;
    set({ mine: next, save: 'dirty', issues: validateMyToothOptions(next) });
    clearTimer();
    timer = setTimeout(() => void get().flush(), MINE_AUTOSAVE_MS);
  },

  async flush() {
    clearTimer();
    if (inflight) await inflight;
    const s = get();
    if (s.save === 'idle' || s.save === 'saved') return true;
    const snapshot = s.mine;
    const issues = validateMyToothOptions(snapshot);
    if (issues.length > 0) {
      set({ save: 'invalid', issues });
      return false;
    }
    set({ save: 'saving', issues: [] });
    inflight = (async () => {
      try {
        await kvSet(MY_TOOTH_OPTIONS_KEY, snapshot);
        noteLibraryChange('toothOptions');
        if (snapshot.findings.some((n) => !n.retired) || snapshot.plan.some((n) => !n.retired)) void trackToothOptionOwn();
        // More typing came in while this was on its way: the next save is already waiting.
        if (get().mine === snapshot) set({ save: 'saved' });
        else if (timer === null) timer = setTimeout(() => void get().flush(), MINE_AUTOSAVE_MS);
        return true;
      } catch {
        if (get().mine === snapshot) set({ save: 'error' });
        return false;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  },

  clear() {
    clearTimer();
    set({ ready: false, mine: emptyMyToothOptions(), save: 'idle', issues: [] });
  },
}));

/** The current working copy, or null when the dentist has never saved anything. */
export const currentMine = (): MyToothOptions | null => {
  const m = useToothOptions.getState().mine;
  return hasMyToothOptions(m) ? m : null;
};
