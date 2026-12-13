import { withTimeout } from './canvas';

/**
 * An engine that is loaded the first time it is needed (a lazy chunk, the WebAssembly engine and a model from our own address: several MB the first time) WITHOUT ever stalling the
 * dentist's photos for long:
 *  - a call waits at most `waitMs` for the engine; if it is not ready by then the answer is "not available" (null) and the photo is sorted by the colour rules instead;
 *  - the load keeps going in the background, so the next photo (or the next batch) finds the engine ready;
 *  - after a call gave up, the calls of the next 30 seconds do not wait at all (a batch of 20 photos must not wait 20 times);
 *  - a load that FAILED (blocked, no connection) is not tried again for a minute.
 */
export class LazyEngine<T> {
  private loading: Promise<T> | null = null;
  private ready: T | null = null;
  private failedAt = 0;
  private slowUntil = 0;

  constructor(
    private readonly open: () => Promise<T>,
    private readonly waitMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async get(): Promise<T | null> {
    if (this.ready) return this.ready;
    const t = this.now();
    if (this.failedAt) {
      if (t - this.failedAt < 60_000) return null;
      this.failedAt = 0;
      this.loading = null;
    }
    if (!this.loading) {
      const p = this.open().then(
        (e) => (this.ready = e),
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
