import { syncEventSchema, type SyncEventOf, type SyncEventType } from '@casecapture/shared';
import { db } from '@/storage/db';

/**
 * The single door through which anything reaches the sync outbox.
 *
 * Every event is checked against the shared schema first. That schema only allows ids, numbers and a fixed list of
 * words (and rejects any extra field), so patient names, notes or other free text can never be queued — an invalid
 * event is dropped with a console warning instead. Valid events are written to this dentist's own database first, so
 * the screen never waits for the internet; the sync engine sends them later.
 */

type Listener = () => void;
const listeners = new Set<Listener>();

/** Be told whenever a new event was queued (the sync engine uses this to schedule a send). */
export function onTracked(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Queue one event. Resolves to `true` when it was stored, `false` when it was refused or could not be saved. Never throws. */
export async function track<T extends SyncEventType>(type: T, data: SyncEventOf<T>['data']): Promise<boolean> {
  const candidate = { id: crypto.randomUUID(), type, at: Date.now(), data };
  const parsed = syncEventSchema.safeParse(candidate);
  if (!parsed.success) {
    // Log only where and why it failed, never the values.
    console.warn(
      `Usage event "${type}" was not queued because it does not match the allowed shape.`,
      parsed.error.issues.map((i) => `${i.path.join('.') || '(event)'}: ${i.code}`),
    );
    return false;
  }
  try {
    await db.outbox.add({ id: parsed.data.id, type: parsed.data.type, at: parsed.data.at, data: parsed.data.data, attempts: 0, lastError: null });
  } catch (e) {
    console.warn(`Usage event "${type}" could not be saved on this device.`, e);
    return false;
  }
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* a listener must never break tracking */
    }
  }
  return true;
}

/** How many events of one type are still waiting in the outbox (e.g. `case_counted`, for the quota check). */
export function pendingOfType(type: SyncEventType): Promise<number> {
  return db.outbox.where('type').equals(type).count();
}
