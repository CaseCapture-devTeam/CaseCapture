import { celebrationsEnabled, prefersReducedMotion } from './celebrate';

/**
 * A tiny physical "tick" on phones that support it, for the same happy moments the confetti is for (a level reached, a gift, a medal).
 * It is off when the owner switched celebrations off, when the device asks for reduced motion, and on devices without a vibration motor
 * (desktops, iPhones). It never throws and never asks for anything.
 */
export type HapticKind = 'tick' | 'success';

const PATTERNS: Record<HapticKind, number | number[]> = { tick: 12, success: [14, 50, 24] };

/** Vibrate once; returns true when the device was asked to. */
export function haptic(kind: HapticKind = 'tick'): boolean {
  if (!celebrationsEnabled() || prefersReducedMotion()) return false;
  try {
    const vibrate = typeof navigator !== 'undefined' ? navigator.vibrate?.bind(navigator) : undefined;
    return vibrate ? vibrate(PATTERNS[kind]) : false;
  } catch {
    return false;
  }
}
