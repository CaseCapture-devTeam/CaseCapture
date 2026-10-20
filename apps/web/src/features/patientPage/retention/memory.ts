/**
 * WHAT THIS PHONE REMEMBERS ABOUT ONE PAGE (device only, never sent anywhere): which questions the patient already answered, so a card does not ask twice, and a card that was put away stays away.
 * Kept in `localStorage` under the page's random id; every read and write is wrapped, so a phone that blocks storage simply asks again.
 */

export interface PageMemory {
  /** The visit date the patient confirmed. */
  confirm?: string;
  /** How the patient felt after a treatment (`ref` = `d1` / `d3` / `d7`) and what they answered. */
  feel?: { ref: string; v: 'fine' | 'pain' | 'call' };
  /** The rating of the visit whose last tick was at `ref` (ms, as text), 1 to 5. */
  rating?: { ref: string; v: number };
  /** The gentle note was put away for the last visit at this time (ms). */
  booked?: number;
  /** The notification card was put away ("Not now") at this time (ms). */
  notNow?: number;
  /** Notifications were turned on for this page on this phone. */
  push?: boolean;
}

const KEY = (id: string): string => `cc.pp.${id}`;

export function readMemory(id: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): PageMemory {
  try {
    const raw = storage?.getItem(KEY(id));
    if (!raw) return {};
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as PageMemory) : {};
  } catch {
    return {};
  }
}

export function writeMemory(id: string, patch: Partial<PageMemory>, storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): PageMemory {
  const next = { ...readMemory(id, storage), ...patch };
  try {
    storage?.setItem(KEY(id), JSON.stringify(next));
  } catch {
    /* storage blocked or full: the patient is simply asked again */
  }
  return next;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
