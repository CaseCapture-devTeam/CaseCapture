import { withTimeout } from './canvas';

/**
 * An engine that is loaded the first time it is needed (a lazy chunk, the WebAssembly engine and a model from our own address: several MB the first time) WITHOUT ever stalling the
 * dentist's photos for long:
 *  - a call waits at most `waitMs` for the engine; if it is not ready by then the answer is "not available" (null) and the photo is sorted by the colour rules instead;
 *  - the load keeps going in the background, so the next photo (or the next batch) finds the engine ready;
 *  - after a call gave up, the calls of the next 30 seconds do not wait at all (a batch of 20 photos must not wait 20 times);
 *  - a load that FAILED (blocked, no connection) is not tried again for a minute;
 *  - with `idleMs`, an engine nobody asked for in that long is let go (`close` frees its memory) and loads again on the next call: the sorter's WebAssembly engines hold tens of megabytes.
 */
export class LazyEngine<T> {
  private loading: Promise<T> | null = null;
  private ready: T | null = null;
  private failedAt = 0;
  private slowUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly open: () => Promise<T>,
    private readonly waitMs: number,
    private readonly now: () => number = () => Date.now(),
    private readonly idle: { idleMs?: number; close?: (engine: T) => void } = {},
  ) {}

  /** True when the last try to load the engine failed (blocked, no connection, no support) and no later try has worked. */
  get failed(): boolean {
    return this.failedAt !== 0 && this.ready === null;
  }

  /** True while the engine is loaded and ready. */
  get isReady(): boolean {
    return this.ready !== null;
  }

  private touch(): void {
    const ms = this.idle.idleMs ?? 0;
    if (ms <= 0) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.release(), ms);
  }

  /** Lets the engine go now (it loads again on the next call). */
  release(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const e = this.ready;
    this.ready = null;
    this.loading = null;
    if (e && this.idle.close) {
      try {
        this.idle.close(e);
      } catch {
        /* already gone */
      }
    }
  }

  async get(): Promise<T | null> {
    if (this.ready) {
      this.touch();
      return this.ready;
    }
    const t = this.now();
    if (this.failedAt) {
      if (t - this.failedAt < 60_000) return null;
      this.failedAt = 0;
      this.loading = null;
    }
    if (!this.loading) {
      const p = this.open().then(
        (e) => {
          this.ready = e;
          this.touch();
          return e;
        },
        (err) => {
          this.failedAt = this.now();
          this.loading = null;
          throw err;
        },
      );
      p.catch(() => undefined);
      this.loading = p;
    }
    if (t < this.slowUntil) return null;
    try {
      return await withTimeout(this.loading, this.waitMs);
    } catch (e) {
      if ((e as Error)?.message === 'timeout') this.slowUntil = this.now() + 30_000;
      return null;
    }
  }
}
