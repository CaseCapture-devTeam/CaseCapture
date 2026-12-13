/** Helpers for component tests of anything that moves. Never imported by app code. */
import { setMotionSetting, type MotionSetting } from './motion';

/** Choose the Motion setting for a test (`off` = nothing moves, `auto` = follow the phone). Does not touch the account. */
export function chooseMotion(setting: MotionSetting): void {
  setMotionSetting(setting, { fromAccount: true });
}

/** A `matchMedia` that says whether the phone asks for less motion (only that); every other query is false. */
export function osReducedMotionMedia(reduce: boolean): typeof window.matchMedia {
  return ((query: string) => ({
    matches: reduce && /prefers-reduced-motion/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
