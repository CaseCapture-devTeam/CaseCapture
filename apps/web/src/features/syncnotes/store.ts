import { create, type StoreApi, type UseBoundStore } from 'zustand';

/**
 * What the "Sync details" screen shows about change notes: counts, reasons and times only (never a case, a code or a name). Kept in memory for the session.
 */

/** Why a batch of notes was NOT sent live or NOT written here. */
export type NotesSkip = 'tooBig' | 'rateCap' | 'noKey' | 'failed' | 'cannotOpen' | 'unusable' | 'quarantined';
export const NOTES_SKIPS: readonly NotesSkip[] = ['tooBig', 'rateCap', 'noKey', 'failed', 'cannotOpen', 'unusable', 'quarantined'];

export interface NotesStats {
  /** Notes made on this device (one point of the case each). */
  made: number;
  /** Messages sent on the live line, and their size in characters. */
  sent: number;
  sentChars: number;
  /** Messages received, and of them: written into the case, already known, for a case this device does not hold. */
  received: number;
  applied: number;
  duplicates: number;
  unknownCase: number;
  /** A message showed that something before it was missed. */
  gaps: number;
  /** The fingerprint check: equal, different (the whole case was asked for), not comparable. */
  checked: number;
  mismatches: number;
  unchecked: number;
  /** Times the whole case was asked for from Google Drive because notes could not settle it. */
  fallbacks: number;
  /** Catch-up from Google Drive: looks made, segments read, batches taken from them. */
  catchUps: number;
  segmentsRead: number;
  fromDrive: number;
  segmentsWritten: number;
  skipped: Record<NotesSkip, number>;
}

export const initialNotesStats = (): NotesStats => ({
  made: 0,
  sent: 0,
  sentChars: 0,
  received: 0,
  applied: 0,
  duplicates: 0,
  unknownCase: 0,
  gaps: 0,
  checked: 0,
  mismatches: 0,
  unchecked: 0,
  fallbacks: 0,
  catchUps: 0,
  segmentsRead: 0,
  fromDrive: 0,
  segmentsWritten: 0,
  skipped: { tooBig: 0, rateCap: 0, noKey: 0, failed: 0, cannotOpen: 0, unusable: 0, quarantined: 0 },
});

/** How a change that came from another device arrived. */
export type ArrivalHow = 'note' | 'catchup' | 'mirror' | 'drive';
export interface Arrival {
  at: number;
  /** About how long after it was made on the other device (the two clocks may differ), ms. */
  afterMs: number;
  how: ArrivalHow;
}
export const MAX_ARRIVALS = 12;

export type NotesState = 'on' | 'off' | 'deviceOff' | 'otherTab' | 'noKey' | 'lineClosed' | 'oldServer';

export interface NotesStore {
  state: NotesState;
  stats: NotesStats;
  /** The newest first. */
  arrivals: Arrival[];
  /** The last catch-up from Google Drive: when, and how many changes it brought. */
  lastCatchUp: { at: number; changes: number } | null;
  /** This device's notes not yet in a Google Drive segment / not yet sent live. */
  waiting: { drive: number; line: number };
}

export const initialNotes = (): NotesStore => ({ state: 'off', stats: initialNotesStats(), arrivals: [], lastCatchUp: null, waiting: { drive: 0, line: 0 } });
export type NotesStoreHook = UseBoundStore<StoreApi<NotesStore>>;
export const createNotesStore = (): NotesStoreHook => create<NotesStore>(() => initialNotes());
export const useNotes: NotesStoreHook = createNotesStore();

/** One arrival is added (the newest first, the last `MAX_ARRIVALS` kept). Used for notes here and for whole-case copies by the screens that know them. */
export function recordArrival(a: Arrival, store: NotesStoreHook = useNotes): void {
  store.setState((s) => ({ arrivals: [a, ...s.arrivals].slice(0, MAX_ARRIVALS) }));
}
