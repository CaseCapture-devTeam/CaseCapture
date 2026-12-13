import { create } from 'zustand';
import type { PulseResponse } from '@casecapture/shared';

/**
 * The last answer of the pulse. `casesElsewhere` is the number the "N cases on your other devices" line reads; `at` is when (ms) the answer
 * arrived on this device. Everything is null until the first answer after sign-in.
 */
interface PulseState {
  last: PulseResponse | null;
  casesElsewhere: number | null;
  at: number | null;
}

export const usePulse = create<PulseState>(() => ({ last: null, casesElsewhere: null, at: null }));

export const resetPulse = (): void => usePulse.setState({ last: null, casesElsewhere: null, at: null });
