import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { STASH_PREFIX } from '@/features/drive/bookkeeping';
import { db } from '@/storage/db';
import type { GeneratedFile } from './generate';
import type { StoryFile } from './stories/makeStories';

/**
 * The files of the last export, kept on THIS device so leaving the step, reloading the page or a phone that closes the browser to
 * free memory never costs the dentist the files they already paid for.
 *
 * They live in the per-user `kv` table under `drive.exportStash.<caseId>`. The "drive." start is on purpose: those keys are
 * device-only (see `isDeviceOnlyKey` in storage/backup.ts), so patient files are never copied into a backup file or the Drive
 * library. They are thrown away after a day, when the case is deleted for good, and when the dentist signs out.
 *
 * Keeping is best effort: a failed store (storage full, private mode) never fails an export. The files then stay in memory only.
 */

/** Kept files are thrown away after this long. */
export const KEPT_MAX_AGE_MS = 24 * 3_600_000;
export const KEPT_PREFIX = STASH_PREFIX;

export interface KeptMeta {
  /** What the case looked like when the files were made (see `fingerprintOf`); '' = unknown. */
  fingerprint: string;
  /** The story pictures made with the files (the social-stories style). */
  stories?: StoryFile[];
  /** Set by the Google Drive round trip: the files were kept while the dentist went to Google. */
  via?: 'drive';
}

export interface Kept {
  files: GeneratedFile[];
  stories: StoryFile[];
  at: number;
  fingerprint: string;
  via?: 'drive';
}

/** Where kept files go when the device refused to store them. */
const memory = new Map<string, Kept>();

const keyOf = (caseId: string) => KEPT_PREFIX + caseId;
const expired = (at: number, now: number) => now - at > KEPT_MAX_AGE_MS;

/** Small, stable text fingerprint (FNV-1a, 32 bit). Not security: it only has to notice a change. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * A fingerprint of everything that decides what an export contains (the case's content and its photos), but NOT the bookkeeping an
 * export itself writes (exported/shared stamps, charge, sync): the files are not "old" just because they were made.
 */
export function fingerprintOf(c: CaseRecord, photos: readonly PhotoRecord[] = []): string {
  const content = {
    patient: c.patient,
    doctor: c.doctor,
    casetype: c.casetype,
    findings: c.findings,
    problem: c.problem,
    steps: c.steps,
    plan: c.plan,
    justify: c.justify,
    notes: c.notes,
    widgets: c.widgets,
    heroId: c.heroId,
    beforeIds: c.beforeIds,
    afterIds: c.afterIds,
    output: c.output,
    slides: c.slides,
    references: c.references,
    specialty: c.specialty,
  };
  const pics = photos
    .map((p) => `${p.id}|${p.category}|${p.order}|${p.cover ? 1 : 0}|${p.updatedAt ?? 0}|${p.blob?.size ?? 0}`)
    .sort()
    .join(';');
  return hash(JSON.stringify(content)) + hash(pics);
}

interface Row {
  at: number;
  fingerprint: string;
  files: GeneratedFile[];
  stories: StoryFile[];
  via?: 'drive';
}

/**
 * Keep the files of an export. Resolves to `{ persisted }`: true when they are on the device's storage (they survive a reload), false
 * when they could only be held in memory. Never throws.
 */
export async function keepExports(caseId: string, files: readonly GeneratedFile[], meta: KeptMeta): Promise<{ persisted: boolean }> {
  const kept: Kept = { files: [...files], stories: [...(meta.stories ?? [])], at: Date.now(), fingerprint: meta.fingerprint, via: meta.via };
  try {
    const row: Row = { at: kept.at, fingerprint: kept.fingerprint, files: kept.files, stories: kept.stories, via: kept.via };
    await db.kv.put({ key: keyOf(caseId), value: row });
    memory.delete(caseId);
    return { persisted: true };
  } catch {
    memory.set(caseId, kept);
    return { persisted: false };
  }
}

/** Throw away what is too old, everywhere. */
async function purgeOld(now: number): Promise<void> {
  for (const [id, k] of memory) if (expired(k.at, now)) memory.delete(id);
  for (const row of await db.kv.where('key').startsWith(KEPT_PREFIX).toArray()) {
    if (expired((row.value as Row | undefined)?.at ?? 0, now)) await db.kv.delete(row.key);
  }
}

/** The files kept for this case, or null. Reading never deletes them (only age, `dropKept` and a deletion of the case do). Never throws. */
export async function loadKept(caseId: string, now = Date.now()): Promise<Kept | null> {
  try {
    await purgeOld(now);
    const row = await db.kv.get(keyOf(caseId));
    const v = row?.value as Row | undefined;
    if (v && Array.isArray(v.files) && v.files.length > 0) {
      return { files: v.files, stories: Array.isArray(v.stories) ? v.stories : [], at: v.at, fingerprint: v.fingerprint ?? '', via: v.via };
    }
  } catch {
    /* fall through to memory */
  }
  const mem = memory.get(caseId);
  return mem && !expired(mem.at, now) ? mem : null;
}

export async function dropKept(caseId: string): Promise<void> {
  memory.delete(caseId);
  try {
    await db.kv.delete(keyOf(caseId));
  } catch {
    /* nothing to drop */
  }
}

/** Every kept file of every case (sign-out, wiping the device). */
export async function dropAllKept(): Promise<void> {
  memory.clear();
  try {
    await db.kv.where('key').startsWith(KEPT_PREFIX).delete();
  } catch {
    /* nothing to drop */
  }
}

/** The files were made before the case's last changes. An unknown fingerprint ('' from the Google round trip) never says so. */
export const isStale = (kept: Pick<Kept, 'fingerprint'>, now: string): boolean => !!kept.fingerprint && kept.fingerprint !== now;
