import Dexie from 'dexie';
import { beginBusy } from '@/app/busy';
import { isSample } from '@/features/sample/flag';
import { db, type CaseCaptureDB, type CustomTemplate, type KV, type LearnedItem, type PairItem, type PhotoCorrection } from './db';
import { tombstoneId, type CaseRecord, type PhotoRecord, type Snapshot, type Tombstone } from '@/domain/types';
import {
  caseVsTombstone,
  mergeCase,
  mergeKv,
  mergeLearned,
  mergePair,
  mergePhoto,
  mergeSnapshot,
  mergeTemplate,
  mergeTombstone,
  newCorrections,
  photoVsTombstone,
} from './merge';
import { parseCompositeInfo, parseEditRecipe } from '@casecapture/shared';
import { trackFeature } from '@/features/sync/caseEvents';
import { withoutTiny } from '@/features/photos/tiny';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { unreadableOf } from '@/features/photos/health/probe';
import { deviceKnownStuck, requestHealthCheck } from '@/features/photos/health/signal';

interface Manifest {
  app: 'casecapture';
  version: number;
  exportedAt: number;
}

/** The handful of JSZip methods we use — kept local so this file never needs a static (interop-sensitive) import of the `jszip` package. */
interface ZipReader {
  file(name: string): { async(type: 'text'): Promise<string>; async(type: 'arraybuffer'): Promise<ArrayBuffer> } | null;
}

type PhotoMeta = Omit<PhotoRecord, 'blob' | 'thumb' | 'orig' | 'tiny' | 'tinyType' | 'tinyOf'>;

/**
 * Settings keys that belong to ONE device and ONE Google account and must never travel in a backup (file or Drive): the Google
 * sign-in tokens and the Drive bookkeeping all start with "drive.". A .ccbackup file is kept anywhere the dentist likes, so a
 * refresh token inside it would be a leaked key. The "Your cases" box also keeps two small notes that only make sense on the
 * device that made them under "hero." (the credits bar scale and the week-streak rebuild marker). The weekly streak itself
 * ("engage.weeks") is plain data and DOES travel with the dentist.
 * Share links keep their keys under "share." (features/share/store.ts): a key in a backup would open the patient's shared page for whoever finds the backup.
 * The team preview keeps what the dentist did in its made-up shared cases under "team." (features/team/store.ts): sample data that exists only on this device and never belongs in a backup.
 * The account-preferences mirror keeps its own notes under "mirror." (when each value was last agreed with the server, and the copy of the old settings a device keeps once): they only
 * make sense on the device that made them.
 * Change notes keep this device's emergency switch under "sync.notes" (features/syncnotes): a choice about THIS device only (its counter and clock live under "drive.notes.").
 */
export const DEVICE_ONLY_PREFIXES: readonly string[] = ['drive.', 'hero.', 'mirror.', 'share.', 'team.', 'sample.cue.', 'sync.notes', 'diagnostics.'];
export const isDeviceOnlyKey = (key: string): boolean => DEVICE_ONLY_PREFIXES.some((p) => key.startsWith(p));

/**
 * The key ranges that are NOT device-only (the gaps between the device-only prefixes), open at both ends, so a read of the settings table skips the device-only rows without
 * loading them. Those include the exported files kept for a moment (`drive.exportStash.<caseId>`: tens of MB of Blobs, each one a separate file on Chrome) and every remembered Drive id.
 */
export function libraryKeyRanges(prefixes: readonly string[] = DEVICE_ONLY_PREFIXES): [string, string][] {
  // (A prefix inside another one adds nothing.)
  const sorted = [...new Set(prefixes)].sort().filter((p, _i, all) => !all.some((q) => q !== p && p.startsWith(q)));
  const ranges: [string, string][] = [];
  let lower = Dexie.minKey as unknown as string;
  for (const p of sorted) {
    ranges.push([lower, p]);
    lower = `${p}\uffff`;
  }
  ranges.push([lower, Dexie.maxKey as unknown as string]);
  return ranges;
}

/** What the Drive library file and the .ccbackup file share: everything that is not a case, a photo or a deletion note. */
export interface LibraryData {
  learned: LearnedItem[];
  pairs: PairItem[];
  corrections: PhotoCorrection[];
  templates: CustomTemplate[];
  kv: KV[];
}

export async function readLibraryData(): Promise<LibraryData> {
  // Only the settings rows that travel are read (never the device-only ones: see `libraryKeyRanges`); the filter stays as the safety net.
  const [learned, pairs, corrections, templates, kv] = await Promise.all([
    db.learned.toArray(),
    db.pairs.toArray(),
    db.corrections.toArray(),
    db.templates.toArray(),
    // (One query per range: a single query over several ranges lands on the first row of every gap between them, which is a device-only row.)
    Promise.all(libraryKeyRanges().map(([from, to]) => db.kv.where('key').between(from, to, false, false).toArray())),
  ]);
  return { learned, pairs, corrections, templates, kv: kv.flat().filter((row) => !isDeviceOnlyKey(row.key)) };
}

/** The Drive bookkeeping of a case or photo (which Drive folder or file it lives in, when it was copied): only true for the device and the Drive account it was made on. */
function withoutDriveBookkeeping<T extends { driveFolderId?: unknown; driveFileId?: unknown; driveSyncedAt?: unknown; driveSig?: unknown; dirty?: unknown }>(row: T): T {
  const { driveFolderId: _a, driveFileId: _b, driveSyncedAt: _c, driveSig: _d, dirty: _e, ...rest } = row;
  return rest as T;
}

/**
 * Package everything in IndexedDB into one .ccbackup (zip) file: cases, photos (metadata + binary blobs),
 * learning data, custom templates, version snapshots and app settings. Nothing ever leaves the device
 * except through this file, which the dentist stores wherever they like (e.g. their own Google Drive).
 */
export async function exportBackup(opts: { onProgress?: (done: number, total: number) => void } = {}): Promise<Blob> {
  const endBusy = beginBusy('backup');
  try {
    return await buildBackup(opts);
  } finally {
    endBusy();
  }
}

/** How many pictures are tested at a time (their rows are read a page at a time, never all at once). */
const READABLE_PAGE = 24;

/**
 * Every stored picture must be readable before a backup file is made: a file written while the device cannot open its pictures would be missing them (or
 * fail half way with a raw error). Throws `PicturesUnreadableError`, and asks for a health check, at the first picture that cannot be opened.
 */
async function assertPicturesReadable(): Promise<void> {
  const keys = (await db.photos.toCollection().primaryKeys()) as string[];
  if (!keys.length) return;
  if (deviceKnownStuck()) {
    requestHealthCheck('backup');
    throw new PicturesUnreadableError();
  }
  for (let i = 0; i < keys.length; i += READABLE_PAGE) {
    const rows = (await db.photos.bulkGet(keys.slice(i, i + READABLE_PAGE))).filter((r): r is PhotoRecord => !!r);
    const bad = await unreadableOf(rows);
    if (bad.length) {
      requestHealthCheck('backup');
      throw new PicturesUnreadableError(bad);
    }
  }
}

async function buildBackup(opts: { onProgress?: (done: number, total: number) => void }): Promise<Blob> {
  // Photos restored from Google Drive may still be small previews (`pending`): the file must hold the real images, so they are
  // downloaded first (with progress), or the export stops with a clear message. Nothing is ever written with a stand-in picture.
  const { ensureAllFullPhotos, FullPhotosError } = await import('@/features/drive/fullPhotos');
  await ensureAllFullPhotos(opts.onProgress);
  await assertPicturesReadable();

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  const [allCases, allSnapshots, allPhotos, tombstones, { learned, pairs, corrections, kv, templates }] = await Promise.all([
    db.cases.toArray(),
    db.snapshots.toArray(),
    db.photos.toArray(),
    db.tombstones.toArray(),
    readLibraryData(),
  ]);

  // The made-up sample case is nobody's patient: it is left out of a backup file (features/sample).
  const sampleIds = new Set(allCases.filter(isSample).map((c) => c.id));
  const cases = allCases.filter((c) => !sampleIds.has(c.id));
  const snapshots = allSnapshots.filter((x) => !sampleIds.has(x.caseId));
  const photos = allPhotos.filter((p) => !sampleIds.has(p.caseId));

  const stillPending = photos.filter((p) => p.pending).length;
  if (stillPending > 0) throw new FullPhotosError('failed', stillPending);

  const manifest: Manifest = { app: 'casecapture', version: 1, exportedAt: Date.now() };
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file('cases.json', JSON.stringify(cases.map(withoutDriveBookkeeping)));
  zip.file('learned.json', JSON.stringify(learned));
  zip.file('pairs.json', JSON.stringify(pairs));
  zip.file('corrections.json', JSON.stringify(corrections));
  zip.file('kv.json', JSON.stringify(kv));
  zip.file('templates.json', JSON.stringify(templates));
  zip.file('snapshots.json', JSON.stringify(snapshots));
  // The dentist's "also bin the Drive folder" choice belongs to this device and this moment: never written to a backup file.
  zip.file('tombstones.json', JSON.stringify(tombstones.map(({ trashDriveFolder: _choice, ...note }) => note)));

  const photoMeta: PhotoMeta[] = photos.map(({ blob: _blob, thumb: _thumb, orig: _orig, ...meta }) => withoutDriveBookkeeping(meta));
  zip.file('photos.json', JSON.stringify(photoMeta));

  const photosDir = zip.folder('photos')!;
  for (const p of photos) {
    photosDir.file(`${p.id}.bin`, p.blob);
    photosDir.file(`${p.id}.thumb.bin`, p.thumb);
    // The untouched original of an edited photo (so it can be edited again or reset after a restore).
    if (p.orig) photosDir.file(`${p.id}.orig.bin`, p.orig);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  void trackFeature('backup');
  return blob;
}

/**
 * Combine library data that came from somewhere else (a .ccbackup file, the Google Drive library file) with this device's own,
 * by the rules in `merge.ts`: nothing the dentist built up here is overwritten. Call it inside a transaction over `learned`, `pairs`,
 * `corrections`, `kv` and `templates`. Returns how many rows were written.
 */
export async function mergeLibraryData(data: LibraryData, database: CaseCaptureDB = db): Promise<number> {
  let written = 0;
  for (const tpl of data.templates) {
    const merged = mergeTemplate(await database.templates.get(tpl.id), tpl);
    if (merged) {
      await database.templates.put(merged);
      written++;
    }
  }
  for (const it of data.learned) {
    const merged = mergeLearned(await database.learned.get(it.id), it);
    if (merged) {
      await database.learned.put(merged);
      written++;
    }
  }
  for (const pr of data.pairs) {
    const merged = mergePair(await database.pairs.get(pr.id), pr);
    if (merged) {
      await database.pairs.put(merged);
      written++;
    }
  }
  for (const kvRow of data.kv) {
    if (isDeviceOnlyKey(kvRow.key)) continue;
    const merged = mergeKv(await database.kv.get(kvRow.key), kvRow);
    if (merged) {
      await database.kv.put(merged);
      written++;
    }
  }
  const fresh = newCorrections(await database.corrections.toArray(), data.corrections);
  if (fresh.length) {
    await database.corrections.bulkAdd(fresh);
    written += fresh.length;
  }
  return written;
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}
/** `CaseCapture-backup-YYYY-MM-DD.ccbackup` */
export function backupFileName(): string {
  const d = new Date();
  return `CaseCapture-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.ccbackup`;
}

async function readJson<T>(zip: ZipReader, name: string, fallback: T): Promise<T> {
  const f = zip.file(name);
  if (!f) return fallback;
  return JSON.parse(await f.async('text')) as T;
}

/** Restore a `.ccbackup` file. Cases already on the device are kept unless the backup has a newer copy. */
export async function importBackup(file: Blob): Promise<{ cases: number }> {
  const endBusy = beginBusy('backup');
  try {
    return await readBackup(file);
  } finally {
    endBusy();
  }
}

async function readBackup(file: Blob): Promise<{ cases: number }> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(file);

  const manifest = await readJson<Partial<Manifest> | null>(zip, 'manifest.json', null);
  if (!manifest || manifest.app !== 'casecapture') {
    throw new Error('This file is not a CaseCapture backup.');
  }

  // Cases and photos from a file are copies from another place: whatever it says about Drive (older files kept it) is not true for this device.
  const [casesIn, learned, pairs, corrections, kvIn, templates, snapshots, photoMetaIn, tombstoneRows] = await Promise.all([
    readJson<CaseRecord[]>(zip, 'cases.json', []),
    readJson<LearnedItem[]>(zip, 'learned.json', []),
    readJson<PairItem[]>(zip, 'pairs.json', []),
    readJson<PhotoCorrection[]>(zip, 'corrections.json', []),
    readJson<KV[]>(zip, 'kv.json', []),
    readJson<CustomTemplate[]>(zip, 'templates.json', []),
    readJson<Snapshot[]>(zip, 'snapshots.json', []),
    readJson<PhotoMeta[]>(zip, 'photos.json', []),
    readJson<Tombstone[]>(zip, 'tombstones.json', []),
  ]);
  const cases = casesIn.map(withoutDriveBookkeeping);
  // The device-only display copy of a thumbnail is never taken over from a file (it would belong to another device's thumbnail).
  const photoMeta = photoMetaIn.map((m) => withoutTiny(withoutDriveBookkeeping(m) as PhotoMeta & { tiny?: unknown; tinyType?: unknown; tinyOf?: unknown }) as PhotoMeta);
  // Sign-in keys and Drive bookkeeping of the device the file came from (older files kept them) are never taken over.
  const kv = kvIn.filter((row) => !isDeviceOnlyKey(row.key));
  // Files from before deletions were recorded have no tombstones.json; ignore any row that is not a well-formed note.
  const tombstones = tombstoneRows
    .filter((t) => t && (t.kind === 'case' || t.kind === 'photo') && typeof t.id === 'string' && typeof t.refId === 'string' && typeof t.at === 'number' && t.id === tombstoneId(t.kind, t.refId))
    // A file can never ask this device to bin a folder in Drive: that choice is only ever made by the dentist, on this device.
    .map(({ trashDriveFolder: _choice, ...note }) => note);

  const photos: PhotoRecord[] = [];
  for (const meta of photoMeta) {
    const blobFile = zip.file(`photos/${meta.id}.bin`);
    const thumbFile = zip.file(`photos/${meta.id}.thumb.bin`);
    if (!blobFile || !thumbFile) continue;
    const [blobData, thumbData] = await Promise.all([blobFile.async('arraybuffer'), thumbFile.async('arraybuffer')]);
    const rec: PhotoRecord = {
      ...meta,
      blob: new Blob([blobData], { type: meta.mime }),
      thumb: new Blob([thumbData], { type: meta.mime }),
    };
    // Edit details are read tolerantly, and only kept together with the original they belong to (files from before the photo editor have neither).
    const origFile = zip.file(`photos/${meta.id}.orig.bin`);
    const edit = parseEditRecipe(meta.edit);
    delete rec.edit;
    delete rec.composite;
    if (origFile && edit) {
      rec.orig = new Blob([await origFile.async('arraybuffer')], { type: meta.mime });
      rec.edit = edit;
    }
    const composite = parseCompositeInfo(meta.composite);
    if (composite) rec.composite = composite;
    photos.push(rec);
  }

  let added = 0;
  await db.transaction(
    'rw',
    [db.cases, db.photos, db.snapshots, db.learned, db.pairs, db.corrections, db.kv, db.templates, db.tombstones],
    async () => {
      // 1. Deletions first. A note that something was deleted for good is kept (it keeps the item from coming back later) and
      //    applied to what is on the device (a case the dentist brought back from a file after the deletion is the one exception).
      const notes = new Map((await db.tombstones.toArray()).map((t) => [t.id, t]));
      const deadCases = new Set<string>();
      for (const incoming of tombstones) {
        const note = mergeTombstone(notes.get(incoming.id), incoming);
        if (!note) continue;
        if (note.kind === 'case') {
          const local = await db.cases.get(note.refId);
          if (local) {
            if (caseVsTombstone(local, note) === 'case') continue;
            await db.photos.where('caseId').equals(note.refId).delete();
            await db.snapshots.where('caseId').equals(note.refId).delete();
            await db.cases.delete(note.refId);
          }
          deadCases.add(note.refId);
        } else {
          const local = await db.photos.get(note.refId);
          if (local) {
            if (photoVsTombstone(local, note) === 'photo') continue;
            await db.photos.delete(note.refId);
          }
        }
        await db.tombstones.put(note);
        notes.set(note.id, note);
      }

      // 2. Cases. A case the file itself says was deleted (its own note is newer than the case) stays deleted, with its photos and versions.
      //    Any other case in the file is brought in by the dentist on purpose: when a deletion note exists for it (here, or in the file), the case is
      //    stamped `revivedAt` (later than that note), so no deletion note, here or on another device, takes it away again; the note on this device is removed.
      const fileCaseNotes = new Map(tombstones.filter((t) => t.kind === 'case').map((t) => [t.refId, t]));
      const revived = new Set<string>();
      const now = Date.now();
      for (const c of cases) {
        const note = notes.get(tombstoneId('case', c.id));
        const fileNote = fileCaseNotes.get(c.id);
        if (fileNote && fileNote.at > c.updatedAt && caseVsTombstone(c, fileNote) === 'tombstone') {
          deadCases.add(c.id);
          continue;
        }
        deadCases.delete(c.id); // it survives, so do its photos and versions
        const existing = await db.cases.get(c.id);
        const reviving = !existing && !!note;
        const incoming: CaseRecord = reviving ? { ...c, revivedAt: Math.max(now, note.at + 1, c.revivedAt ?? 0) } : c;
        const merged = mergeCase(existing, incoming);
        if (!merged) continue;
        await db.cases.put(merged);
        if (!existing) added++;
        if (reviving) revived.add(c.id);
        if (note) {
          // Brought back from the file: the old note no longer applies.
          await db.tombstones.delete(note.id);
          notes.delete(note.id);
        }
      }

      // 3. Photos and versions of the cases above.
      for (const p of photos) {
        if (deadCases.has(p.caseId)) continue;
        const note = notes.get(tombstoneId('photo', p.id));
        // (The pictures of a case brought back from the file come back with it: their deletion notes were made when it was deleted.)
        if (!revived.has(p.caseId) && photoVsTombstone(p, note) === 'tombstone') continue;
        const merged = mergePhoto(await db.photos.get(p.id), p);
        if (!merged) continue;
        await db.photos.put(merged);
        if (note) {
          await db.tombstones.delete(note.id);
          notes.delete(note.id);
        }
      }
      for (const s of snapshots) {
        if (deadCases.has(s.caseId)) continue;
        const merged = mergeSnapshot(await db.snapshots.get(s.id), s);
        if (merged) await db.snapshots.put(merged);
      }

      // 4. Templates, learning data, key/value settings and photo corrections never clobber what the dentist built up on this device.
      await mergeLibraryData({ learned, pairs, corrections, templates, kv });
    },
  );

  void trackFeature('restore');
  return { cases: added };
}
