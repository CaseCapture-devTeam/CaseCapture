import type { CaseRecord, CaseStatus } from '@/domain/types';
import { editedOf } from '@/domain/edited';

/**
 * THE LAST KNOWN LIST. A tiny picture of the dentist's cases (id, name, specialty, status, last change; no photos, no notes) kept in this browser's `localStorage`, which answers at once
 * even when IndexedDB is slow to open (an old tablet, a big database, a sync writing at the same moment). Home and the Library show it while the real list is being read, so the screen is never
 * empty or blank for a dentist who has cases, and swap to the real list when it arrives. Device-only: never in a backup, in Drive, in a mirror message or in a synced preference, and it is
 * dropped with the database it belongs to. Everything is tolerant: no storage, a full storage or a damaged value simply mean "no last known list".
 */
export interface CaseGlance {
  id: string;
  name: string;
  specialty: string;
  status: CaseStatus;
  updatedAt: number;
}

/** How many cases are kept (the newest ones; more than a first screen needs). */
export const GLANCE_MAX = 40;
const VERSION = 1;
export const glanceKey = (dbName: string): string => `cc.glance.${dbName}`;

const STATUSES: readonly string[] = ['draft', 'active', 'completed', 'archived'];

/** The cases the last known list is made of: the dentist's own, not in the trash, not the made-up sample, newest change first. */
export type GlanceSource = Pick<CaseRecord, 'id' | 'patient' | 'specialty' | 'status' | 'updatedAt' | 'editedAt' | 'autoAt' | 'deletedAt'> & { sample?: unknown };
export function toGlance(cases: readonly GlanceSource[]): CaseGlance[] {
  return [...cases]
    .filter((c) => !c.deletedAt && !(c.sample && typeof c.sample === 'object'))
    .sort((a, b) => editedOf(b) - editedOf(a))
    .slice(0, GLANCE_MAX)
    .map((c) => ({ id: c.id, name: c.patient?.name ?? '', specialty: c.specialty, status: c.status, updatedAt: editedOf(c) }));
}

const written = new Map<string, string>();

export function writeGlance(dbName: string, list: readonly CaseGlance[]): void {
  try {
    const raw = JSON.stringify({ v: VERSION, cases: list });
    if (written.get(dbName) === raw) return;
    localStorage.setItem(glanceKey(dbName), raw);
    written.set(dbName, raw);
  } catch {
    /* no storage, or it is full: there is simply no last known list */
  }
}

export function readGlance(dbName: string): CaseGlance[] {
  try {
    const raw = localStorage.getItem(glanceKey(dbName));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { v?: number; cases?: unknown };
    if (parsed?.v !== VERSION || !Array.isArray(parsed.cases)) return [];
    return parsed.cases
      .filter((c): c is CaseGlance => !!c && typeof c === 'object' && typeof (c as CaseGlance).id === 'string' && typeof (c as CaseGlance).updatedAt === 'number' && typeof (c as CaseGlance).specialty === 'string')
      .map((c) => ({ id: c.id, name: typeof c.name === 'string' ? c.name : '', specialty: c.specialty, status: STATUSES.includes(c.status) ? c.status : 'draft', updatedAt: c.updatedAt }))
      .slice(0, GLANCE_MAX);
  } catch {
    return [];
  }
}

export function forgetGlance(dbName: string): void {
  written.delete(dbName);
  try {
    localStorage.removeItem(glanceKey(dbName));
  } catch {
    /* nothing to undo */
  }
}
