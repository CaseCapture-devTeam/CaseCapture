import type { CaseJourney, CaseRecord, PhotoRecord } from '@/domain/types';
import { STASH_PREFIX } from '@/features/drive/bookkeeping';
import { db } from '@/storage/db';
import { isEmptyJourney } from '@/features/cases/journey';
import { isEmptyPointKinds, parsePointKinds } from '@/features/cases/pointKinds';
import { isEmptyPointPhotos } from '@/features/cases/pointPhotos';
import { liveProblemPlans } from '@/features/cases/problemPlans';
import { withoutChartLayer } from '@/features/team/charts/layer';
import { creditKey, type CreditRow } from '@/features/team/credit';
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
/**
 * A tiny row next to the kept files: when each case's files were kept (`Record<caseId, at>`), so expiry can be decided WITHOUT reading
 * the files themselves (each is tens of MB; reading them all is exactly the memory spike this feature exists to avoid).
 * The key does not start with `KEPT_PREFIX` (the character after "Stash" is "I", not "."), so a scan of the kept files never lists it,
 * and it starts with "drive." like them, so it is device-only too (never in a backup file or the Drive library).
 */
export const KEPT_INDEX_KEY = 'drive.exportStashIndex';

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

type Index = Record<string, number>;

/** The index, or an empty one when it is missing or damaged (everything it does not know is then looked up one row at a time). */
async function readIndex(): Promise<Index> {
  try {
    const v = (await db.kv.get(KEPT_INDEX_KEY))?.value as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Index = {};
    for (const [id, at] of Object.entries(v)) if (typeof at === 'number' && Number.isFinite(at)) out[id] = at;
    return out;
  } catch {
    return {};
  }
}

/** Changes to the index run one after the other (two exports finishing together must not overwrite each other's entry). */
let indexQueue: Promise<unknown> = Promise.resolve();
function updateIndex(change: (index: Index) => boolean): Promise<void> {
  const run = indexQueue.then(async () => {
    try {
      const index = await readIndex();
      if (!change(index)) return;
      if (Object.keys(index).length) await db.kv.put({ key: KEPT_INDEX_KEY, value: index });
      else await db.kv.delete(KEPT_INDEX_KEY);
    } catch {
      // A wrong index could delete files that are still fresh: when it cannot be written, forget it (it is rebuilt row by row).
      try {
        await db.kv.delete(KEPT_INDEX_KEY);
      } catch {
        /* nothing more to do */
      }
    }
  });
  indexQueue = run;
  return run;
}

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
 *
 * `team` is the treatment-team credit the files carry (see `creditKey`): it counts ONLY when the slide is shown (a colleague joining, leaving or changing
 * role makes the files old, but a case that is not shared, or whose team slide is unticked, has exactly the fingerprint it always had).
 */
export function fingerprintOf(c: CaseRecord, photos: readonly PhotoRecord[] = [], team?: readonly CreditRow[]): string {
  // (Neither the teeth of a step, the care chosen after it, nor the memory of an un-tick are in any file, and which problem a step is for only when the dentist switched "Show what each step is for" on.)
  const { teeth: _teeth, cleared: _cleared, careKind: _care, for: _links, ...rest } = c.journey ?? { v: 1 as const };
  void _teeth;
  void _cleared;
  void _care;
  const inFiles = rest.showFor && _links ? { ...rest, for: _links } : rest;
  const journeyInFiles = c.journey && !isEmptyJourney(inFiles as CaseJourney) ? inFiles : undefined;
  const pointsInFiles = c.pointPhotos && !isEmptyPointPhotos(c.pointPhotos) ? c.pointPhotos : undefined;
  // The dentist's finding-or-problem choices change what the files list as a problem, so they count; a case where he flipped nothing keeps exactly the fingerprint it had.
  const kindsInFiles = c.pointKinds && !isEmptyPointKinds(c.pointKinds) ? parsePointKinds(c.pointKinds) : undefined;
  // The treatments chosen for problems that are not tied to a tooth also change what the files say; a case with none keeps exactly the fingerprint it had.
  const plansInFiles = liveProblemPlans(c.problemPlans);
  // The patient's phone number is for the chat only: no file shows it, so changing it does not make the files 'old'.
  const { phone: _phone, ...patientInFiles } = c.patient;
  void _phone;
  const teamKey = c.slides.hidden.includes('team') ? '' : creditKey(team);
  const content = {
    patient: patientInFiles,
    doctor: c.doctor,
    casetype: c.casetype,
    findings: c.findings,
    problem: c.problem,
    steps: c.steps,
    plan: c.plan,
    justify: c.justify,
    notes: c.notes,
    // A colleague's tooth-chart edit that still waits for the lead (`_pending`, and the answers remembered in `_decided`) is not in any file: it makes the files neither
    // old nor new. The fingerprint changes when the lead approves it, because then the teeth change.
    widgets: withoutChartLayer(c.widgets),
    heroId: c.heroId,
    beforeIds: c.beforeIds,
    afterIds: c.afterIds,
    output: c.output,
    slides: c.slides,
    references: c.references,
    specialty: c.specialty,
    // Only when the case has one: a case without a journey gets exactly the fingerprint it always had (its old files are not 'old' because of a new field).
    // The teeth of a step are for the patient page only: no file shows them, so choosing them does not make the files 'old'.
    ...(journeyInFiles ? { journey: journeyInFiles } : {}),
    // The photos of the diagnosis points, also only when there are some (an untouched case keeps its fingerprint). What they show in a file is decided by the file, so the links count.
    ...(pointsInFiles ? { pointPhotos: pointsInFiles } : {}),
    ...(kindsInFiles && !isEmptyPointKinds(kindsInFiles) ? { pointKinds: kindsInFiles } : {}),
    ...(plansInFiles ? { problemPlans: plansInFiles } : {}),
    ...(teamKey ? { team: teamKey } : {}),
  };
  const pics = photos
    // Not the picture's size or its "pending" flag: finishing the download of a Google Drive photo changes those without being an edit.
    .map((p) => `${p.id}|${p.category}|${p.order}|${p.cover ? 1 : 0}|${p.updatedAt ?? 0}`)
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
    // The index first: an entry without a row is harmless (cleaned up later); a row without a fresh entry could be expired by mistake.
    await updateIndex((i) => ((i[caseId] = kept.at), true));
    const row: Row = { at: kept.at, fingerprint: kept.fingerprint, files: kept.files, stories: kept.stories, via: kept.via };
    await db.kv.put({ key: keyOf(caseId), value: row });
    memory.delete(caseId);
    return { persisted: true };
  } catch {
    memory.set(caseId, kept);
    await updateIndex((i) => delete i[caseId]);
    return { persisted: false };
  }
}

/**
 * Throw away what is too old, everywhere, WITHOUT reading any kept file: the ages come from the index, the row names from a keys-only
 * scan. Only a row the index does not know (a missing or damaged index) is read, once, to learn its age, and then it is indexed.
 */
async function purgeOld(now: number): Promise<void> {
  for (const [id, k] of memory) if (expired(k.at, now)) memory.delete(id);
  const index = await readIndex();
  const keys = (await db.kv.where('key').startsWith(KEPT_PREFIX).primaryKeys()) as string[];
  const present = new Set<string>();
  const learned: Index = {};
  const forgotten = new Set<string>();
  let changed = false;
  for (const key of keys) {
    const id = key.slice(KEPT_PREFIX.length);
    present.add(id);
    let at = index[id];
    if (at === undefined) {
      at = ((await db.kv.get(key))?.value as Row | undefined)?.at ?? 0;
      learned[id] = at;
      changed = true;
    }
    if (expired(at, now)) {
      await db.kv.delete(key);
      forgotten.add(id);
      changed = true;
    }
  }
  // Entries whose files are gone (dropped, or a store that failed after the index was written).
  for (const id of Object.keys(index)) {
    if (!present.has(id)) {
      forgotten.add(id);
      changed = true;
    }
  }
  if (changed) {
    await updateIndex((i) => {
      for (const [id, at] of Object.entries(learned)) if (i[id] === undefined) i[id] = at;
      for (const id of forgotten) delete i[id];
      return true;
    });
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
  await updateIndex((i) => delete i[caseId]);
}

/** Every kept file of every case (sign-out, wiping the device). */
export async function dropAllKept(): Promise<void> {
  memory.clear();
  try {
    await db.kv.where('key').startsWith(KEPT_PREFIX).delete();
    await db.kv.delete(KEPT_INDEX_KEY);
  } catch {
    /* nothing to drop */
  }
}

/** The files were made before the case's last changes. An unknown fingerprint ('' from the Google round trip) never says so. */
export const isStale = (kept: Pick<Kept, 'fingerprint'>, now: string): boolean => !!kept.fingerprint && kept.fingerprint !== now;
