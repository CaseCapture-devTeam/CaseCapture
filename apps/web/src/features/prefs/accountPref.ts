import { useCallback, useEffect, useState } from 'react';
import type { Prefs } from '@casecapture/shared';
import { announceKvPref, readKvPref, subscribeKvPref, writeKvPref, type KvPrefKey } from './kvPref';
import { emitPrefChange } from './changes';

/**
 * Account preferences that are not part of the settings store: one pair of functions and one hook for all of them, so a screen never
 * talks to the on-device table or the sync engine itself.
 *
 *   const [pref, setPref] = useAccountPref('profilePromptAt');   // undefined until the dentist (or the account) chose one
 *
 * To add another such preference: put its key in `KV_PREF_KEYS` (kvPref.ts), allow it on the server list (packages/shared), and use it here.
 */

export const getAccountPref = readKvPref;

/** The dentist chose a value: it is saved on this device, shown at once everywhere, and sent to the account a moment later. */
export async function setAccountPref<K extends KvPrefKey>(key: K, value: Prefs[K]): Promise<void> {
  await writeKvPref(key, value);
  emitPrefChange(key);
}

/** The value now (undefined until read, and while nothing was ever chosen), and a setter. Follows changes made by the account or by another tab. */
export function useAccountPref<K extends KvPrefKey>(key: K): [Prefs[K] | undefined, (value: Prefs[K]) => void] {
  const [value, setValue] = useState<Prefs[K] | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => void readKvPref(key).then((v) => live && setValue(v));
    read();
    const stop = subscribeKvPref((k) => (k === key || k === '*') && read());
    return () => {
      live = false;
      stop();
    };
  }, [key]);
  const save = useCallback(
    (v: Prefs[K]) => {
      setValue(v);
      void setAccountPref(key, v).catch(() => undefined);
    },
    [key],
  );
  return [value, save];
}

/** Another tab may have changed any of them: every screen that shows one re-reads it. */
export const refreshAccountPrefs = (): void => announceKvPref('*');
