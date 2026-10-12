import type { PulsePartName } from '@casecapture/shared';
import type { LineNamespaceLike } from '../services/live.js';

/** What the fake line recorded for one nudge: who it went to and the raw text that was sent (so a test can look at every byte of it). */
export interface RecordedNudge {
  userId: string;
  body: string;
  part: PulsePartName;
  at: number;
}

/** What the fake line recorded for one removal signal: the raw text that was sent to the object. */
export interface RecordedSignal {
  userId: string;
  body: string;
}

export interface RecordedConnect {
  userId: string;
  headers: Record<string, string>;
}

/** A fake Durable Object namespace for tests: nothing runs, every call is recorded. */
export function fakeLine(options: { failNudges?: boolean; delivered?: number; failSignals?: boolean } = {}) {
  const nudges: RecordedNudge[] = [];
  const connects: RecordedConnect[] = [];
  const signals: RecordedSignal[] = [];
  const tasks: Promise<unknown>[] = [];
  const namespace: LineNamespaceLike = {
    idFromName: (name) => name,
    get: (id) => ({
      async fetch(input, init) {
        const url = typeof input === 'string' ? input : input.url;
        const userId = String(id);
        if (url.endsWith('/nudge')) {
          if (options.failNudges) throw new Error('the line is down');
          const body = String(init?.body ?? '');
          const parsed = JSON.parse(body) as { part: PulsePartName; at: number };
          nudges.push({ userId, body, part: parsed.part, at: parsed.at });
          return new Response(JSON.stringify({ sent: 0 }));
        }
        if (url.endsWith('/signal')) {
          if (options.failSignals) throw new Error('the line is down');
          signals.push({ userId, body: String(init?.body ?? '') });
          return new Response(JSON.stringify({ ok: true, delivered: options.delivered ?? 0 }));
        }
        if (url.endsWith('/connect')) {
          const headers: Record<string, string> = {};
          new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
          connects.push({ userId, headers });
          return new Response('connected', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    }),
  };
  return {
    namespace,
    nudges,
    connects,
    signals,
    /** Give this to the test context as `defer`: it remembers the tasks so `settle` can wait for them. */
    defer: (task: Promise<unknown>) => void tasks.push(task),
    settle: async () => void (await Promise.all(tasks)),
    /** The parts nudged to one account, in order. */
    partsFor: (userId: string) => nudges.filter((n) => n.userId === userId).map((n) => n.part),
    clear: () => {
      nudges.length = 0;
      connects.length = 0;
      signals.length = 0;
    },
  };
}
