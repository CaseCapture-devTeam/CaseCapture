/**
 * The clock a flow decides with. A route passes the live clock (`() => number`), a test or a script a fixed time (`number`).
 */
export type Clock = number | (() => number);

/** The time a flow that may run several times (see `optimistic`) uses: one value per attempt, and one that never goes backwards. */
export interface RetryClock {
  /**
   * The time for the next attempt: the clock read again, but never earlier than 1 ms after the attempt before it. A request that starts again after
   * another request changed the data must decide at a LATER moment than the one it started at: that other request may have written rows (a
   * subscription that began, a case that was counted) stamped with its own, slightly later, clock, and a decision taken at an earlier moment cannot see them.
   */
  next(): number;
  /** The next attempt starts no earlier than `ms` (a renewal this request started begins then). */
  atLeast(ms: number): void;
}

export function retryClock(clock: Clock): RetryClock {
  let last: number | null = null;
  let floor = Number.NEGATIVE_INFINITY;
  return {
    next() {
      const read = typeof clock === 'function' ? clock() : clock;
      const now = Math.max(read, floor, last === null ? Number.NEGATIVE_INFINITY : last + 1);
      last = now;
      return now;
    },
    atLeast(ms) {
      floor = Math.max(floor, ms);
    },
  };
}
