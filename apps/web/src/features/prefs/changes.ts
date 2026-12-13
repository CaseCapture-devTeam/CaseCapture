import type { PrefKey } from '@casecapture/shared';

/**
 * A leaf that lets a store say "the dentist changed this account preference" without importing the sync engine (which itself imports the
 * stores). The engine registers itself here when it loads; with no engine the call does nothing.
 */
let handler: ((key: PrefKey) => void) | null = null;

export function setPrefChangeHandler(fn: ((key: PrefKey) => void) | null): void {
  handler = fn;
}

export function emitPrefChange(key: PrefKey): void {
  handler?.(key);
}
