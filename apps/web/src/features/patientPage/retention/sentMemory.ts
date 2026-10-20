/**
 * What this device already told which patient page (so a reminder is never sent twice). A plain JSON map in localStorage:
 * `{ [pageId]: { sent: { [reminderKey]: ms }, tried?: 'YYYY-MM-DD' } }`. Nothing in it is a name, a tooth or a case id (a page id is a random string).
 * Every read and write is wrapped: with storage missing or full it falls back to a copy in memory, so the engine still works.
 */

export interface PageSent {
  /** reminder key -> when (ms) it was sent (or answered "too soon", which means a reminder went out this week anyway). */
  sent: Record<string, number>;
  /** The local day (`YYYY-MM-DD`) of the last try for this page: at most one try per page per day. */
  tried?: string;
}
export type SentMemory = Record<string, PageSent>;

export const SENT_MEMORY_KEY = 'cc.retention.sent';
const MAX_KEYS_PER_PAGE = 40;

let fallback: SentMemory = {};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Read tolerantly: whatever is not well-formed is dropped. */
export function cleanSentMemory(raw: unknown): SentMemory {
  const out: SentMemory = {};
  if (!isObj(raw)) return out;
  for (const [id, page] of Object.entries(raw)) {
    if (!isObj(page) || !isObj(page.sent)) continue;
    const sent: Record<string, number> = {};
    for (const [k, at] of Object.entries(page.sent)) if (typeof at === 'number' && Number.isFinite(at) && k.length <= 80) sent[k] = at;
    out[id] = { sent, ...(typeof page.tried === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(page.tried) ? { tried: page.tried } : {}) };
  }
  return out;
}

export function readSentMemory(): SentMemory {
  try {
    const text = localStorage.getItem(SENT_MEMORY_KEY);
    if (text !== null) return (fallback = cleanSentMemory(JSON.parse(text)));
  } catch {
    /* storage missing, blocked or damaged: use the copy in memory */
  }
  return fallback;
}

/** Keep only the newest keys of each page, and write. */
export function writeSentMemory(memory: SentMemory): void {
  const trimmed: SentMemory = {};
  for (const [id, page] of Object.entries(memory)) {
    const keys = Object.entries(page.sent)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_KEYS_PER_PAGE);
    trimmed[id] = { sent: Object.fromEntries(keys), ...(page.tried ? { tried: page.tried } : {}) };
  }
  fallback = trimmed;
  try {
    localStorage.setItem(SENT_MEMORY_KEY, JSON.stringify(trimmed));
  } catch {
    /* the copy in memory still holds it */
  }
}

/** Forget everything (sign-out, tests). */
export function clearSentMemory(): void {
  fallback = {};
  try {
    localStorage.removeItem(SENT_MEMORY_KEY);
  } catch {
    /* nothing to do */
  }
}
