import { create } from 'zustand';
import { kvGet, kvSet } from '@/storage/db';
import { stampTaught } from './taughtAt';
import type { StepWay } from '../stepWay';

/**
 * What the dentist taught the app about "one step for all teeth, or one step per tooth": his last choice for each kind of treatment (the root of the option, "crown"), so the
 * next time he chooses that treatment on several teeth his own way is offered first. A small map kept on this device (the on-device key/value table, under
 * `plan.stepWayTaught`), never sent anywhere: it holds treatment kinds, not patient data.
 */
export type WayTaught = Readonly<Record<string, StepWay>>;

export const WAY_TAUGHT_KV = 'plan.stepWayTaught';
/** When each entry was taught (`{ key: ms }`, see `taughtAt.ts`): lets two devices tell which choice is newer. */
export const WAY_TAUGHT_AT_KV = 'plan.stepWayTaughtAt';
/** The most kinds kept (the oldest go first); the chart has about thirty. */
export const WAY_TAUGHT_MAX = 80;

export const cleanWayTaught = (raw: unknown): Record<string, StepWay> => {
  const out: Record<string, StepWay> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k.length > 0 && k.length <= 60 && k !== '__proto__' && (v === 'all' || v === 'each')) out[k] = v;
  return out;
};

interface WayTaughtState {
  taught: WayTaught;
  loaded: boolean;
  /** Read the map from this device (once; a second call does nothing). Never throws: with no database open the map stays empty. */
  load: () => Promise<void>;
  /** Remember the dentist's choice for this kind of treatment now, and save it a moment later. */
  teach: (root: string, way: StepWay) => void;
}

export const useWayTaught = create<WayTaughtState>((set, get) => ({
  taught: {},
  loaded: false,
  async load() {
    if (get().loaded) return;
    set({ loaded: true });
    try {
      const stored = cleanWayTaught(await kvGet<unknown>(WAY_TAUGHT_KV, {}));
      // anything taught while the read was running wins
      set((s) => ({ taught: { ...stored, ...s.taught } }));
    } catch {
      /* no database open (signed out): nothing to read */
    }
  },
  teach(root, way) {
    const merged: Record<string, StepWay> = { ...get().taught };
    delete merged[root]; // a re-taught kind moves to the end (the newest)
    merged[root] = way;
    const keys = Object.keys(merged);
    for (const old of keys.slice(0, Math.max(0, keys.length - WAY_TAUGHT_MAX))) delete merged[old];
    set({ taught: merged });
    void kvSet(WAY_TAUGHT_KV, merged).catch(() => undefined);
    stampTaught(WAY_TAUGHT_AT_KV, root, Date.now(), Object.keys(merged));
  },
}));

/** The taught map now (synchronous: the editor's update runs inside one state change). */
export const getWayTaught = (): WayTaught => useWayTaught.getState().taught;
export const loadWayTaught = (): Promise<void> => useWayTaught.getState().load();
