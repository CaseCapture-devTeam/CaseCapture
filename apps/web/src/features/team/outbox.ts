import { TEAM_ERROR } from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import { db, type TeamOutboxRow } from '@/storage/db';
import type { TeamApi } from './api';
import { isGone } from './api';

/**
 * The offline queue of journal entries. A colleague's comment, tick or suggestion is SEALED on their device first (`TeamOutboxRow.data` is already
 * ciphertext), kept here, and sent as soon as the network allows. The queue is the reason a write never fails just because the phone is offline, and the
 * reason a repeat can never write an entry twice: the row id IS the entry id, so queueing the same entry again replaces the row, and the server answers a
 * repeat of an entry id with 200 `duplicate`.
 */

export interface QueuedEntry {
  /** The writer's 12-character entry id. */
  id: string;
  teamCaseId: string;
  kind: string;
  /** Base64url ciphertext (an entry's `data`). */
  data: string;
  /** ms epoch the entry was written on this device (orders the queue). */
  at: number;
  /** A comment's @mentions (account ids) and its stage: sent beside the ciphertext, never inside any readable text. */
  mentions?: string[];
  stageId?: string;
}

export async function enqueue(entry: QueuedEntry): Promise<void> {
  await db.teamOutbox.put({
    id: entry.id,
    teamCaseId: entry.teamCaseId,
    kind: entry.kind,
    data: entry.data,
    at: entry.at,
    attempts: 0,
    lastError: null,
    ...(entry.mentions?.length ? { mentions: entry.mentions, ...(entry.stageId ? { stageId: entry.stageId } : {}) } : {}),
  });
}

export async function removeQueued(id: string): Promise<void> {
  await db.teamOutbox.delete(id);
}

const order = (a: TeamOutboxRow, b: TeamOutboxRow): number => (a.at ?? 0) - (b.at ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The entries of one case waiting for the network, oldest first. */
export async function pendingFor(teamCaseId: string): Promise<TeamOutboxRow[]> {
  return (await db.teamOutbox.where('teamCaseId').equals(teamCaseId).toArray()).sort(order);
}

export interface FlushResult {
  sent: number;
  /** Entries the server refused for good (a viewer, a forbidden kind, over the cap): they are removed, not retried. */
  dropped: string[];
  /** Cases the server no longer knows (removed, stopped, expired): their waiting entries are removed. */
  gone: string[];
  /** Entries still waiting (the network failed). */
  waiting: number;
}

/** Whether the server's refusal can never succeed on a retry. */
function definitive(e: unknown): boolean {
  if (!isApiError(e)) return false;
  if (e.status === 403 || e.status === 422 || e.status === 413) return true;
  return e.status === 429 && e.code === TEAM_ERROR.entryLimit;
}

/**
 * Send one waiting entry. A comment that carries @mentions is refused with 422 when a mentioned colleague has left the case in the meantime: the comment
 * itself is worth more than the bell notice, so it is sent once more without the mentions.
 */
async function send(api: TeamApi, row: TeamOutboxRow): Promise<void> {
  const base = { id: row.id, kind: row.kind as never, data: row.data as string };
  if (!row.mentions?.length) {
    await api.appendEntry(row.teamCaseId, base);
    return;
  }
  try {
    await api.appendEntry(row.teamCaseId, { ...base, mentions: row.mentions, ...(row.stageId ? { stageId: row.stageId } : {}) });
  } catch (e) {
    if (isApiError(e) && e.status === 422) {
      await api.appendEntry(row.teamCaseId, base);
      return;
    }
    throw e;
  }
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Send what is waiting, case by case, oldest first. A case stops at its first entry that could not be sent for a reason that may pass (offline, a server
 * hiccup), so the entries of one case always arrive in the order they were written. One flush at a time: a second call waits for the first.
 */
export function flushOutbox(api: TeamApi, teamCaseId?: string): Promise<FlushResult> {
  const run = chain.then(() => flushNow(api, teamCaseId));
  chain = run.catch(() => undefined);
  return run;
}

async function flushNow(api: TeamApi, teamCaseId?: string): Promise<FlushResult> {
  const rows = (teamCaseId ? await db.teamOutbox.where('teamCaseId').equals(teamCaseId).toArray() : await db.teamOutbox.toArray()).sort(order);
  const out: FlushResult = { sent: 0, dropped: [], gone: [], waiting: 0 };
  const stopped = new Set<string>();
  for (const row of rows) {
    if (stopped.has(row.teamCaseId)) {
      out.waiting++;
      continue;
    }
    if (typeof row.data !== 'string' || typeof row.kind !== 'string') {
      await db.teamOutbox.delete(row.id);
      out.dropped.push(row.id);
      continue;
    }
    try {
      await send(api, row);
      await db.teamOutbox.delete(row.id);
      out.sent++;
    } catch (e) {
      if (isGone(e)) {
        await db.teamOutbox.where('teamCaseId').equals(row.teamCaseId).delete();
        out.gone.push(row.teamCaseId);
        stopped.add(row.teamCaseId);
      } else if (definitive(e)) {
        await db.teamOutbox.delete(row.id);
        out.dropped.push(row.id);
      } else {
        // The network (or a hiccup): keep it, remember why, and leave this case's later entries behind it.
        await db.teamOutbox.update(row.id, { attempts: (row.attempts ?? 0) + 1, lastError: isApiError(e) ? e.code : 'offline' });
        stopped.add(row.teamCaseId);
        out.waiting++;
        // A refused sign-in is not about this case: nothing else will go through either.
        if (isApiError(e) && e.status === 401) break;
      }
    }
  }
  return out;
}
