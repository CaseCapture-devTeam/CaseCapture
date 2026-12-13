import { create } from 'zustand';
import { PREFS_CHANGES_MAX, prefValueSchema, type PrefKey, type Prefs, type PrefsAnswer, type PrefsChange, type PrefsLogo } from '@casecapture/shared';
import i18n, { langChosenAt, setLang, type Lang } from '@/i18n';
import { kvGet, kvSet } from '@/storage/db';
import { themeChosenAt, useSettings, useTheme, type AppSettings } from '@/app/stores';
import { postAccount } from '@/app/crossTab';
import { getMotionSetting, motionChosenAt, setMotionSetting } from '@/features/motion/motion';
import { isApiError } from '@/features/auth/api';
import { prefsApi } from './api';
import { setPrefChangeHandler } from './changes';
import { KV_PREF_KEYS, readKvPref, writeKvPref } from './kvPref';
import { FLAG_PREF_KEYS, flagRule, type FlagPrefKey } from './flagRules';
import { readAllFlags, readFlag, watchFlagWrites, writeFlag } from './flags';
import { blobSha256, blobToDataUrl, logoForUpload } from './logo';
import {
  adoptChangesSomething,
  changesToPush,
  dirtyTimes,
  emptyMeta,
  HANDLED_PREF_KEYS,
  hasDirty,
  markDirty,
  markLogoDirty,
  planLogo,
  planPull,
  samePref,
  settle,
  type LocalPrefs,
  type MirrorMeta,
} from './merge';

/**
 * Keeps the dentist's preferences the same on every device they sign in on (see `merge.ts` for the rules and `apps/api/src/services/prefs.ts`
 * for the server side). Only account-level choices travel (name, clinic, logo, default specialty and formats, language, theme, tooth numbering ...),
 * never a case, a photo or a patient note.
 *
 * One engine per signed-in dentist: `startPrefs` at sign-in (after the settings are loaded), `stopPrefs` when leaving. It looks at the server
 * at start, when the internet comes back, when the app returns to the front or gets the focus (at most every 15 seconds) and when the pulse says
 * the account's preferences changed (`pullNow`), sends a change about 1.5 s after the dentist stops typing, and keeps a change that could not be
 * sent until the next chance. It never throws.
 */

export const META_KEY = 'mirror.meta';
export const BEFORE_KEY = 'mirror.before';
export const PUSH_DEBOUNCE_MS = 1500;
export const FIRST_PULL_CAP_MS = 4000;
/** Coming back to the app (shown, focused, restored) looks at the server at most this often. Short, because a change made on another device should be there when you glance back. */
export const FOREGROUND_MIN_MS = 15 * 1000;

/**
 * True once the first look at the server after sign-in is over (it worked, it failed, or the ~4-second wait ran out). A screen that must not
 * decide something from a value the account may still be about to bring (a first-run question, for example) waits for this.
 */
export const usePrefsSettled = create<{ settled: boolean }>(() => ({ settled: false }));

/** The settings-store fields that travel as a plain preference. */
const SETTINGS_PREF_KEYS = ['doctor', 'clinic', 'clinicWhatsApp', 'defaultSpecialty', 'defaultFormats', 'recentSpecialties', 'onboarded', 'driveSaveExports', 'driveExportFormats', 'showMadeWith', 'teamEmails', 'notifySound', 'issueReports', 'sorterShare', 'patientReminders', 'driveSyncMode'] as const satisfies readonly (keyof AppSettings & PrefKey)[];
type SettingsPrefKey = (typeof SETTINGS_PREF_KEYS)[number];
const isSettingsPrefKey = (k: string): k is SettingsPrefKey => (SETTINGS_PREF_KEYS as readonly string[]).includes(k);

type Patch = (p: Partial<AppSettings>) => void;
interface Wrapped extends Patch {
  __original?: Patch;
}

interface Running {
  gen: number;
  userId: string;
  meta: MirrorMeta;
  originalPatch: Patch;
  timer: ReturnType<typeof setTimeout> | null;
  lastPullAt: number;
  chain: Promise<unknown>;
  /** What the account is known to hold for each "seen / dismissed" memory (from the last answer): a write that changes nothing against it is not a change. */
  known: Partial<Prefs>;
  cleanup: () => void;
}

let gen = 0;
let running: Running | null = null;
/** More than 0 while a value from the server (or from another tab) is being put into the app: whatever that changes is not a change by the dentist (no echo back). */
let applyingDepth = 0;
const isApplying = () => applyingDepth > 0;

/** Run `fn` as "not a change by the dentist". */
function quietly<T>(fn: () => T): T {
  applyingDepth++;
  try {
    return fn();
  } finally {
    applyingDepth = Math.max(0, applyingDepth - 1);
  }
}
async function quietlyAsync<T>(fn: () => T | Promise<T>): Promise<T> {
  applyingDepth++;
  try {
    return await fn();
  } finally {
    applyingDepth = Math.max(0, applyingDepth - 1);
  }
}

/** For the code that follows another tab's change (a language switch, the settings read again): whatever it changes is not sent to the account from here. */
export const withoutEcho = quietlyAsync;

type AnswerListener = (answer: PrefsAnswer) => void;
const answerListeners = new Set<AnswerListener>();
/** Be told about every answer of the server to a look at the preferences (the library sync reads the library's fingerprint from it). */
export function onPrefsAnswer(fn: AnswerListener): () => void {
  answerListeners.add(fn);
  return () => answerListeners.delete(fn);
}

const now = () => Date.now();
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

function persist(r: Running) {
  void kvSet(META_KEY, r.meta).catch(() => undefined);
}

function setMeta(r: Running, meta: MirrorMeta) {
  r.meta = meta;
  persist(r);
}

/** What this device holds for every preference. A language, theme, tooth numbering or profile-prompt time the dentist never chose here is left out. */
async function readLocal(): Promise<{ local: LocalPrefs; localAt: Partial<Record<PrefKey, number>> }> {
  const s = useSettings.getState();
  const local: LocalPrefs = {
    doctor: s.doctor,
    clinic: s.clinic,
    clinicWhatsApp: s.clinicWhatsApp,
    defaultSpecialty: s.defaultSpecialty,
    defaultFormats: s.defaultFormats,
    recentSpecialties: s.recentSpecialties,
    onboarded: s.onboarded,
    driveSaveExports: s.driveSaveExports,
    driveExportFormats: s.driveExportFormats,
    showMadeWith: s.showMadeWith,
    teamEmails: s.teamEmails,
    notifySound: s.notifySound,
    issueReports: s.issueReports,
    sorterShare: s.sorterShare,
    patientReminders: s.patientReminders,
    driveSyncMode: s.driveSyncMode,
  };
  const localAt: Partial<Record<PrefKey, number>> = {};
  const chosenAt = langChosenAt();
  if (chosenAt !== null) {
    local.lang = i18n.language === 'ar' ? 'ar' : 'en';
    localAt.lang = chosenAt;
  }
  const themeAt = themeChosenAt();
  if (themeAt !== null) {
    local.theme = useTheme.getState().mode;
    localAt.theme = themeAt;
  }
  const motionAt = motionChosenAt();
  if (motionAt !== null) {
    local.motionMode = getMotionSetting();
    localAt.motionMode = motionAt;
  }
  for (const key of KV_PREF_KEYS) {
    const value = await readKvPref(key);
    if (value !== undefined) (local as Record<string, unknown>)[key] = value;
  }
  Object.assign(local, await readAllFlags());
  return { local, localAt };
}

/** The very first time a server value replaces something the dentist chose here: keep a copy of what this device had (once, never overwritten). */
async function saveBeforeOnce(local: LocalPrefs) {
  const existing = await kvGet<unknown>(BEFORE_KEY, null).catch(() => null);
  if (existing) return;
  const s = useSettings.getState();
  const settings = Object.fromEntries(
    Object.entries(s).filter(([k, v]) => typeof v !== 'function' && k !== 'loaded'),
  ) as Partial<AppSettings>;
  await kvSet(BEFORE_KEY, { savedAt: now(), settings, lang: local.lang ?? null, theme: local.theme ?? null, motionMode: local.motionMode ?? null, toothNumbering: local.toothNumbering ?? null, profilePromptAt: local.profilePromptAt ?? null, teamTour: local.teamTour ?? null }).catch(() => undefined);
}

/** Put values from the server into the app. Never marks anything as changed by the dentist. */
async function applyAdopt(r: Running, local: LocalPrefs, adopt: Partial<Prefs>): Promise<void> {
  const keys = Object.keys(adopt) as PrefKey[];
  if (keys.length === 0) return;
  if (adoptChangesSomething(local, adopt)) await saveBeforeOnce(local);
  if (running !== r) return;
  await quietlyAsync(async () => {
    const patch: Record<string, unknown> = {};
    for (const k of keys) {
      // Never trust the network blindly: a value that does not fit its key is ignored.
      if (!prefValueSchema(k).safeParse(adopt[k]).success) continue;
      if (isSettingsPrefKey(k)) patch[k] = adopt[k];
    }
    if (Object.keys(patch).length > 0) r.originalPatch(patch as Partial<AppSettings>);
    if (adopt.lang && prefValueSchema('lang').safeParse(adopt.lang).success && adopt.lang !== i18n.language) setLang(adopt.lang as Lang, { fromAccount: true });
    if (adopt.theme && prefValueSchema('theme').safeParse(adopt.theme).success && adopt.theme !== useTheme.getState().mode) useTheme.getState().setMode(adopt.theme, { fromAccount: true });
    if (adopt.motionMode && prefValueSchema('motionMode').safeParse(adopt.motionMode).success && adopt.motionMode !== getMotionSetting()) setMotionSetting(adopt.motionMode, { fromAccount: true });
    for (const k of KV_PREF_KEYS) {
      const value = adopt[k];
      if (value !== undefined && prefValueSchema(k).safeParse(value).success) await writeKvPref(k, value as never);
    }
    // The "seen / dismissed" memories are merged into what the device holds (they only ever add).
    for (const k of FLAG_PREF_KEYS) {
      const value = adopt[k];
      if (value !== undefined && prefValueSchema(k).safeParse(value).success) await writeFlag(k, value as never);
    }
  });
}

/** Remember what the account holds for the memories in an answer. */
function noteKnown(r: Running, prefs: PrefsAnswer['prefs']) {
  for (const key of FLAG_PREF_KEYS) {
    const entry = prefs[key] as { value: unknown } | undefined;
    if (entry) (r.known as Record<string, unknown>)[key] = entry.value;
  }
}

/**
 * Send every changed key, at most {@link PREFS_CHANGES_MAX} per request (a device with many memories to seed needs more than one). The server's answer
 * says which values count; a key another device changed later is taken over (a "seen / dismissed" memory is merged instead, see `settle`).
 */
async function pushPrefs(r: Running): Promise<void> {
  if (!hasDirty(r.meta)) return;
  const { local } = await readLocal();
  const changes = changesToPush(r.meta, local, now());
  if (changes.length === 0) return;
  const times = dirtyTimes(r.meta, changes);
  const adoptAll: Partial<Prefs> = {};
  for (let i = 0; i < changes.length; i += PREFS_CHANGES_MAX) {
    const chunk: PrefsChange[] = changes.slice(i, i + PREFS_CHANGES_MAX);
    const answer = await prefsApi.put(chunk);
    if (running !== r) return;
    noteKnown(r, answer.prefs);
    const settled = settle(r.meta, chunk, times, answer.prefs);
    setMeta(r, settled.meta);
    Object.assign(adoptAll, settled.adopt);
  }
  await applyAdopt(r, local, adoptAll);
}

/** The clinic logo, by fingerprint (see `planLogo`). */
async function syncLogo(r: Running, server: PrefsLogo | null): Promise<void> {
  const logo = () => useSettings.getState().logoDataUrl;
  const plan = planLogo(!!logo(), r.meta, server);
  if (plan === 'none') return;
  if (plan === 'forget') {
    setMeta(r, { ...r.meta, logoSha: null });
    return;
  }
  if (plan === 'clear-local') {
    quietly(() => r.originalPatch({ logoDataUrl: null }));
    setMeta(r, { ...r.meta, logoSha: null });
    return;
  }
  if (plan === 'delete-remote') {
    const since = r.meta.logoDirty?.since;
    await prefsApi.deleteLogo();
    if (running !== r) return;
    setMeta(r, { ...r.meta, logoSha: null, logoDirty: r.meta.logoDirty?.since === since ? undefined : r.meta.logoDirty });
    return;
  }
  if (plan === 'download') {
    const blob = await prefsApi.getLogo();
    const dataUrl = await blobToDataUrl(blob);
    if (running !== r) return;
    if (logo()) await saveBeforeOnce((await readLocal()).local);
    quietly(() => r.originalPatch({ logoDataUrl: dataUrl }));
    setMeta(r, { ...r.meta, logoSha: server!.sha256, logoDirty: undefined });
    return;
  }
  // upload
  const dataUrl = logo();
  if (!dataUrl) return;
  const since = r.meta.logoDirty?.since;
  let sent = await logoForUpload(dataUrl);
  let answer: PrefsLogo | null = null;
  if (sent) {
    try {
      answer = await prefsApi.putLogo(sent);
    } catch (e) {
      // The server refused this picture (for example too many pixels): draw it again smaller, once.
      if (!isApiError(e) || e.status !== 422) throw e;
      sent = await logoForUpload(dataUrl, undefined, true);
      answer = sent ? await prefsApi.putLogo(sent).catch(() => null) : null;
    }
  }
  if (running !== r) return;
  if (!sent || !answer) {
    // A picture that cannot be sent at all: stop trying (it stays on this device).
    setMeta(r, { ...r.meta, logoDirty: r.meta.logoDirty?.since === since ? undefined : r.meta.logoDirty });
    return;
  }
  const mine = await blobSha256(sent);
  const changedAgain = r.meta.logoDirty !== undefined && r.meta.logoDirty.since !== since;
  if (mine !== null && mine !== answer.sha256 && !changedAgain) {
    // Another device's logo was newer: take it.
    setMeta(r, { ...r.meta, logoSha: null, logoDirty: undefined });
    await syncLogo(r, answer);
    return;
  }
  setMeta(r, { ...r.meta, logoSha: answer.sha256, logoDirty: changedAgain ? r.meta.logoDirty : undefined });
}

/** One look at the server: take what is newer, seed what the account lacks, send what changed here. */
async function pull(r: Running): Promise<void> {
  if (!isOnline()) return;
  const answer = await prefsApi.get();
  if (running !== r) return;
  r.lastPullAt = now();
  noteKnown(r, answer.prefs);
  for (const fn of [...answerListeners]) {
    try {
      fn(answer);
    } catch {
      /* a listener must never stop the preferences */
    }
  }
  const { local, localAt } = await readLocal();
  const plan = planPull(local, r.meta, answer.prefs, now(), localAt);
  setMeta(r, plan.meta);
  await applyAdopt(r, local, plan.adopt);
  if (running !== r) return;
  await pushPrefs(r);
  if (running !== r) return;
  await syncLogo(r, answer.logo);
}

/** Send only (no look at the server). */
async function flush(r: Running): Promise<void> {
  if (!isOnline()) return;
  await pushPrefs(r);
  if (running !== r) return;
  if (r.meta.logoDirty) await syncLogo(r, null);
}

/** Run the steps one after another (a change made while a pull runs waits for it). Never rejects. */
function enqueue(r: Running, step: (r: Running) => Promise<void>): Promise<void> {
  const next = r.chain.then(async () => {
    if (running !== r) return;
    const before = JSON.stringify(r.meta);
    try {
      await step(r);
      // The notes about what was agreed with the account changed: the other tabs of this browser must not keep (and later save) the old ones.
      if (running === r && JSON.stringify(r.meta) !== before) postAccount('settings');
    } catch (e) {
      // Offline, server asleep, signed out: the dirty marks stay, the next chance tries again.
      if (!isApiError(e) || e.code !== 'offline') console.warn('Could not sync the preferences', e instanceof Error ? e.message : e);
    }
  });
  r.chain = next;
  return next;
}

function schedulePush(r: Running) {
  if (r.timer) clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    r.timer = null;
    void enqueue(r, flush);
  }, PUSH_DEBOUNCE_MS);
}

function noteChange(r: Running, key: PrefKey) {
  setMeta(r, markDirty(r.meta, key, now()));
  schedulePush(r);
}

/** A "seen / dismissed" row was written by a screen: it is a change to send, unless it adds nothing to what the account is known to hold. */
async function noteFlagWrite(r: Running, key: FlagPrefKey): Promise<void> {
  if (running !== r) return;
  const value = await readFlag(key);
  if (running !== r || value === undefined) return;
  const rule = flagRule(key);
  const known = r.known[key];
  if (known !== undefined && (rule ? rule.same(value as never, known as never) : Object.is(value, known))) return;
  // The account already holds all of this (the write only repeated what a pull brought in): nothing to send.
  if (known !== undefined && rule && rule.same(rule.merge(value as never, known as never), known as never)) return;
  noteChange(r, key);
}

/** The dentist changed a preference that is not kept in the settings store (tooth numbering). Safe to call at any time. */
export function notePrefChange(key: PrefKey): void {
  if (!running || isApplying()) return;
  if (!(HANDLED_PREF_KEYS as readonly string[]).includes(key)) return;
  noteChange(running, key);
}

/** Wrap `patch` of the settings store: whatever the dentist saves through it and that is a preference gets noted. `load()` never goes through it. */
function wrapPatch(r: Running): () => void {
  const current = useSettings.getState().patch as Wrapped;
  const original = current.__original ?? current;
  r.originalPatch = original;
  const wrapped: Wrapped = (p) => {
    const before = useSettings.getState();
    original(p);
    if (isApplying() || running !== r || !before.loaded) return;
    for (const key of Object.keys(p) as (keyof AppSettings)[]) {
      if (key === 'logoDataUrl') {
        if (before.logoDataUrl !== p.logoDataUrl) {
          setMeta(r, markLogoDirty(r.meta, now()));
          schedulePush(r);
        }
      } else if (isSettingsPrefKey(key) && !samePref(before[key], p[key])) {
        noteChange(r, key);
      }
    }
  };
  wrapped.__original = original;
  useSettings.setState({ patch: wrapped });
  return () => {
    if (useSettings.getState().patch === wrapped) useSettings.setState({ patch: original });
  };
}

/** Pull (at most every 15 seconds) when the app comes back to the front or gets the focus; a change that is still waiting is sent either way. */
function onForeground(r: Running) {
  if (now() - r.lastPullAt >= FOREGROUND_MIN_MS) void enqueue(r, pull);
  else if (hasDirty(r.meta) || r.meta.logoDirty) void enqueue(r, flush);
}

/**
 * Start for the signed-in dentist. Resolves once the first look at the server is done, or after about 4 seconds (it then goes on in the
 * background and applies the account's values when they arrive). Never rejects.
 */
export async function startPrefs(userId: string): Promise<void> {
  stopPrefs();
  const g = ++gen;
  usePrefsSettled.setState({ settled: false });
  try {
    const stored = await kvGet<MirrorMeta | null>(META_KEY, null).catch(() => null);
    if (g !== gen) return;
    const meta: MirrorMeta = stored && typeof stored === 'object' && stored.keys ? { ...emptyMeta(), ...stored } : emptyMeta();
    const r: Running = { gen: g, userId, meta, originalPatch: useSettings.getState().patch, timer: null, lastPullAt: 0, chain: Promise.resolve(), known: {}, cleanup: () => undefined };
    running = r;
    const unwrap = wrapPatch(r);

    const onVisible = () => {
      if (document.visibilityState === 'visible') onForeground(r);
    };
    const onPageShow = () => onForeground(r);
    const onFocus = () => onForeground(r);
    const onOnline = () => void enqueue(r, pull);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    // The language: a switch made here is a change (the stamp is written by `setLang`); a switch that came from the account is not.
    const onLang = () => {
      if (isApplying() || running !== r) return;
      // `setLang` stamped the choice an instant ago; a language set by the account carries no new stamp.
      const at = langChosenAt();
      if (at === null || now() - at > 3000) return;
      noteChange(r, 'lang');
    };
    i18n.on('languageChanged', onLang);
    // A card closed, a story watched ...: any screen writing one of the "seen / dismissed" rows is a change by the dentist (the engine's own writes are not).
    const stopWatching = watchFlagWrites((key) => {
      if (isApplying() || running !== r) return;
      setTimeout(() => void noteFlagWrite(r, key), 0);
    });
    r.cleanup = () => {
      unwrap();
      stopWatching();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      i18n.off('languageChanged', onLang);
      if (r.timer) clearTimeout(r.timer);
    };

    const first = enqueue(r, pull);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([first, new Promise<void>((resolve) => (timer = setTimeout(resolve, FIRST_PULL_CAP_MS)))]);
    if (timer) clearTimeout(timer);
  } catch (e) {
    console.warn('Preferences did not start', e);
  }
  if (g === gen) usePrefsSettled.setState({ settled: true });
}

/** Stop (sign-out, account switch). Anything still waiting stays marked in the device's notes for the next sign-in. */
export function stopPrefs(): void {
  gen++;
  const r = running;
  running = null;
  applyingDepth = 0;
  usePrefsSettled.setState({ settled: false });
  r?.cleanup();
}

/** Look at the server now (the pulse saw the account's preferences change). Resolves when that look is done; does nothing when the engine is not running. Never rejects. */
export function pullNow(): Promise<void> {
  return running ? enqueue(running, pull) : Promise.resolve();
}

/**
 * Another tab of this browser agreed something with the account: read this device's notes about it again, so this tab neither works from
 * (nor later saves over) an older copy. Runs in line with the other steps; does nothing when the engine is not running.
 */
export function reloadMirrorMeta(): Promise<void> {
  const r = running;
  if (!r) return Promise.resolve();
  const next = r.chain.then(async () => {
    if (running !== r) return;
    const stored = await kvGet<MirrorMeta | null>(META_KEY, null).catch(() => null);
    if (running !== r || !stored || typeof stored !== 'object' || !stored.keys) return;
    r.meta = { ...emptyMeta(), ...stored };
  });
  r.chain = next.catch(() => undefined);
  return r.chain as Promise<void>;
}

setPrefChangeHandler((key) => notePrefChange(key));

/** For tests: is the engine running, and for whom. */
export function prefsRunningFor(): string | null {
  return running?.userId ?? null;
}
