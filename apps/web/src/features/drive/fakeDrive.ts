import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { BackupProvider, PhotoPart, RemoteCaseEntry } from './provider';
import { caseBackupFile, libraryBackupFile } from './serialize';
import type { LibraryData } from '@/storage/backup';

/**
 * Test support: an in-memory "Google Drive" for the restore tests. It stores what the upload engine would write (the case file as
 * JSON, a thumbnail and a full image per photo), lists it like Drive does (times only), can be told to fail, and records every call.
 * The test database cannot keep real Blobs, so a picture is a small object with the two fields the code reads.
 */

export const pic = (size: number, type = 'image/jpeg') => ({ size, type }) as unknown as Blob;

export const makePhoto = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`,
  caseId,
  name: `p${n}.jpg`,
  category: 'extraoral',
  order: n,
  cover: false,
  w: 4,
  h: 3,
  blob: pic(100 + n),
  thumb: pic(10 + n),
  mime: 'image/jpeg',
  createdAt: 1000 + n,
  updatedAt: 1000 + n,
  hash: `${n}`.repeat(16),
  ...over,
});

export const makeCase = (id: string, updatedAt = 5000, over: Partial<CaseRecord> = {}): CaseRecord => ({
  ...blankCase(getSpecialty('endo')),
  id,
  updatedAt,
  createdAt: 1,
  charge: null,
  ...over,
});

export class FakeDrive implements BackupProvider {
  calls: string[] = [];
  cases = new Map<string, { json: string; updatedAt: number; deleted: boolean }>();
  thumbs = new Map<string, Blob>();
  fulls = new Map<string, Blob>();
  origs = new Map<string, Blob>();
  library: string | null = null;
  /** Throws this on the call that `when` matches (consumed `times` times). */
  failures: { when: (call: string) => boolean; error: () => Error; times: number }[] = [];
  /** Runs before a call completes, e.g. to edit the device while a download is going on. */
  before: ((call: string) => Promise<void>) | null = null;
  delay = 0;
  inFlight = 0;
  maxInFlight = 0;

  private store(part: PhotoPart) {
    return part === 'full' ? this.fulls : part === 'orig' ? this.origs : this.thumbs;
  }

  private async enter(call: string) {
    this.calls.push(call);
    await this.before?.(call);
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    const f = this.failures.find((x) => x.times > 0 && x.when(call));
    if (f) {
      f.times--;
      throw f.error();
    }
  }

  /** What the upload engine leaves in Drive for one case. */
  seedCase(c: CaseRecord, photos: PhotoRecord[] = [], opts: { savedAt?: number; withImages?: boolean } = {}) {
    const json = JSON.stringify(caseBackupFile(c, photos, opts.savedAt ?? c.updatedAt));
    this.cases.set(c.id, { json, updatedAt: c.updatedAt, deleted: false });
    if (opts.withImages !== false) {
      for (const p of photos) {
        this.thumbs.set(`${c.id}/${p.id}`, p.thumb);
        this.fulls.set(`${c.id}/${p.id}`, p.blob);
        if (p.orig) this.origs.set(`${c.id}/${p.id}`, p.orig);
      }
    }
  }
  seedDeleted(caseId: string, at: number) {
    this.cases.set(caseId, { json: JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId, deletedAt: at }), updatedAt: at, deleted: true });
  }
  seedRaw(caseId: string, json: string, updatedAt: number) {
    this.cases.set(caseId, { json, updatedAt, deleted: false });
  }
  seedLibrary(data: Partial<LibraryData>) {
    this.library = JSON.stringify(libraryBackupFile({ learned: [], pairs: [], corrections: [], templates: [], kv: [], ...data }, 1));
  }

  async ensureRoot() {
    await this.enter('root');
    return { id: 'root-1', created: false };
  }
  async *listCases(): AsyncGenerator<RemoteCaseEntry> {
    this.calls.push('listCases');
    await this.before?.('listCases');
    const f = this.failures.find((x) => x.times > 0 && x.when('listCases'));
    if (f) {
      f.times--;
      throw f.error();
    }
    for (const [caseId, c] of this.cases) yield { caseId, updatedAt: c.updatedAt, deleted: c.deleted, fileId: `f-${caseId}` };
  }
  async putCase(caseId: string, json: string, meta: { updatedAt: number }) {
    await this.enter(`putCase:${caseId}`);
    this.cases.set(caseId, { json, updatedAt: meta.updatedAt, deleted: false });
    return { folderId: `dir-${caseId}`, fileId: `f-${caseId}` };
  }
  async getCase(caseId: string) {
    await this.enter(`getCase:${caseId}`);
    const c = this.cases.get(caseId);
    return c ? (JSON.parse(c.json) as unknown) : null;
  }
  async putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob) {
    await this.enter(`putPhoto:${caseId}/${photoId}/${part}`);
    this.store(part).set(`${caseId}/${photoId}`, blob);
    return { fileId: `file-${photoId}-${part}` };
  }
  async getPhoto(caseId: string, photoId: string, part: PhotoPart) {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await this.enter(`getPhoto:${caseId}/${photoId}/${part}`);
      return this.store(part).get(`${caseId}/${photoId}`) ?? null;
    } finally {
      this.inFlight--;
    }
  }
  /** A property, so a test can remove it (`drive.listPhotoFiles = undefined`) to act as a provider that cannot index. */
  listPhotoFiles: ((caseId: string, part: PhotoPart) => Promise<Map<string, string>>) | undefined = async (caseId, part) => {
    await this.enter(`listPhotoFiles:${caseId}/${part}`);
    const out = new Map<string, string>();
    for (const key of this.store(part).keys()) {
      const [cid, pid] = key.split('/');
      if (cid === caseId) out.set(pid!, `file-${pid}-${part}`);
    }
    return out;
  };
  async deletePhoto(caseId: string, photoId: string, parts?: PhotoPart[]) {
    await this.enter(parts ? `deletePhoto:${caseId}/${photoId}:${parts.join('+')}` : `deletePhoto:${caseId}/${photoId}`);
    for (const part of parts ?? (['full', 'thumb', 'orig'] as const)) this.store(part).delete(`${caseId}/${photoId}`);
  }
  async markDeleted(caseId: string, at: number) {
    await this.enter(`markDeleted:${caseId}@${at}`);
    this.seedDeleted(caseId, at);
  }
  async putLibrary(json: string) {
    await this.enter('putLibrary');
    this.library = json;
  }
  async getLibrary() {
    await this.enter('getLibrary');
    return this.library ? (JSON.parse(this.library) as unknown) : null;
  }

  fail(match: string | ((c: string) => boolean), error: () => Error, times = 1) {
    this.failures.push({ when: typeof match === 'string' ? (c) => c.startsWith(match) : match, error, times });
  }
  count(prefix: string) {
    return this.calls.filter((c) => c.startsWith(prefix)).length;
  }
}
