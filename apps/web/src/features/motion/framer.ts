import { MotionGlobalConfig } from 'motion/react';
import { onMotionApply } from './motion';

let bound = false;
/**
 * Motion = Off: every animation of the animation library jumps straight to its end (the drawings of "How it works" stand finished, nothing slides or fades).
 * Gentle and Full leave the library alone (each component picks its own softer variant with `useMotionMode()`). Safe to call again; call it from any module
 * that uses the library (the app shell, the story's drawings).
 */
export function bindFramerMotion(): void {
  if (bound) return;
  bound = true;
  onMotionApply((mode) => {
    MotionGlobalConfig.skipAnimations = mode === 'off';
  });
}
