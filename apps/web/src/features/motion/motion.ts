import { useMemo, useSyncExternalStore } from 'react';
import { PREF_MOTION_SETTINGS, type PrefMotionMode } from '@casecapture/shared';
import { emitPrefChange } from '@/features/prefs/changes';

/**
 * ONE motion policy for the whole app (so a phone that says "less motion" never again turns the app into a set of still pictures).
 *
 *   setting  what the dentist (or a visitor's default) chose:  auto | full | gentle | off      (auto = follow the phone)
 *   mode     what the app does:                                full | gentle | off
 *
 *   full    everything moves as designed.
 *   gentle  everything keeps MOVING, softer and about 1.6 times slower: crossfades and small rises, no big zoom, no long slides, no parallax. This is what
 *           "auto" gives on a phone that asks for reduced motion (many phones switch that on by themselves, e.g. in battery saver).
 *   off     nothing moves: the still versions. Only when the person chose Off in Settings, Motion.
 *
 * Whoever animates something reads it here (`useMotionMode()` in a component, `getMotionMode()` in plain code) and never asks the phone itself
 * (`prefers-reduced-motion`, `useReducedMotion` of the animation library): the phone's answer is only the input of `auto`. The mode is also written on
 * `<html data-motion="...">`, which is what the style sheet reads (index.css). Signed-out pages never see a setting, so they always run on `auto`.
 */

export const MOTION_SETTINGS = PREF_MOTION_SETTINGS;
export type MotionSetting = (typeof MOTION_SETTINGS)[number];
export type MotionMode = PrefMotionMode;

/** Gentle motion lasts this many times as long. */
export const GENTLE_SLOWER = 1.6;
/** Gentle motion never slides further than this (px). */
export const GENTLE_MAX_SLIDE_PX = 12;
/** Gentle motion never zooms more than this much (1 +/- this). */
export const GENTLE_MAX_ZOOM = 0.04;

export const MOTION_KEY = 'cc.motion';
export const MOTION_AT_KEY = 'cc.motionAt';

export const isMotionSetting = (v: unknown): v is MotionSetting => typeof v === 'string' && (MOTION_SETTINGS as readonly string[]).includes(v);

/** True when the phone / computer asks for less motion. Without matchMedia (old browsers, tests) it counts as "no preference". */
export function osAsksForLess(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !!window.matchMedia('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

/** The mode a setting gives. `auto` is `gentle` when the device asks for less motion, else `full`. */
export function resolveMotion(setting: MotionSetting, osReduces: boolean): MotionMode {
  if (setting === 'auto') return osReduces ? 'gentle' : 'full';
  return setting;
}

function readStored(): MotionSetting {
  try {
    const v = localStorage.getItem(MOTION_KEY);
    return isMotionSetting(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

let setting: MotionSetting = readStored();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/** What the dentist chose (`auto` until they choose). */
export const getMotionSetting = (): MotionSetting => setting;

/**
 * False while nobody is signed in: the public pages (home, a shared case, a patient page, the portfolio, How it works) never see a saved choice, they run on
 * `auto` (which is gentle on a phone that asks for less motion). Stays true while the app is still starting, so a signed-in dentist sees no flash.
 */
let accountActive = true;
export function setMotionAccountActive(active: boolean): void {
  if (accountActive === active) return;
  accountActive = active;
  applyMotion();
  notify();
}

/**
 * Development only (never in a built app): `?motion=off|gentle|full` in the address forces a mode for this page load, so a screenshot or a recording of any of them can
 * be made without signing in (public pages always run on Auto otherwise).
 */
let forced: MotionMode | null = null;

/** The mode right now, worked out fresh (the device's answer can change while the app is open). */
export const getMotionMode = (): MotionMode => forced ?? resolveMotion(accountActive ? setting : 'auto', osAsksForLess());

/** When (ms) the dentist last chose a setting on this device. Missing = never chose here: such a device takes the account's. */
export function motionChosenAt(): number | null {
  try {
    const n = Number(localStorage.getItem(MOTION_AT_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Write the mode on the page, for the style sheet. */
export function applyMotion(): void {
  const mode = getMotionMode();
  for (const fn of appliers) fn(mode);
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-motion', mode);
}

/**
 * Something that must follow the mode but lives next to a big library (the animation library, see `framer.ts`) registers here, so this file stays tiny: the home page
 * loads it, and must not load the animation library with it. The function is called now and on every change.
 */
const appliers = new Set<(mode: MotionMode) => void>();
export function onMotionApply(fn: (mode: MotionMode) => void): void {
  appliers.add(fn);
  fn(getMotionMode());
}

/**
 * Choose a setting. `fromAccount`: it came from the dentist's account, not from a choice made here (no change time is stamped, nothing is sent back).
 */
export function setMotionSetting(next: MotionSetting, opts: { fromAccount?: boolean } = {}): void {
  if (!isMotionSetting(next)) return;
  setting = next;
  try {
    localStorage.setItem(MOTION_KEY, next);
    if (!opts.fromAccount) localStorage.setItem(MOTION_AT_KEY, String(Date.now()));
  } catch {
    /* private window, blocked storage: the choice still counts until the page closes */
  }
  applyMotion();
  notify();
  if (!opts.fromAccount) emitPrefChange('motionMode');
}

export function subscribeMotion(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let started = false;
/** Once, at start: write the mode on the page and follow the device and the other tabs. Safe to call again. */
export function initMotion(): void {
  if (typeof window === 'undefined') return;
  setting = readStored();
  forced = null;
  if (import.meta.env.DEV) {
    const asked = new URLSearchParams(window.location.search).get('motion');
    if (asked === 'full' || asked === 'gentle' || asked === 'off') forced = asked;
  }
  applyMotion();
  if (started) return;
  started = true;
  try {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const on = () => {
      applyMotion();
      notify();
    };
    if (mq?.addEventListener) mq.addEventListener('change', on);
    else mq?.addListener?.(on);
  } catch {
    /* no matchMedia */
  }
  // another tab changed the setting
  window.addEventListener('storage', (e) => {
    if (e.key !== MOTION_KEY) return;
    setting = readStored();
    applyMotion();
    notify();
  });
}

/** How long, how far and how big a movement may be in a mode. Pure, so the rules can be tested without a component. */
export interface MotionRules {
  mode: MotionMode;
  /** Nothing moves. */
  off: boolean;
  /** Everything moves, softer and slower. */
  gentle: boolean;
  full: boolean;
  /** How many times longer than designed things last (1, 1.6, or 0 when off). */
  factor: number;
  /** A duration in seconds: as designed, 1.6 times longer when gentle, 0 when off. */
  d: (seconds: number) => number;
  /** A duration in milliseconds, the same way. */
  ms: (milliseconds: number) => number;
  /** A slide distance in px: as designed, at most 12 px when gentle, 0 when off. */
  y: (px: number) => number;
  /** A scale: as designed, within 1 +/- 0.04 when gentle, 1 when off. */
  s: (scale: number) => number;
}

export function motionRules(mode: MotionMode): MotionRules {
  const off = mode === 'off';
  const gentle = mode === 'gentle';
  const factor = off ? 0 : gentle ? GENTLE_SLOWER : 1;
  return {
    mode,
    off,
    gentle,
    full: mode === 'full',
    factor,
    d: (seconds) => seconds * factor,
    ms: (milliseconds) => milliseconds * factor,
    y: (px) => (off ? 0 : gentle ? Math.sign(px) * Math.min(Math.abs(px), GENTLE_MAX_SLIDE_PX) : px),
    s: (scale) => (off ? 1 : gentle ? Math.min(1 + GENTLE_MAX_ZOOM, Math.max(1 - GENTLE_MAX_ZOOM, scale)) : scale),
  };
}

const subscribe = (fn: () => void): (() => void) => {
  const stop = subscribeMotion(fn);
  let mq: MediaQueryList | undefined;
  try {
    mq = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
    if (mq?.addEventListener) mq.addEventListener('change', fn);
  } catch {
    /* no matchMedia */
  }
  return () => {
    stop();
    try {
      mq?.removeEventListener?.('change', fn);
    } catch {
      /* ignore */
    }
  };
};

/** The motion mode as a component needs it, and it re-renders when the setting or the device's answer changes. */
export function useMotionMode(): MotionRules {
  const mode = useSyncExternalStore(subscribe, getMotionMode, () => 'full' as MotionMode);
  return useMemo(() => motionRules(mode), [mode]);
}

/** The setting for the Settings screen (and a re-render when it changes). */
export function useMotionSetting(): [MotionSetting, (next: MotionSetting) => void] {
  const value = useSyncExternalStore(subscribeMotion, getMotionSetting, () => 'auto' as MotionSetting);
  return [value, setMotionSetting];
}

/** `smooth` or `auto` for `scrollIntoView` / `scrollTo`: a scroll that glides is movement too, so it is plain only when Off. */
export const scrollBehavior = (): ScrollBehavior => (getMotionMode() === 'off' ? 'auto' : 'smooth');
