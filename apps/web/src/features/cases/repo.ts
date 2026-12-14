import { db } from '@/storage/db';
import { tombstoneId, type CaseRecord, type OutputSettings, type PhotoRecord, type Snapshot, type Tombstone } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { uid } from '@/lib/text';
import { newerCharge } from '@/domain/charge';
import { mergeVideoStudio } from '@/features/caseVideo/model';
import { trackCaseCreated, trackCaseDeleted, trackFeature } from '@/features/sync/caseEvents';
import { exportKey } from '@/features/drive/bookkeeping';
import { dropKept } from '@/features/export/kept';
import { withoutChartLayer } from '@/features/team/charts/layer';
import { journeyForCopy, remapStepPhotos, writeJourney } from './journey';
import { remapPointPhotos, writePointPhotos } from './pointPhotos';
import { withoutTiny } from '@/features/photos/tiny';
import { signalCase } from '@/features/live/caseSignal';
import { isSample } from '@/features/sample/flag';
import { takeSaveStamp } from '@/features/syncnotes/bridge';
import { editedOf, setEditedAt } from '@/domain/edited';

export const DEFAULT_OUTPUT: OutputSettings = {
  formats: ['pptx'],
  theme: 'teal',
  design: 'cards',
  transition: 'fade',
  istyle: 'aurora',
  motion: 'flow',
  ifont: 'auto',
  arrange: 'cards',
  bgfx: 'plain',
  lang: 'en',
};

/** A draft case that already has clinical work in it (findings or a planned treatment) is no longer just a draft. */
export function caseHasProgress(c: Pick<CaseRecord, 'findings' | 'plan'>): boolean {
  if (c.findings?.length) return true;
  return c.plan.some((r) => r.values.length > 0);
}

export function blankCase(sp: Specialty, defaults?: Partial<Pick<CaseRecord, 'doctor' | 'output' | 'notes'>>): CaseRecord {
  const now = Date.now();
  return {
    id: uid(),
    specialty: sp.id,
    status: 'draft',
    patient: { name: '', age: '', dob: '', gender: '', cc: '', fileNo: '' },
    doctor: defaults?.doctor ?? '',
    // Never picked for the dentist: a silent first choice would print on the cover and the plan. The plan step offers a hint instead.
    casetype: '',
    findings: [],
    problem: {},
    steps: {},
    plan: sp.plan.map((r) => ({ id: uid(6), label: r.label, values: [] })),
    justify: {},
    notes: defaults?.notes ?? { include: false, rows: 12, date: true, wire: false, next: true },
    widgets: {},
    heroId: null,
    beforeIds: [],
    afterIds: [],
    output: { ...DEFAULT_OUTPUT, ...(defaults?.output ?? {}) },
    slides: { order: [], hidden: [], titles: {} },
    tags: [],
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    exportedAt: null,
    syncId: crypto.randomUUID(),
    countedAt: null,
  };
}

export interface SaveOptions {
  /**
   * The app saved the case by itself (a page or link brought up to date, a charge memory, a chat-preview choice, the team engine's work): the case still goes to the dentist's other
   * devices (`updatedAt` moves as for any save), but it is NOT an edit - "last edited" stays where it was (see domain/edited.ts), so Home does not say "just now" and no other device
   * is told that "a newer version" exists. Leave it out for everything the dentist did.
   */
  auto?: boolean;
}

export async function saveCase(c: CaseRecord, opts: SaveOptions = {}) {
  // Change notes: when the edit this save holds was already told to the other devices as notes, they carry its version time; the save uses it (see features/syncnotes/bridge.ts), so the
  // version Google Drive shows for the edit is the one the other devices already hold. Without notes this is exactly `Date.now()`.
  const stamp = takeSaveStamp(c.id);
  c.updatedAt = stamp ?? Date.now();
  // A real edit: the stale pair (if any) is dropped, the case counts as edited now. An automatic save keeps the time of the last real edit (set below, once `updatedAt` is final).
  delete c.editedAt;
  delete c.autoAt;
  const row = structuredClone(c);
  await db.transaction('rw', db.cases, db.tombstones, async () => {
    // The anonymous sync id and the "already counted" stamp only ever move forward: an older copy of the case
    // (undo, a restored version) must never wipe them from the database.
    const prev = await db.cases.get(c.id);
    // A case that is gone for good (deleted here, or on another device) is never written back by a late save of a copy in memory.
    if (!prev && (await db.tombstones.get(tombstoneId('case', c.id)))) return;
    if (prev) {
      // Moving to the trash and bringing back are the dentist's own actions (`trashCase`, `restoreCase`): a save, even of an older copy in memory
      // (the open editor's autosave, a service), never changes them. Likewise the memory that the case was brought back from a file.
      row.deletedAt = prev.deletedAt ?? null;
      if (prev.trashAct) row.trashAct = prev.trashAct;
      else delete row.trashAct;
      if (prev.revivedAt !== undefined) row.revivedAt = Math.max(prev.revivedAt, row.revivedAt ?? 0);
      row.syncId = prev.syncId ?? row.syncId;
      row.countedAt = prev.countedAt ?? row.countedAt ?? null;
      // Same for the charge memory: the newest cycle wins, whichever copy holds it.
      row.charge = newerCharge(prev.charge, row.charge);
      // The memory that sharing the case with a team was paid for only ever moves forward too (an undo or a restored version must never make it look unpaid).
      if (prev.teamCharge) row.teamCharge = prev.teamCharge;
      // ...and so does the memory that the case's video was paid for.
      if (prev.videoCharge) row.videoCharge = prev.videoCharge;
      if (prev.videoCleanCharge) row.videoCleanCharge = prev.videoCleanCharge;
      // The studio choices are the dentist's own and are saved by the studio itself: a save of an older copy in memory never takes a newer choice back.
      const studio = mergeVideoStudio(prev.videoStudio, row.videoStudio);
      if (studio) row.videoStudio = studio;
      // The Drive bookkeeping belongs to the database, not to the editor's copy of the case (which may be older than a backup pass).
      row.driveFolderId = prev.driveFolderId ?? row.driveFolderId ?? null;
      row.driveSyncedAt = prev.driveSyncedAt ?? row.driveSyncedAt ?? null;
      // A version is always newer than the one it replaces (a stamp from the notes can be older than a merge that was written meanwhile).
      if (stamp !== null && row.updatedAt <= prev.updatedAt) {
        row.updatedAt = prev.updatedAt + 1;
        c.updatedAt = row.updatedAt;
      }
    }
    if (opts.auto) {
      // What was last edited is what the database held (the copy in memory may be older): a case that is new here has no earlier edit, so it counts as edited at its own time.
      const at = prev ? editedOf(prev) : c.updatedAt;
      setEditedAt(row, at);
      setEditedAt(c, at);
    }
    await db.cases.put(row);
  });
}

export async function getCase(id: string) {
  return db.cases.get(id);
}

export async function listPhotos(caseId: string): Promise<PhotoRecord[]> {
  return db.photos.where('[caseId+order]').between([caseId, -Infinity], [caseId, Infinity]).toArray();
}

/** Duplicate a case. `asTemplate` keeps the clinical structure but drops patient identity & photos. */
export async function duplicateCase(id: string, asTemplate = false): Promise<string | null> {
  const src = await db.cases.get(id);
  if (!src) return null;
  // A copy gets new photo ids, which Google Drive does not know: photos that are still small previews (restored from Drive) must be
  // complete first. Throws `FullPhotosError` (offline, Drive disconnected) without having created anything.
  if (!asTemplate) await (await import('@/features/drive/fullPhotos')).ensureFullPhotos(id);
  const now = Date.now();
  const copy: CaseRecord = {
    ...structuredClone(src),
    // Cases saved before clinical widgets existed have no `widgets` at all.
    widgets: structuredClone(src.widgets ?? {}),
    id: uid(),
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    exportedAt: null,
    driveFolderId: null,
    driveSyncedAt: null,
    // A copy is a new case as far as usage is concerned: its own anonymous id, and not counted yet.
    syncId: crypto.randomUUID(),
    countedAt: null,
    charge: null,
  };
  // A copy is a new case, so nothing is done in it yet: the journey keeps its plan (added stages, owners, notes) but no status, dates or next visit. Same rule for a plain duplicate and for "use as template".
  writeJourney(copy, journeyForCopy(src.journey));
  // ...and no tooth is finished in it either: the dentist's "finished / not finished" corrections are progress, they stay with the case they were made for.
  const planChart = copy.widgets?.teethPlan;
  if (planChart && typeof planChart === 'object' && '_state' in planChart) {
    const { _state: _drop, ...rest } = planChart as Record<string, unknown>;
    copy.widgets.teethPlan = rest;
  }
  // ...nor is a colleague's tooth-chart edit that waits for the lead (a copy is not shared), and the lead's answers to such edits stay with the case they were given for.
  copy.widgets = withoutChartLayer(copy.widgets);
  // ...and the memory of when chips appeared or were removed belongs to the case it was written for: a copy starts without one.
  delete copy.chipLog;
  // A copy must never be able to update (or stop) another patient's page: the page, with its key, stays with the case it was made for.
  delete copy.patientPage;
  delete copy.shareAuto;
  // ...and the patient's agreement to a photo in the chat card belongs to this case's patient: a copy starts without it.
  delete copy.previewPhoto;
  // ...and it is a new case for the page charge too: its own page costs its own case.
  delete copy.patientPageCharge;
  // A copy must never be able to publish over (or stop) another case's team case, and it is a new case for the charge too.
  delete copy.team;
  delete copy.teamCharge;
  // A copy is a new case for the video charge too.
  delete copy.videoCharge;
  delete copy.videoCleanCharge;
  // ...and its pictures have new ids, so the studio choices (which name them) start fresh too.
  delete copy.videoStudio;
  // A template has no photos, so the links of the diagnosis points have nothing to point at; a plain duplicate re-links its own copies below.
  if (asTemplate) delete copy.pointPhotos;
  // ...and a template starts with no choices of finding or problem: they belong to the patient it was made from.
  if (asTemplate) delete copy.pointKinds;
  if (asTemplate) delete copy.problemPlans;
  // ...and so does the "which problem is this step for" of its steps (it names the problems of that patient).
  if (asTemplate && copy.journey?.for) {
    const { for: _links, ...rest } = copy.journey;
    writeJourney(copy, rest);
  }
  if (asTemplate) delete copy.orthoGrowth;
  // ...and has no photos, so no visits of the photo phases either.
  if (asTemplate) delete copy.visits;
  if (asTemplate) {
    copy.patient = { name: '', age: '', dob: '', gender: '', cc: '', fileNo: '' };
    copy.heroId = null;
    copy.beforeIds = [];
    copy.afterIds = [];
    copy.tags = copy.tags.filter((t) => t !== 'template');
  } else {
    copy.patient = { ...copy.patient, name: copy.patient.name ? `${copy.patient.name} (copy)` : '' };
  }
  await db.transaction('rw', db.cases, db.photos, async () => {
    await db.cases.add(copy);
    if (!asTemplate) {
      const photos = await listPhotos(id);
      const idMap = new Map<string, string>();
      for (const p of photos) idMap.set(p.id, uid());
      for (const p of photos) {
        // A copy's photos are new photos: their own stamps, and not on Drive yet. A before/after picture points at the COPIES of its two photos.
        const composite = p.composite ? { ...p.composite, leftId: idMap.get(p.composite.leftId) ?? p.composite.leftId, rightId: idMap.get(p.composite.rightId) ?? p.composite.rightId } : undefined;
        await db.photos.add({ ...withoutTiny(p), ...(composite ? { composite } : {}), id: idMap.get(p.id)!, caseId: copy.id, driveFileId: null, driveSyncedAt: null, driveSig: null, updatedAt: now });
      }
      copy.heroId = copy.heroId ? idMap.get(copy.heroId) ?? null : null;
      copy.beforeIds = copy.beforeIds.map((x) => idMap.get(x)!).filter(Boolean);
      copy.afterIds = copy.afterIds.map((x) => idMap.get(x)!).filter(Boolean);
      // The photos of the steps are copied too, so the copy's steps link to the copies.
      writeJourney(copy, remapStepPhotos(copy.journey, src.journey, idMap));
      // ...and so are the photos of the diagnosis points.
      writePointPhotos(copy, remapPointPhotos(src.pointPhotos, idMap));
      await db.cases.put(copy);
    }
  });
  // A copy of the made-up sample is a sample too (see features/sample): it announces nothing.
  if (!isSample(copy)) {
    void trackCaseCreated(copy);
    void trackFeature(asTemplate ? 'template' : 'duplicate', copy.specialty);
  }
  return copy.id;
}

// Moving to the trash and bringing back count as changes: they stamp `updatedAt` so that a copy of the case from another place
// (a backup file, Google Drive) can tell which state is the newer one, and they leave their own stamp (`trashAct`) so that the trash state is
// decided by the dentist's last action alone, not by whichever copy was saved later. The times never go backwards (a clock that runs behind must
// not make the action look older than what this device has already seen or sent).
function trashed(c: CaseRecord, on: boolean, now: number): number {
  const at = Math.max(now, (c.trashAct?.at ?? 0) + 1);
  c.deletedAt = on ? at : null;
  c.updatedAt = Math.max(at, c.updatedAt + 1, (c.driveSyncedAt ?? 0) + 1);
  c.trashAct = { at, on };
  return at;
}
/** What the trash functions below tell the other devices once the local change is done (the case's anonymous id and the very stamp the action wrote). */
type Told = { syncId: string | undefined; at: number };
const tell = (told: Told[], on: boolean): void => told.forEach((t) => signalCase(t.syncId, on ? 'trashed' : 'restored', t.at));
async function trashOne(id: string, on: boolean): Promise<void> {
  const now = Date.now();
  const told: Told[] = [];
  await db.cases.where('id').equals(id).modify((c) => {
    const at = trashed(c, on, now);
    // the sample was never on another device: nothing to tell
    if (!isSample(c)) told.push({ syncId: c.syncId, at });
  });
  tell(told, on);
}
async function trashMany(ids: string[], on: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const now = Date.now();
  const told: Told[] = [];
  const n = await db.transaction('rw', db.cases, () =>
    db.cases.where('id').anyOf(ids).modify((c) => {
      const at = trashed(c, on, now);
      if (!isSample(c)) told.push({ syncId: c.syncId, at });
    }),
  );
  // Only after the transaction is in: a rolled-back change must not be announced.
  tell(told, on);
  return n;
}
export async function trashCase(id: string) {
  await trashOne(id, true);
}
export async function restoreCase(id: string) {
  await trashOne(id, false);
}
/** Move several cases to the trash in ONE transaction: all of them, or (on an error) none. Returns how many moved. */
export function trashCases(ids: string[]): Promise<number> {
  return trashMany(ids, true);
}
/** Bring several cases back from the trash in ONE transaction. Returns how many came back. */
export function restoreCases(ids: string[]): Promise<number> {
  return trashMany(ids, false);
}
/** How long a deletion waits for the server to switch a shared link off before it moves on (an offline phone must not hold the dentist up). */
const REVOKE_WAIT_MS = 4000;

/**
 * Switch off the shared links of a case (best effort), then forget them on this device. Any failure (offline, signed out, server error) is ignored:
 * the deletion never waits long for it, and a link that could not be revoked dies by itself within 7 days.
 */
async function revokeSharesOf(caseId: string): Promise<void> {
  try {
    const { loadShares, forgetShare } = await import('@/features/share/store');
    const shares = await loadShares(caseId);
    if (!shares.length) return;
    const { revokeShare } = await import('@/features/share/api');
    await Promise.all(
      shares.map(async (s) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([revokeShare(s.shareId), new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('timeout')), REVOKE_WAIT_MS)))]);
        } catch {
          /* could not reach the server: the link dies by itself */
        } finally {
          clearTimeout(timer);
          await forgetShare(caseId, s.shareId).catch(() => undefined);
        }
      }),
    );
  } catch {
    /* never blocks a deletion */
  }
}

/**
 * Switch off the patient page of a case that is being deleted for good (best effort, like the shared links): the page is the patient's, and it must not
 * outlive the case. Any failure is ignored and the wait is short; a page that could not be stopped dies by itself within 90 days.
 */
async function stopPatientPageOf(page: CaseRecord['patientPage']): Promise<void> {
  if (!page) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { stopQuietly } = await import('@/features/patientPage/service');
    await Promise.race([stopQuietly(page), new Promise<void>((done) => (timer = setTimeout(done, REVOKE_WAIT_MS)))]);
  } catch {
    /* never blocks a deletion */
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Switch off the team sharing of a case that is being deleted for good (best effort, like the patient page): the shared copy holds the patient's case and must
 * not outlive it. Any failure is ignored and the wait is short; a share that could not be stopped dies by itself after 180 quiet days.
 */
async function stopTeamShareOf(team: CaseRecord['team']): Promise<void> {
  if (!team) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { stopQuietly } = await import('@/features/team/lead/share');
    await Promise.race([stopQuietly(team), new Promise<void>((done) => (timer = setTimeout(done, REVOKE_WAIT_MS)))]);
  } catch {
    /* never blocks a deletion */
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Delete cases, their photos and their saved versions for good, in ONE transaction. Each deleted case and each of its photos
 * leaves a tombstone (a note that it is gone, so a restore or sync from another copy cannot bring it back). Returns how many
 * cases were deleted.
 */
export async function deleteCasesForever(ids: string[], opts: { trashDriveFolder?: boolean; quiet?: boolean } = {}): Promise<number> {
  if (ids.length === 0) return 0;
  let rows: CaseRecord[] = [];
  let stamps = new Map<string, number>();
  await db.transaction('rw', db.cases, db.photos, db.snapshots, db.tombstones, async () => {
    rows = (await db.cases.bulkGet(ids)).filter((r): r is CaseRecord => !!r);
    const now = Date.now();
    // The note must be newer than the case's last change and than the moment it was brought back from a file, even when that was a moment ago (or the clock is a little behind).
    const at = new Map(rows.map((r) => [r.id, Math.max(now, r.updatedAt + 1, (r.revivedAt ?? 0) + 1)]));
    stamps = at;
    // `trashDriveFolder`: the dentist also chose to move the patient's folder in Google Drive to the bin; it travels with the deletion.
    // The made-up sample was never anywhere else, so no deletion note is written for it (a note would travel to the backup).
    const samples = new Set(rows.filter(isSample).map((r) => r.id));
    const notes: Tombstone[] = rows.filter((r) => !samples.has(r.id)).map((r) => ({ id: tombstoneId('case', r.id), kind: 'case', refId: r.id, caseId: r.id, at: at.get(r.id)!, ...(opts.trashDriveFolder ? { trashDriveFolder: true } : {}) }));
    // Only the photos' keys are read here (never the pictures).
    for (const caseId of ids) {
      if (samples.has(caseId)) continue;
      for (const photoId of (await db.photos.where('caseId').equals(caseId).primaryKeys()) as string[]) {
        notes.push({ id: tombstoneId('photo', photoId), kind: 'photo', refId: photoId, caseId, at: at.get(caseId) ?? now });
      }
    }
    await db.photos.where('caseId').anyOf(ids).delete();
    await db.snapshots.where('caseId').anyOf(ids).delete();
    await db.cases.bulkDelete(ids);
    if (notes.length) await db.tombstones.bulkPut(notes);
  });
  // The other devices are told at once (the case's anonymous id and the very time the deletion note carries), before the slower clean-up below. `quiet`: the
  // automatic 30-day purge is nobody's action and every device purges by itself.
  if (!opts.quiet) for (const row of rows) if (!isSample(row)) signalCase(row.syncId, 'deleted', stamps.get(row.id)!);
  // What this device remembered about files saved to Google Drive for these cases goes with them (the files in Drive are the dentist's own and stay).
  await db.kv.bulkDelete(ids.map(exportKey)).catch(() => undefined);
  // So do the finished files kept on this device for these cases (patient data must not outlive the case).
  await Promise.all(ids.map((id) => dropKept(id)));
  // The shared links of these cases are switched off on the server (best effort: offline or any failure never blocks the deletion), then forgotten here.
  await Promise.all(ids.map((id) => revokeSharesOf(id)));
  // The same for the patients' pages of these cases.
  await Promise.all(rows.map((row) => stopPatientPageOf(row.patientPage)));
  // ...and the team cases: a deleted case must not stay shared with colleagues.
  await Promise.all(rows.map((row) => stopTeamShareOf(row.team)));
  // Only a real deletion is reported (moving to the trash is not).
  for (const row of rows) void trackCaseDeleted(row);
  return rows.length;
}
export async function deleteCaseForever(id: string, opts: { trashDriveFolder?: boolean } = {}) {
  await deleteCasesForever([id], opts);
}
/** Delete everything that is in the trash. Returns how many cases were deleted. */
export async function emptyTrash(opts: { trashDriveFolder?: boolean } = {}): Promise<number> {
  const ids = (await db.cases.filter((c) => !!c.deletedAt).primaryKeys()) as string[];
  return deleteCasesForever(ids, opts);
}
/** Trash is kept for 30 days. */
export async function purgeTrash() {
  const cutoff = Date.now() - 30 * 86400_000;
  const old = (await db.cases.filter((c) => !!c.deletedAt && c.deletedAt < cutoff).primaryKeys()) as string[];
  await deleteCasesForever(old, { quiet: true });
}

/* ---------- Version history ---------- */
export const MAX_SNAPSHOTS = 20;
export async function snapshot(c: CaseRecord, label: string) {
  const s: Snapshot = { id: uid(), caseId: c.id, at: Date.now(), label, data: structuredClone(c) };
  await db.snapshots.add(s);
  const all = await db.snapshots.where('caseId').equals(c.id).sortBy('at');
  if (all.length > MAX_SNAPSHOTS) await db.snapshots.bulkDelete(all.slice(0, all.length - MAX_SNAPSHOTS).map((x) => x.id));
}
export async function listSnapshots(caseId: string) {
  return (await db.snapshots.where('caseId').equals(caseId).sortBy('at')).reverse();
}
