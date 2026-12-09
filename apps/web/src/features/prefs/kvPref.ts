import { prefValueSchema, type PrefKey, type Prefs } from '@casecapture/shared';
import { kvGet, kvSet } from '@/storage/db';

/**
 * Account preferences that live in the on-device key/value table under `pref.<key>` (they have no field in the settings store):
 * today the tooth numbering system, when the profile questions were last offered, when the team-case quick tour was seen, and when the one-time patient-photo promise was made. This is the storage half;
 * `accountPref.ts` adds the "tell the sync engine" half for the screens, and the sync engine uses this file directly to put an account value in without an echo.
 */
export const KV_PREF_KEYS = ['toothNumbering', 'profilePromptAt', 'teamTour', 'patientAgreementAt'] as const satisfies readonly PrefKey[];
export type KvPrefKey = (typeof KV_PREF_KEYS)[number];
const isKvPrefKey = (k: string): k is KvPrefKey => (KV_PREF_KEYS as readonly string[]).includes(k);
const kvPrefStorageKey = (key: KvPrefKey): string => `pref.${key}`;

type Listener = (key: KvPrefKey | '*') => void;
const listeners = new Set<Listener>();

/** Be told when an account preference was written (here, by the account, or by another tab: `'*'` = re-read all). */
export function subscribeKvPref(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function announceKvPref(key: KvPrefKey | '*'): void {
  for (const fn of [...listeners]) fn(key);
}

/** What this device holds for the preference, or undefined when nothing valid is stored (never chosen here). */
export async function readKvPref<K extends KvPrefKey>(key: K): Promise<Prefs[K] | undefined> {
  const raw = await kvGet<unknown>(kvPrefStorageKey(key), undefined).catch(() => undefined);
  const parsed = prefValueSchema(key).safeParse(raw);
  return parsed.success ? (parsed.data as Prefs[K]) : undefined;
}

/** Store the value and tell the screens that show it. Does NOT tell the sync engine (see `setAccountPref`). */
export async function writeKvPref<K extends KvPrefKey>(key: K, value: Prefs[K]): Promise<void> {
  await kvSet(kvPrefStorageKey(key), value);
  announceKvPref(key);
}
