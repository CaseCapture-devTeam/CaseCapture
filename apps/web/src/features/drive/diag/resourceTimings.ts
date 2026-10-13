/**
 * What the browser itself says about our requests, for the "Sync details" screen: how long a request waited BEFORE it was sent (a queue, a service worker that had to
 * wake up, a new connection that had to be made: DNS, connect, TLS) and how long it then waited for the answer. The browser reports this through "Resource Timing":
 * for our own server (same origin) the whole breakdown, for Google's addresses usually only the totals (then `beforeMs` is null).
 *
 * Only numbers are kept: whether the request was ours or Google's, when it started and ended, and the parts. Never the address, the query or a name. The last 300 are
 * kept in memory (a ring); an entry appears a moment AFTER its request ended, so a report asks for them late (see `Recorder.refresh`).
 */

export interface NetTiming {
  /** Our own server (true) or Google (false). */
  ours: boolean;
  start: number;
  end: number;
  /** From the start of the request to the moment it left (queue + service worker + DNS + connect + TLS); null when the browser does not say. */
  beforeMs: number | null;
  /** Of that, DNS + connect + TLS (a new connection); null when not given or none was made. */
  connectMs: number | null;
  /** Of that, the service worker waking up in front of the request; null when none. */
  workerMs: number | null;
  /** From the request leaving to the first byte of the answer; null when not given. */
  answerMs: number | null;
}

const MAX = 300;
const ring: NetTiming[] = [];
let observer: PerformanceObserver | null = null;

const positive = (n: number): number | null => (Number.isFinite(n) && n > 0 ? n : null);

/** Turns one browser entry into our numbers; null for a request that is not ours or Google's. */
export function timingOfEntry(e: PerformanceResourceTiming, origin: string): NetTiming | null {
  let url: URL;
  try {
    url = new URL(e.name);
  } catch {
    return null;
  }
  const ours = url.origin === origin && url.pathname.startsWith('/v1/');
  const google = url.hostname === 'googleapis.com' || url.hostname.endsWith('.googleapis.com') || url.hostname === 'accounts.google.com';
  if (!ours && !google) return null;
  const detailed = e.requestStart > 0;
  const connect = positive(e.connectEnd - e.domainLookupStart);
  return {
    ours,
    start: e.startTime,
    end: e.responseEnd > 0 ? e.responseEnd : e.startTime + e.duration,
    beforeMs: detailed ? Math.max(0, e.requestStart - e.startTime) : null,
    connectMs: detailed ? connect : null,
    workerMs: e.workerStart > 0 && e.fetchStart >= e.workerStart ? positive(e.fetchStart - e.workerStart) : null,
    answerMs: detailed && e.responseStart > 0 ? Math.max(0, e.responseStart - e.requestStart) : null,
  };
}

export function addTiming(t: NetTiming): void {
  ring.push(t);
  if (ring.length > MAX) ring.splice(0, ring.length - MAX);
}
export function resetTimings(): void {
  ring.length = 0;
}

/** Starts listening (once). Safe where the browser has no Resource Timing. */
export function startResourceTimings(): void {
  if (observer || typeof PerformanceObserver === 'undefined' || typeof location === 'undefined') return;
  try {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const t = timingOfEntry(entry as PerformanceResourceTiming, location.origin);
        if (t) addTiming(t);
      }
    });
    observer.observe({ type: 'resource', buffered: true });
  } catch {
    observer = null;
  }
}

/** The requests that touch [from, to]. */
export function timingsBetween(from: number, to: number): NetTiming[] {
  return ring.filter((t) => t.end >= from && t.start <= to);
}

/** Total length of the union of [a, b] intervals clipped to [from, to]. Intervals may overlap: overlap is counted once. */
export function unionMs(intervals: readonly (readonly [number, number])[], from: number, to: number): number {
  const clipped = intervals
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curA = 0;
  let curB = 0;
  let open = false;
  for (const [a, b] of clipped) {
    if (!open) {
      curA = a;
      curB = b;
      open = true;
    } else if (a <= curB) curB = Math.max(curB, b);
    else {
      total += curB - curA;
      curA = a;
      curB = b;
    }
  }
  if (open) total += curB - curA;
  return total;
}
