import {
  PREF_CHANGE_AGE_MAX_MS,
  PREF_CLINIC_MAX,
  PREF_DOCTOR_MAX,
  PREF_FORMATS,
  PREF_KEYS,
  PREF_RECENT_SPECIALTIES_MAX,
  prefValueSchema,
  cleanWhatsAppNumber,
  PATIENT_REMINDERS_DEFAULT,
  type PrefKey,
  type PrefsAnswer,
  type PrefsChange,
  type PrefsLogo,
  type Prefs,
} from '@casecapture/shared';
import { flagRule, isFlagPrefKey, stableText } from './flagRules';

/**
 * The rules that keep a dentist's preferences the same on every device. Pure functions only (no storage, no network), so every rule is tested alone.
 *
 * Words used here:
 *  - local: what THIS device holds right now for each preference. A key that is missing means "the dentist never chose it here"
 *    (language, theme, tooth numbering, profilePromptAt and teamTour work like this; the other keys always have a value, the app's default until changed).
 *  - meta: this device's notes (`mirror.meta`): per key, the server's change time it last agreed with (`at`) and, while a local change has not
 *    reached the server yet, when it was made (`dirtySince`, this device's clock; only ever used as a DURATION so a wrong clock cannot win).
 *  - server: the rows the server answered.
 */

/**
 * The keys that are on the shared allow-list but that this version of the app does not handle yet: such a key is IGNORED when the server's
 * answer is read and never pushed, so adding a key to the list in packages/shared cannot change what an older device does. Today the app
 * handles every key on the list (`theme` through the theme store, `profilePromptAt` through the account-preferences API in `accountPref.ts`).
 * To add a key: put it here first, then read it in `readLocal`, apply it in `applyAdopt` (both in sync.ts) and take it out of this list.
 */
export const UNWIRED_PREF_KEYS: readonly PrefKey[] = [];
export const HANDLED_PREF_KEYS: readonly PrefKey[] = PREF_KEYS.filter((k) => !UNWIRED_PREF_KEYS.includes(k));

export type LocalPrefs = Partial<Prefs>;
export type ServerPrefs = PrefsAnswer['prefs'];

export interface KeyMeta {
  /** The server's change time (ms) of the value this device last agreed with. */
  at: number;
  /** A change made here that the server has not confirmed yet: when it was made (ms, this device's clock). */
  dirtySince?: number;
}

export interface MirrorMeta {
  keys: Partial<Record<PrefKey, KeyMeta>>;
  /** Fingerprint (sha-256) of the logo this device last agreed with; null = none. */
  logoSha: string | null;
  /** The logo was changed or removed here and the server has not heard yet. */
  logoDirty?: { since: number };
}

export const emptyMeta = (): MirrorMeta => ({ keys: {}, logoSha: null });

/** What a key holds on a device where nothing was ever chosen. A key with no entry here (language, tooth numbering) is "absent" until chosen. */
export const PREF_DEFAULTS: LocalPrefs = {
  doctor: '',
  clinic: '',
  clinicWhatsApp: '',
  defaultSpecialty: null,
  defaultFormats: ['pptx'],
  recentSpecialties: [],
  onboarded: false,
  driveSaveExports: true,
  driveExportFormats: ['pptx', 'pdf', 'html'],
  showMadeWith: true,
  teamEmails: true,
  notifySound: true,
  issueReports: true,
  sorterShare: true,
  patientReminders: PATIENT_REMINDERS_DEFAULT,
  driveSyncMode: 'standard',
};

/** Equal values (plain JSON: text, booleans, null, lists). */
export function samePref(a: unknown, b: unknown): boolean {
  // Object keys in order: two maps with the same content are the same value whatever order their keys were written in.
  return stableText(a) === stableText(b);
}

/** The value as the server stores it: trimmed and cut to length. Returns undefined when it cannot be a valid value of that key. */
export function cleanPref<K extends PrefKey>(key: K, value: unknown): Prefs[K] | undefined {
  let v = value;
  if (key === 'doctor' && typeof v === 'string') v = v.trim().slice(0, PREF_DOCTOR_MAX).trim();
  else if (key === 'clinic' && typeof v === 'string') v = v.trim().slice(0, PREF_CLINIC_MAX).trim();
  else if (key === 'clinicWhatsApp' && typeof v === 'string') v = cleanWhatsAppNumber(v);
  else if (key === 'patientReminders' && typeof v === 'object' && v !== null && typeof (v as { review?: unknown }).review === 'string') v = { ...(v as object), review: (v as { review: string }).review.trim() };
  else if (key === 'recentSpecialties' && Array.isArray(v)) v = v.slice(0, PREF_RECENT_SPECIALTIES_MAX);
  else if (key === 'defaultFormats' && Array.isArray(v)) v = [...new Set(v)];
  // Same list in the same order everywhere, so "all three" is always the very same value (the default is never mistaken for a choice).
  else if (key === 'driveExportFormats' && Array.isArray(v)) { const list: unknown[] = v; v = PREF_FORMATS.filter((f) => list.includes(f)); }
  const parsed = prefValueSchema(key).safeParse(v);
  return parsed.success ? (parsed.data as Prefs[K]) : undefined;
}

export function markDirty(meta: MirrorMeta, key: PrefKey, now: number): MirrorMeta {
  return { ...meta, keys: { ...meta.keys, [key]: { at: meta.keys[key]?.at ?? 0, dirtySince: now } } };
}

export function markLogoDirty(meta: MirrorMeta, now: number): MirrorMeta {
  return { ...meta, logoDirty: { since: now } };
}

export const isDirty = (meta: MirrorMeta, key: PrefKey): boolean => meta.keys[key]?.dirtySince !== undefined;
export const hasDirty = (meta: MirrorMeta): boolean => HANDLED_PREF_KEYS.some((k) => isDirty(meta, k));

export interface PullPlan {
  /** Values to take over from the server (only those that differ from what the device holds). */
  adopt: Partial<Prefs>;
  /** Keys that must be sent to the server (every dirty key, seeds included). */
  push: PrefKey[];
  meta: MirrorMeta;
}

/**
 * What to do with the server's answer.
 *  - A key with a change waiting to be sent stays as it is and is pushed (the server decides who is newer when it receives it).
 *  - A clean key whose server time is newer than the one this device agreed with is adopted. A key this device never agreed on (a new device)
 *    is adopted too: the account's value wins over whatever old value this device held.
 *  - When the server has NO row for a key, this device seeds it, but ONLY with a value the dentist actually chose (different from the default,
 *    or a language / tooth numbering that exists at all). A fresh device never uploads defaults over the account's values.
 *  - `localAt` (language only): when the dentist chose it on this device. A key never agreed on that carries such a time competes by time
 *    instead of losing: it is pushed with its age and the server decides.
 */
export function planPull(local: LocalPrefs, meta: MirrorMeta, server: ServerPrefs, now: number, localAt: Partial<Record<PrefKey, number>> = {}): PullPlan {
  const adopt: Record<string, unknown> = {};
  const keys: MirrorMeta['keys'] = { ...meta.keys };
  for (const key of HANDLED_PREF_KEYS) {
    const m = meta.keys[key];
    const rule = flagRule(key);
    if (rule) {
      // A "seen / dismissed" memory: never replaced, always MERGED (see flagRules.ts). The device takes the merge, and sends it back when it is more than the account holds.
      const l = local[key];
      const s = server[key] as { value: unknown; at: number } | undefined;
      if (s) {
        const merged = l === undefined ? s.value : rule.merge(l as never, s.value as never);
        if (!rule.same(merged as never, l as never)) adopt[key] = merged;
        keys[key] = rule.same(merged as never, s.value as never) ? { at: s.at } : { at: s.at, dirtySince: m?.dirtySince ?? now };
      } else if (l !== undefined) {
        keys[key] = { at: m?.at ?? 0, dirtySince: m?.dirtySince ?? now };
      } else if (m?.dirtySince !== undefined) {
        keys[key] = { at: m.at };
      }
      continue;
    }
    if (m?.dirtySince !== undefined) continue;
    const l = local[key];
    const s = server[key] as { value: unknown; at: number } | undefined;
    if (s) {
      const equal = l !== undefined && samePref(l, s.value);
      const competes = !m && !equal && l !== undefined && localAt[key] !== undefined;
      if (competes) {
        keys[key] = { at: 0, dirtySince: localAt[key]! };
      } else if (!m || s.at > m.at) {
        if (!equal) adopt[key] = s.value;
        keys[key] = { at: s.at };
      }
    } else if (l !== undefined && !samePref(l, PREF_DEFAULTS[key])) {
      keys[key] = { at: m?.at ?? 0, dirtySince: localAt[key] ?? now };
    }
  }
  const next: MirrorMeta = { ...meta, keys };
  return { adopt: adopt as Partial<Prefs>, push: HANDLED_PREF_KEYS.filter((k) => isDirty(next, k)), meta: next };
}

/** The changes to send: every dirty key with its (cleaned) value and how long ago it was changed. A key that cannot be valid is skipped. */
export function changesToPush(meta: MirrorMeta, local: LocalPrefs, now: number): PrefsChange[] {
  const out: PrefsChange[] = [];
  for (const key of HANDLED_PREF_KEYS) {
    const since = meta.keys[key]?.dirtySince;
    if (since === undefined) continue;
    const value = cleanPref(key, local[key]);
    if (value === undefined) continue;
    const agoMs = Math.min(Math.max(Math.round(now - since), 0), PREF_CHANGE_AGE_MAX_MS);
    out.push({ key, value, agoMs } as PrefsChange);
  }
  return out;
}

/** The dirty times of the keys that are about to be sent (to tell, afterwards, whether the dentist changed a key again meanwhile). */
export function dirtyTimes(meta: MirrorMeta, changes: PrefsChange[]): Partial<Record<PrefKey, number>> {
  const out: Partial<Record<PrefKey, number>> = {};
  for (const c of changes) {
    const since = meta.keys[c.key]?.dirtySince;
    if (since !== undefined) out[c.key] = since;
  }
  return out;
}

/**
 * The server answered a push with the winning row of every key that was sent. A key that was not changed again meanwhile is now clean; when the
 * server's value is not the one that was sent (another device was newer), it is adopted. A key changed again meanwhile stays dirty (its newer
 * change is pushed next time).
 */
export function settle(meta: MirrorMeta, sent: PrefsChange[], sentTimes: Partial<Record<PrefKey, number>>, answer: ServerPrefs): { adopt: Partial<Prefs>; meta: MirrorMeta } {
  const adopt: Record<string, unknown> = {};
  const keys: MirrorMeta['keys'] = { ...meta.keys };
  for (const change of sent) {
    const e = answer[change.key] as { value: unknown; at: number } | undefined;
    if (!e) continue;
    const now = meta.keys[change.key];
    if (now?.dirtySince !== undefined && now.dirtySince !== sentTimes[change.key]) {
      keys[change.key] = { at: Math.max(now.at, e.at), dirtySince: now.dirtySince };
      continue;
    }
    const rule = flagRule(change.key);
    if (rule) {
      // Another device's memory arrived with ours: keep both. What the account holds is only the clean state when it already contains ours.
      const merged = rule.merge(change.value as never, e.value as never);
      if (!rule.same(merged as never, change.value as never)) adopt[change.key] = merged;
      keys[change.key] = rule.same(merged as never, e.value as never) ? { at: e.at } : { at: e.at, dirtySince: sentTimes[change.key] ?? 0 };
      continue;
    }
    keys[change.key] = { at: e.at };
    if (!samePref(e.value, change.value)) adopt[change.key] = e.value;
  }
  return { adopt: adopt as Partial<Prefs>, meta: { ...meta, keys } };
}

/**
 * Would adopting these values replace something the dentist chose on this device (a value that is not the default)? Only then are the old
 * settings copied to `mirror.before` first, so nothing is lost silently. A fresh device with defaults has nothing to keep.
 */
export function adoptChangesSomething(local: LocalPrefs, adopt: Partial<Prefs>): boolean {
  // The "seen / dismissed" memories never replace anything (they only add), so they need no copy of the old settings.
  return (Object.keys(adopt) as PrefKey[]).some((k) => !isFlagPrefKey(k) && local[k] !== undefined && !samePref(local[k], PREF_DEFAULTS[k]) && !samePref(local[k], adopt[k]));
}

export type LogoPlan = 'none' | 'download' | 'upload' | 'delete-remote' | 'clear-local' | 'forget';

/**
 * The clinic logo is a file of its own, compared by its fingerprint.
 *  - changed or removed here, not sent yet: send it (or the removal);
 *  - the server has one this device has not seen: take it (the account wins on a new device);
 *  - the server has none, but this device had agreed on one: someone removed it, so remove it here too;
 *  - the server has none, this device never heard of one and holds one: seed it.
 */
export function planLogo(hasLocal: boolean, meta: MirrorMeta, server: PrefsLogo | null): LogoPlan {
  if (meta.logoDirty) return hasLocal ? 'upload' : 'delete-remote';
  if (server) return server.sha256 === meta.logoSha ? 'none' : 'download';
  if (meta.logoSha !== null) return hasLocal ? 'clear-local' : 'forget';
  return hasLocal ? 'upload' : 'none';
}
