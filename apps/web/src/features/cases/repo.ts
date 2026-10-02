import { db } from '@/storage/db';
import type { CaseRecord, OutputSettings, PhotoRecord, Snapshot } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { uid } from '@/lib/text';
import { newerCharge } from '@/domain/charge';
import { trackCaseCreated, trackCaseDeleted, trackFeature } from '@/features/sync/caseEvents';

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

export function blankCase(sp: Specialty, defaults?: Partial<Pick<CaseRecord, 'doctor' | 'output' | 'notes'>>): CaseRecord {
  const now = Date.now();
  return {
    id: uid(),
    specialty: sp.id,
    status: 'draft',
    patient: { name: '', age: '', dob: '', gender: '', cc: '', fileNo: '' },
    doctor: defaults?.doctor ?? '',
    casetype: sp.caseTypes[0] ?? '',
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

export async function saveCase(c: CaseRecord) {
  c.updatedAt = Date.now();
  const row = structuredClone(c);
  await db.transaction('rw', db.cases, async () => {
    // The anonymous sync id and the "already counted" stamp only ever move forward: an older copy of the case
    // (undo, a restored version) must never wipe them from the database.
    const prev = await db.cases.get(c.id);
    if (prev) {
      row.syncId = prev.syncId ?? row.syncId;
      row.countedAt = prev.countedAt ?? row.countedAt ?? null;
      // Same for the charge memory: the newest cycle wins, whichever copy holds it.
      row.charge = newerCharge(prev.charge, row.charge);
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
      for (const p of photos) {
        const nid = uid();
        idMap.set(p.id, nid);
        await db.photos.add({ ...p, id: nid, caseId: copy.id, driveFileId: null });
      }
      copy.heroId = copy.heroId ? idMap.get(copy.heroId) ?? null : null;
      copy.beforeIds = copy.beforeIds.map((x) => idMap.get(x)!).filter(Boolean);
      copy.afterIds = copy.afterIds.map((x) => idMap.get(x)!).filter(Boolean);
      await db.cases.put(copy);
    }
  });
  void trackCaseCreated(copy);
  void trackFeature(asTemplate ? 'template' : 'duplicate', copy.specialty);
  return copy.id;
}

export async function trashCase(id: string) {
  await db.cases.update(id, { deletedAt: Date.now() });
}
export async function restoreCase(id: string) {
  await db.cases.update(id, { deletedAt: null });
}
/** Move several cases to the trash in ONE transaction: all of them, or (on an error) none. Returns how many moved. */
export async function trashCases(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const at = Date.now();
  return db.transaction('rw', db.cases, () => db.cases.where('id').anyOf(ids).modify({ deletedAt: at }));
}
/** Bring several cases back from the trash in ONE transaction. Returns how many came back. */
export async function restoreCases(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  return db.transaction('rw', db.cases, () => db.cases.where('id').anyOf(ids).modify({ deletedAt: null }));
}
/** Delete cases, their photos and their saved versions for good, in ONE transaction. Returns how many were deleted. */
export async function deleteCasesForever(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = (await db.cases.bulkGet(ids)).filter((r): r is CaseRecord => !!r);
  await db.transaction('rw', db.cases, db.photos, db.snapshots, async () => {
    await db.photos.where('caseId').anyOf(ids).delete();
    await db.snapshots.where('caseId').anyOf(ids).delete();
    await db.cases.bulkDelete(ids);
  });
  // Only a real deletion is reported (moving to the trash is not).
  for (const row of rows) void trackCaseDeleted(row);
  return rows.length;
}
export async function deleteCaseForever(id: string) {
  await deleteCasesForever([id]);
}
/** Delete everything that is in the trash. Returns how many cases were deleted. */
export async function emptyTrash(): Promise<number> {
  const ids = (await db.cases.filter((c) => !!c.deletedAt).primaryKeys()) as string[];
  return deleteCasesForever(ids);
}
/** Trash is kept for 30 days. */
export async function purgeTrash() {
  const cutoff = Date.now() - 30 * 86400_000;
  const old = (await db.cases.filter((c) => !!c.deletedAt && c.deletedAt < cutoff).primaryKeys()) as string[];
  await deleteCasesForever(old);
}

/* ---------- Version history ---------- */
const MAX_SNAPSHOTS = 20;
export async function snapshot(c: CaseRecord, label: string) {
  const s: Snapshot = { id: uid(), caseId: c.id, at: Date.now(), label, data: structuredClone(c) };
  await db.snapshots.add(s);
  const all = await db.snapshots.where('caseId').equals(c.id).sortBy('at');
  if (all.length > MAX_SNAPSHOTS) await db.snapshots.bulkDelete(all.slice(0, all.length - MAX_SNAPSHOTS).map((x) => x.id));
}
export async function listSnapshots(caseId: string) {
  return (await db.snapshots.where('caseId').equals(caseId).sortBy('at')).reverse();
}
