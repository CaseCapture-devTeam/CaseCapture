import { parseCompositeInfo, parseEditRecipe } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { LibraryData } from '@/storage/backup';
import { parseChipLog } from '@/features/cases/chipLog';
import { parseJourney } from '@/features/cases/journey';
import { parsePointKinds } from '@/features/cases/pointKinds';
import { parseProblemPlans } from '@/features/cases/problemPlans';
import { parsePointPhotos } from '@/features/cases/pointPhotos';
import { parsePatientPage, parsePatientPageCharge } from '@/features/patientPage/model';
import { parsePreviewPhoto } from '@/features/chatPreview/model';
import { parseCaseTeam, parseCaseTeamCharge } from '@/features/team/model';
import { parseCaseVideoCharge, parseCaseVideoStudio } from '@/features/caseVideo/model';
import { TINY_KEYS } from '@/features/photos/tiny';
import { cleanPlaceFields, parseVisits } from '@/features/photos/phase/phases';

/**
 * What is written to the backup, as plain JSON. The case file holds the whole case AND the details (never the pictures) of its
 * photos, so a new device can rebuild a case from this one file without listing every picture first.
 * Device-only bookkeeping (which Drive folder or file something lives in, when it was copied) is left out: it is only true for
 * the device and the Drive account it was made on.
 */

export const FORMAT_VERSION = 1;

export type BackupPhotoMeta = Omit<PhotoRecord, 'blob' | 'thumb' | 'orig' | 'driveFileId' | 'driveSyncedAt' | 'driveSig' | 'thumbPlaceholder' | 'tiny' | 'tinyType' | 'tinyOf'> & {
  /** What the pictures in Drive look like (see `photoSignature`): lets another device tell whether the image itself changed, not just its details. */
  sig?: string;
};

export interface CaseBackupFile {
  formatVersion: typeof FORMAT_VERSION;
  kind: 'case';
  /** When this copy was written. */
  savedAt: number;
  case: Omit<CaseRecord, 'driveFolderId' | 'driveSyncedAt' | 'dirty'>;
  photos: BackupPhotoMeta[];
}

export function caseBackupFile(c: CaseRecord, photos: readonly PhotoRecord[], savedAt: number): CaseBackupFile {
  const { driveFolderId: _folder, driveSyncedAt: _synced, dirty: _dirty, ...caseFields } = c;
  return {
    formatVersion: FORMAT_VERSION,
    kind: 'case',
    savedAt,
    case: caseFields,
    photos: [...photos]
      .sort((a, b) => a.order - b.order)
      .map(({ blob, thumb, orig, driveFileId: _file, driveSyncedAt: _synced, driveSig, thumbPlaceholder, tiny: _tiny, tinyType: _tinyType, tinyOf: _tinyOf, ...meta }) => {
        // A photo whose full image (or real thumbnail) is not on this device yet was restored: what is in Drive for it is what
        // it was restored from, so say that instead of describing the stand-in pictures.
        const sig = meta.pending || thumbPlaceholder ? (driveSig ?? undefined) : photoSignature({ blob, thumb, orig, w: meta.w, h: meta.h, mime: meta.mime });
        return sig ? { ...meta, sig } : meta;
      }),
  };
}

/**
 * What was uploaded for a photo's pictures: if it is unchanged, the pictures need not be uploaded again. The first part is always the
 * size of the full image. An edited photo adds `:o<size of its original>`, so the first edit, and any change of the original, count
 * as a change. (The recipe itself is not part of it: it is in the case file, and an edit that changes the picture changes its size.)
 */
export const photoSignature = (p: Pick<PhotoRecord, 'blob' | 'thumb' | 'w' | 'h' | 'mime'> & { orig?: Blob | undefined }): string =>
  `${p.blob.size}:${p.thumb.size}:${p.w}x${p.h}:${p.mime}${p.orig ? `:o${p.orig.size}` : ''}`;

/** The size of the original that a signature says was uploaded, or undefined when it holds none. */
export const origSizeOfSignature = (sig: string | null | undefined): number | undefined => {
  const m = /:o(\d+)$/.exec(sig ?? '');
  return m ? Number(m[1]) : undefined;
};

/* ------------------------------ reading a backup back ------------------------------ */

export type ParsedCase =
  | { ok: true; file: CaseBackupFile }
  /** `newer`: written by a newer version of the app; `deleted`: the deletion note of a case; `corrupt`: not a case file we can use. */
  | { ok: false; reason: 'corrupt' | 'newer' }
  | { ok: false; reason: 'deleted'; deletedAt: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

/**
 * Checks what came out of Drive before anything is written to the device: the file may be damaged, edited by hand, or written
 * by a newer version of the app. Only what the app cannot work without is checked; unknown extra fields are left alone.
 */
export function parseCaseBackup(raw: unknown): ParsedCase {
  if (!isObj(raw) || !isNum(raw.formatVersion) || raw.formatVersion < 1) return { ok: false, reason: 'corrupt' };
  if (raw.formatVersion > FORMAT_VERSION) return { ok: false, reason: 'newer' };
  if (raw.kind === 'deleted') return isNum(raw.deletedAt) ? { ok: false, reason: 'deleted', deletedAt: raw.deletedAt } : { ok: false, reason: 'corrupt' };
  if (raw.kind !== 'case') return { ok: false, reason: 'corrupt' };
  const c = raw.case;
  if (!isObj(c) || !isStr(c.id) || !c.id || !isNum(c.updatedAt) || !isNum(c.createdAt) || !isStr(c.specialty)) return { ok: false, reason: 'corrupt' };
  if (!isObj(c.patient) || !isObj(c.problem) || !isObj(c.steps) || !isObj(c.output) || !isObj(c.slides) || !isObj(c.notes)) return { ok: false, reason: 'corrupt' };
  if (!Array.isArray(c.findings) || !Array.isArray(c.plan) || !Array.isArray(c.beforeIds) || !Array.isArray(c.afterIds) || !Array.isArray(c.tags)) return { ok: false, reason: 'corrupt' };
  if (!Array.isArray(raw.photos)) return { ok: false, reason: 'corrupt' };
  // The treatment journey is optional and only decorates the case: a damaged one is repaired or dropped, it never makes the case unreadable.
  if ('journey' in c) {
    const journey = parseJourney(c.journey);
    if (journey) c.journey = journey;
    else delete c.journey;
  }
  // The memory of when chips appeared and were removed is optional (older app versions never wrote it) and read the same way.
  if ('chipLog' in c) {
    const chipLog = parseChipLog(c.chipLog);
    if (chipLog) c.chipLog = chipLog;
    else delete c.chipLog;
  }
  // The photos of the diagnosis points are optional too and read the same way: a damaged value is dropped, a usable part is kept.
  if ('pointPhotos' in c) {
    const pointPhotos = parsePointPhotos(c.pointPhotos);
    if (pointPhotos && Object.keys(pointPhotos.points).length) c.pointPhotos = pointPhotos;
    else delete c.pointPhotos;
  }
  // The dentist's finding-or-problem choices are optional too and read the same way.
  if ('pointKinds' in c) {
    const pointKinds = parsePointKinds(c.pointKinds);
    if (pointKinds && Object.keys(pointKinds.k).length) c.pointKinds = pointKinds;
    else delete c.pointKinds;
  }
  // The visits of the photo phases (start, during, final) are optional too: a damaged entry is dropped, the rest kept.
  if ('visits' in c) {
    const visits = parseVisits(c.visits);
    if (visits) c.visits = visits;
    else delete c.visits;
  }
  // The treatments chosen for problems that are not tied to a tooth are optional too (a damaged entry is dropped, the rest kept).
  if ('problemPlans' in c) {
    const problemPlans = parseProblemPlans(c.problemPlans);
    if (problemPlans && Object.keys(problemPlans).length) c.problemPlans = problemPlans;
    else delete c.problemPlans;
  }
  // The patient's page (id and key) is optional too: a damaged one is dropped (never half-read, so it cannot become a link to another page).
  if ('patientPage' in c) {
    const page = parsePatientPage(c.patientPage);
    if (page) c.patientPage = page;
    else delete c.patientPage;
  }
  // The photo picked for the chat link card: a damaged record is dropped (never half-read, so a photo can never be shown in a preview without the agreement that goes with it).
  if ('previewPhoto' in c) {
    const photo = parsePreviewPhoto(c.previewPhoto);
    if (photo) c.previewPhoto = photo;
    else delete c.previewPhoto;
  }
  // Only ever `false` (the shared-case link is not kept up to date by itself); anything else means "on" and is not stored.
  if ('shareAuto' in c && c.shareAuto !== false) delete c.shareAuto;
  // The memory that the page was charged (not money: only that it was paid) travels with the case between the dentist's devices.
  if ('patientPageCharge' in c) {
    const charge = parsePatientPageCharge(c.patientPageCharge);
    if (charge) c.patientPageCharge = charge;
    else delete c.patientPageCharge;
  }
  // The team sharing of the case (id and key) and the memory that it was paid for: read tolerantly, a damaged one is dropped (never half-read).
  if ('team' in c) {
    const team = parseCaseTeam(c.team);
    if (team) c.team = team;
    else delete c.team;
  }
  if ('teamCharge' in c) {
    const charge = parseCaseTeamCharge(c.teamCharge);
    if (charge) c.teamCharge = charge;
    else delete c.teamCharge;
  }
  // The memory that the case's video was paid for travels with the case between the dentist's devices.
  if ('videoCharge' in c) {
    const charge = parseCaseVideoCharge(c.videoCharge);
    if (charge) c.videoCharge = charge;
    else delete c.videoCharge;
  }
  if ('videoCleanCharge' in c) {
    const charge = parseCaseVideoCharge(c.videoCleanCharge);
    if (charge) c.videoCleanCharge = charge;
    else delete c.videoCleanCharge;
  }
  // The studio choices for the case's video: read tolerantly, a damaged value is dropped on its own (the studio then starts from its defaults).
  if ('videoStudio' in c) {
    const studio = parseCaseVideoStudio(c.videoStudio);
    if (studio) c.videoStudio = studio;
    else delete c.videoStudio;
  }
  // The trash memory and the "brought back from a file" memory are optional (older app versions never wrote them): a damaged value is dropped, never half-read.
  if ('trashAct' in c && !(isObj(c.trashAct) && isNum(c.trashAct.at) && typeof c.trashAct.on === 'boolean')) delete c.trashAct;
  if ('revivedAt' in c && !isNum(c.revivedAt)) delete c.revivedAt;
  // The time of the dentist's last real edit (kept only after an automatic save, see domain/edited.ts): a damaged pair is dropped, the case then counts as edited at `updatedAt`.
  if (('editedAt' in c || 'autoAt' in c) && !(isNum(c.editedAt) && isNum(c.autoAt))) {
    delete c.editedAt;
    delete c.autoAt;
  }
  const ids = new Set<string>();
  for (const p of raw.photos) {
    if (!isObj(p) || !isStr(p.id) || !p.id || ids.has(p.id) || !isNum(p.order) || !isNum(p.w) || !isNum(p.h) || !isStr(p.mime) || !isNum(p.createdAt)) return { ok: false, reason: 'corrupt' };
    ids.add(p.id);
    // The device-only display copy of a thumbnail never comes in from a file (it would belong to another device's thumbnail).
    for (const k of TINY_KEYS) delete p[k];
    // Where the photo sits in the treatment (start, during with its visit, final) and the camera's date: optional, a damaged value is dropped (the photo is then "not placed yet").
    cleanPlaceFields(p);
    // How a photo was edited and what a before/after picture is made from: read tolerantly (a value from a newer app version, or a
    // damaged one, is repaired or dropped: the photo then simply has no edit history).
    if ('edit' in p) {
      const edit = parseEditRecipe(p.edit);
      if (edit) p.edit = edit;
      else delete p.edit;
    }
    if ('composite' in p) {
      const composite = parseCompositeInfo(p.composite);
      if (composite) p.composite = composite;
      else delete p.composite;
    }
  }
  return { ok: true, file: raw as unknown as CaseBackupFile };
}

/** The library file as library data, or null when it cannot be used (missing parts become empty). */
export function parseLibraryBackup(raw: unknown): LibraryData | null {
  if (!isObj(raw) || !isNum(raw.formatVersion) || raw.formatVersion < 1 || raw.formatVersion > FORMAT_VERSION || raw.kind !== 'library') return null;
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v.filter((x) => isObj(x)) as T[]) : []);
  return {
    learned: list(raw.learned),
    pairs: list(raw.pairs),
    corrections: list(raw.corrections),
    templates: list(raw.templates),
    kv: list<{ key: string; value: unknown }>(raw.kv).filter((r) => isStr(r.key)),
  };
}

export interface LibraryBackupFile extends LibraryData {
  formatVersion: typeof FORMAT_VERSION;
  kind: 'library';
  savedAt: number;
}

export const libraryBackupFile = (data: LibraryData, savedAt: number): LibraryBackupFile => ({ formatVersion: FORMAT_VERSION, kind: 'library', savedAt, ...data });

/** SHA-256 of a text, as lowercase hex (used to tell whether the library changed). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
