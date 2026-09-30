import { db, type CustomTemplate, type KV, type LearnedItem, type PairItem, type PhotoCorrection } from './db';
import type { CaseRecord, PhotoRecord, Snapshot } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { trackFeature } from '@/features/sync/caseEvents';

interface Manifest {
  app: 'casecapture';
  version: number;
  exportedAt: number;
}

/** The handful of JSZip methods we use — kept local so this file never needs a static (interop-sensitive) import of the `jszip` package. */
interface ZipReader {
  file(name: string): { async(type: 'text'): Promise<string>; async(type: 'arraybuffer'): Promise<ArrayBuffer> } | null;
}

type PhotoMeta = Omit<PhotoRecord, 'blob' | 'thumb'>;

/**
 * Package everything in IndexedDB into one .ccbackup (zip) file: cases, photos (metadata + binary blobs),
 * learning data, custom templates, version snapshots and app settings. Nothing ever leaves the device
 * except through this file, which the dentist stores wherever they like (e.g. their own Google Drive).
 */
export async function exportBackup(): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  const [cases, learned, pairs, corrections, kv, templates, snapshots, photos] = await Promise.all([
    db.cases.toArray(),
    db.learned.toArray(),
    db.pairs.toArray(),
    db.corrections.toArray(),
    db.kv.toArray(),
    db.templates.toArray(),
    db.snapshots.toArray(),
    db.photos.toArray(),
  ]);

  const manifest: Manifest = { app: 'casecapture', version: 1, exportedAt: Date.now() };
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file('cases.json', JSON.stringify(cases));
  zip.file('learned.json', JSON.stringify(learned));
  zip.file('pairs.json', JSON.stringify(pairs));
  zip.file('corrections.json', JSON.stringify(corrections));
  zip.file('kv.json', JSON.stringify(kv));
  zip.file('templates.json', JSON.stringify(templates));
  zip.file('snapshots.json', JSON.stringify(snapshots));

  const photoMeta: PhotoMeta[] = photos.map(({ blob: _blob, thumb: _thumb, ...meta }) => meta);
  zip.file('photos.json', JSON.stringify(photoMeta));

  const photosDir = zip.folder('photos')!;
  for (const p of photos) {
    photosDir.file(`${p.id}.bin`, p.blob);
    photosDir.file(`${p.id}.thumb.bin`, p.thumb);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  void trackFeature('backup');
  return blob;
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
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(file);

  const manifest = await readJson<Partial<Manifest> | null>(zip, 'manifest.json', null);
  if (!manifest || manifest.app !== 'casecapture') {
    throw new Error('This file is not a CaseCapture backup.');
  }

  const [cases, learned, pairs, corrections, kv, templates, snapshots, photoMeta] = await Promise.all([
    readJson<CaseRecord[]>(zip, 'cases.json', []),
    readJson<LearnedItem[]>(zip, 'learned.json', []),
    readJson<PairItem[]>(zip, 'pairs.json', []),
    readJson<PhotoCorrection[]>(zip, 'corrections.json', []),
    readJson<KV[]>(zip, 'kv.json', []),
    readJson<CustomTemplate[]>(zip, 'templates.json', []),
    readJson<Snapshot[]>(zip, 'snapshots.json', []),
    readJson<PhotoMeta[]>(zip, 'photos.json', []),
  ]);

  const photos: PhotoRecord[] = [];
  for (const meta of photoMeta) {
    const blobFile = zip.file(`photos/${meta.id}.bin`);
    const thumbFile = zip.file(`photos/${meta.id}.thumb.bin`);
    if (!blobFile || !thumbFile) continue;
    const [blobData, thumbData] = await Promise.all([blobFile.async('arraybuffer'), thumbFile.async('arraybuffer')]);
    photos.push({
      ...meta,
      blob: new Blob([blobData], { type: meta.mime }),
      thumb: new Blob([thumbData], { type: meta.mime }),
    });
  }

  let added = 0;
  await db.transaction(
    'rw',
    [db.cases, db.photos, db.snapshots, db.learned, db.pairs, db.corrections, db.kv, db.templates],
    async () => {
      for (const c of cases) {
        const existing = await db.cases.get(c.id);
        // Backups from before usage sync have no anonymous id / counted stamp: keep the one on the device, else create one.
        c.syncId ??= existing?.syncId ?? crypto.randomUUID();
        c.countedAt ??= existing?.countedAt ?? null;
        c.charge = newerCharge(existing?.charge, c.charge);
        if (!existing) {
          await db.cases.put(c);
          added++;
        } else if (c.updatedAt > existing.updatedAt) {
          await db.cases.put(c);
        }
      }
      for (const p of photos) {
        const existing = await db.photos.get(p.id);
        if (!existing) await db.photos.put(p);
      }
      for (const s of snapshots) {
        const existing = await db.snapshots.get(s.id);
        if (!existing) await db.snapshots.put(s);
      }
      for (const tpl of templates) {
        const existing = await db.templates.get(tpl.id);
        if (!existing || tpl.updatedAt > existing.updatedAt) await db.templates.put(tpl);
      }
      // Learning data, key/value settings and photo corrections are additive-only: never clobber
      // preferences the dentist has built up locally with older values from the backup.
      for (const it of learned) {
        const existing = await db.learned.get(it.id);
        if (!existing) await db.learned.put(it);
      }
      for (const pr of pairs) {
        const existing = await db.pairs.get(pr.id);
        if (!existing) await db.pairs.put(pr);
        else await db.pairs.put({ ...pr, count: Math.max(pr.count, existing.count) });
      }
      for (const kvRow of kv) {
        const existing = await db.kv.get(kvRow.key);
        if (!existing) await db.kv.put(kvRow);
      }
      if (corrections.length) {
        await db.corrections.bulkAdd(corrections.map(({ id: _id, ...rest }) => rest));
      }
    },
  );

  void trackFeature('restore');
  return { cases: added };
}
