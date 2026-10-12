import { create } from 'zustand';
import { kvGet, kvSet } from '@/storage/db';
import { stampTaught } from './taughtAt';

/**
 * What the dentist taught the app about key findings: the options he starred (or un-starred) by hand, so the next case starts the way he works.
 * A small map kept on this device (the on-device key/value table, under `diagnosis.keyTaught`), never sent anywhere: it holds option ids such as
 * `findings:caries.deep`, not patient data.
 *
 * Keys: a tooth-chart option is `findings:<option id>`; a finding a clinical tool proposes is `<tool id>:<suggestion id>`.
 * Values: `on` = he made it a key finding, `off` = he took it out of the key findings.
 */
export type KeyTaught = Readonly<Record<string, 'on' | 'off'>>;

export const KEY_TAUGHT_KV = 'diagnosis.keyTaught';
/** When each entry was taught (`{ key: ms }`, see `taughtAt.ts`): lets two devices tell which choice is newer. */
export const KEY_TAUGHT_AT_KV = 'diagnosis.keyTaughtAt';
/** The most entries kept (the oldest go first): a dentist who stars hundreds of different options is not teaching, he is browsing. */
export const KEY_TAUGHT_MAX = 400;

export const cleanKeyTaught = (raw: unknown): Record<string, 'on' | 'off'> => {
  const out: Record<string, 'on' | 'off'> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k.length > 0 && k.length <= 200 && k !== '__proto__' && (v === 'on' || v === 'off')) out[k] = v;
  return out;
};

interface KeyTaughtState {
  taught: KeyTaught;
  loaded: boolean;
  /** Read the map from this device (once; a second call does nothing). Never throws: with no database open the map stays empty. */
  load: () => Promise<void>;
  /** Remember the dentist's choice now, and save it a moment later. */
  teach: (key: string, value: 'on' | 'off') => void;
}

export const useKeyTaught = create<KeyTaughtState>((set, get) => ({
  taught: {},
  loaded: false,
  async load() {
    if (get().loaded) return;
    set({ loaded: true });
    try {
      const stored = cleanKeyTaught(await kvGet<unknown>(KEY_TAUGHT_KV, {}));
      // anything taught while the read was running wins
      set((s) => ({ taught: { ...stored, ...s.taught } }));
    } catch {
      /* no database open (signed out): nothing to read */
    }
  },
  teach(key, value) {
    const merged: Record<string, 'on' | 'off'> = { ...get().taught };
    delete merged[key]; // a re-taught option moves to the end (the newest)
    merged[key] = value;
    const keys = Object.keys(merged);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEY_TAUGHT_MAX))) delete merged[old];
    set({ taught: merged });
    void kvSet(KEY_TAUGHT_KV, merged).catch(() => undefined);
    stampTaught(KEY_TAUGHT_AT_KV, key, Date.now(), Object.keys(merged));
  },
}));

/** The taught map now (synchronous: the editor's update runs inside one state change). */
export const getKeyTaught = (): KeyTaught => useKeyTaught.getState().taught;
export const loadKeyTaught = (): Promise<void> => useKeyTaught.getState().load();
