import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context, MiddlewareHandler } from 'hono';
import type { PushRow } from './pushNotify.js';

/**
 * THE REQUEST'S PUSH OUTBOX. A notice that buzzes the phone is written deep inside a service (a payment approval, a charge that reaches a level, a reward, a
 * staff role ...) which neither knows the request nor should have to hand rows back through five layers of return values. So the service puts the rows its
 * batch read (the probe select appended to that batch, see `pushNotify.ts`) into the outbox of the CURRENT request with `emitPush`, and the app-wide middleware
 * below hands whatever collected to the dispatcher AFTER the handler has answered (Workers: `ctx.waitUntil`, never blocking the answer).
 *
 *  - Outside a request (the daily cron, a plain service test) there is no outbox and `emitPush` does nothing: that code calls the dispatcher itself, or does not push.
 *  - An empty list (nobody registered a phone) costs nothing: no task is created.
 *  - The outbox belongs to the request through `AsyncLocalStorage` (the Workers runtime has it with `nodejs_compat`), so two requests never see each other's rows.
 *  - Rows are only ever PROBE rows (type, language, subscription): the same privacy rules as every other push apply, enforced again when the payload is built.
 */
const outbox = new AsyncLocalStorage<PushRow[]>();

/** Called by a writer after its batch committed: the probe rows of that batch. A no-op outside a request. */
export function emitPush(rows: readonly PushRow[]): void {
  if (rows.length === 0) return;
  outbox.getStore()?.push(...rows);
}

/** The middleware that gives every request its outbox and sends what collected once the handler is done. `dispatch` never throws. */
export function pushOutboxMiddleware(dispatch: (c: Context, rows: readonly PushRow[]) => void): MiddlewareHandler {
  return async (c, next) => {
    const rows: PushRow[] = [];
    try {
      await outbox.run(rows, next);
    } finally {
      if (rows.length > 0) dispatch(c, rows);
    }
  };
}
