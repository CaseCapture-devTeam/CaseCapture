// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthExpired, Cancelled, Offline, QuotaExceeded, RateLimited, ServerError, type SaveExportRequest } from './provider';
import { DRIVE_API, DRIVE_UPLOAD, EXPORTS_FOLDER_NAME, GoogleDriveProvider, MemoryIdCache, RESUMABLE_THRESHOLD, UPLOAD_CHUNK, nameTag } from './google';

/**
 * Exported files in Google Drive, against a small in-memory imitation of the parts of the Drive API the provider uses
 * (search by appProperties, get, create folder, rename, multipart upload, resumable upload sessions with pieces and status).
 */

interface Item {
  id: string;
  name: string;
  mimeType?: string;
  parents: string[];
  appProperties: Record<string, string>;
  trashed: boolean;
  created: number;
  content: Buffer;
  revisions: number;
}
interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer | null;
}
interface Session {
  target: string | null;
  meta: { name: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string> };
  total: number;
  data: Buffer[];
  received: number;
}

class Http {
  items = new Map<string, Item>();
  log: Call[] = [];
  sessions = new Map<string, Session>();
  nextId = 1;
  clock = 1;
  offline = false;
  failures: { when: (c: Call) => boolean; make: () => Response | 'throw' | 'throw-after'; times: number }[] = [];
  /** A piece Google keeps although the answer never arrived. */
  pendingThrowAfter = false;

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    if (this.offline) throw new TypeError('network down');
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? Buffer.from(await new Response(init.body as BodyInit).arrayBuffer()) : null;
    const call: Call = { method, url, headers: Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {})), body };
    this.log.push(call);
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const failure = this.failures.find((f) => f.times > 0 && f.when(call));
    let after = false;
    if (failure) {
      failure.times--;
      const made = failure.make();
      if (made === 'throw') throw new TypeError('network down');
      if (made === 'throw-after') after = true;
      else return made;
    }
    const res = this.handle(call);
    if (after) throw new TypeError('network down (answer lost)');
    return res;
  };

  private json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  }
  private notFound() {
    return this.json({ error: { code: 404, errors: [{ reason: 'notFound' }] } }, 404);
  }
  private view(f: Item) {
    return { id: f.id, name: f.name, trashed: f.trashed, parents: f.parents, appProperties: f.appProperties, webViewLink: f.mimeType === 'application/vnd.google-apps.folder' ? `https://drive.google.com/drive/folders/${f.id}` : `https://drive.google.com/file/d/${f.id}/view` };
  }
  private add(meta: Session['meta'], content: Buffer): Item {
    const id = `id${this.nextId++}`;
    const item: Item = { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], appProperties: meta.appProperties ?? {}, trashed: false, created: this.clock++, content, revisions: 1 };
    this.items.set(id, item);
    return item;
  }

  private handle(call: Call): Response {
    const u = new URL(call.url);
    const where = u.origin + u.pathname;
    const { method, body } = call;

    if (u.searchParams.get('upload_id')) return this.chunk(call, u.searchParams.get('upload_id')!);

    if (where === `${DRIVE_API}/files` && method === 'GET') {
      const q = u.searchParams.get('q') ?? '';
      const wanted = [...q.matchAll(/appProperties has \{ key='((?:[^'\\]|\\.)*)' and value='((?:[^'\\]|\\.)*)' \}/g)].map((x) => [x[1]!.replace(/\\(.)/g, '$1'), x[2]!.replace(/\\(.)/g, '$1')] as const);
      const desc = (u.searchParams.get('orderBy') ?? '').endsWith('desc');
      const all = [...this.items.values()].filter((f) => !f.trashed && wanted.every(([k, v]) => f.appProperties[k] === v)).sort((a, b) => (desc ? b.created - a.created : a.created - b.created));
      const size = Number(u.searchParams.get('pageSize') ?? 100);
      const start = Number(u.searchParams.get('pageToken') ?? 0);
      return this.json({ files: all.slice(start, start + size).map((f) => this.view(f)), ...(start + size < all.length ? { nextPageToken: String(start + size) } : {}) });
    }
    if (where === `${DRIVE_API}/files` && method === 'POST') {
      const meta = JSON.parse(body!.toString('utf8'));
      if ((meta.parents ?? []).some((p: string) => !this.items.get(p) || this.items.get(p)!.trashed)) return this.notFound();
      return this.json(this.view(this.add(meta, Buffer.alloc(0))));
    }
    if (where === `${DRIVE_UPLOAD}/files` && method === 'POST') return this.upload(call, u, null);
    const m = /\/files\/([^/]+)$/.exec(u.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]!);
      const f = this.items.get(id);
      if (!f) return this.notFound();
      if (where.startsWith(DRIVE_UPLOAD) && method === 'PATCH') return this.upload(call, u, f);
      if (method === 'PATCH') {
        const meta = JSON.parse(body!.toString('utf8'));
        if (meta.name) f.name = meta.name;
        if (meta.appProperties) f.appProperties = { ...f.appProperties, ...meta.appProperties };
        return this.json(this.view(f));
      }
      if (method === 'GET') return this.json(this.view(f));
    }
    return this.json({ error: 'unhandled ' + method + ' ' + call.url }, 500);
  }

  private parse(call: Call) {
    const boundary = /boundary=(.+)$/.exec(call.headers['Content-Type']!)![1]!;
    const text = call.body!.toString('latin1');
    const parts = text.split(`--${boundary}`).filter((p) => p.trim() !== '' && p.trim() !== '--');
    const data = (p: string) => p.slice(p.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '');
    return { meta: JSON.parse(Buffer.from(data(parts[0]!), 'latin1').toString('utf8')) as Session['meta'], media: Buffer.from(data(parts[1]!), 'latin1') };
  }

  private upload(call: Call, u: URL, target: Item | null): Response {
    const kind = u.searchParams.get('uploadType');
    if (kind === 'multipart') {
      const { meta, media } = this.parse(call);
      if (target) return this.json(this.finish(target, meta, media));
      if ((meta.parents ?? []).some((p) => !this.items.get(p) || this.items.get(p)!.trashed)) return this.notFound();
      return this.json(this.view(this.add(meta, media)), 200);
    }
    if (kind === 'resumable') {
      const meta = JSON.parse(call.body!.toString('utf8')) as Session['meta'];
      if (!target && (meta.parents ?? []).some((p) => !this.items.get(p) || this.items.get(p)!.trashed)) return this.notFound();
      const id = `s${this.sessions.size + 1}`;
      this.sessions.set(id, { target: target?.id ?? null, meta, total: Number(call.headers['X-Upload-Content-Length']), data: [], received: 0 });
      return new Response(null, { status: 200, headers: { Location: `${DRIVE_UPLOAD}/files?uploadType=resumable&upload_id=${id}` } });
    }
    return this.json({ error: 'bad uploadType' }, 400);
  }

  private finish(target: Item, meta: Session['meta'], content: Buffer) {
    target.name = meta.name ?? target.name;
    target.appProperties = meta.appProperties ?? target.appProperties;
    target.content = content;
    target.revisions++;
    return this.view(target);
  }

  private chunk(call: Call, id: string): Response {
    const s = this.sessions.get(id);
    if (!s) return this.json({ error: { code: 404 } }, 404);
    const range = call.headers['Content-Range']!;
    const query = /^bytes \*\/(\d+)$/.exec(range);
    const range308 = (n: number) => new Response(null, { status: 308, headers: n > 0 ? { Range: `bytes=0-${n - 1}` } : {} });
    if (query) return range308(s.received);
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)!;
    const start = Number(m[1]);
    const end = Number(m[2]) + 1;
    if (start !== s.received) return new Response(null, { status: 416 });
    s.data.push(call.body!);
    s.received = end;
    if (end < s.total) return range308(end);
    const content = Buffer.concat(s.data);
    if (s.target) return this.json(this.finish(this.items.get(s.target)!, s.meta, content));
    return this.json(this.view(this.add(s.meta, content)), 201);
  }

  byProp(cc: string) {
    return [...this.items.values()].filter((f) => f.appProperties.cc === cc);
  }
  creates() {
    return this.log.filter((c) => c.method === 'POST');
  }
  chunks() {
    return this.log.filter((c) => c.method === 'PUT' && /bytes \d/.test(c.headers['Content-Range'] ?? ''));
  }
}

const bytes = (n: number) => {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = (i * 7 + 3) % 251;
  return a;
};
const blobOf = (n: number, type = 'application/pdf') => new Blob([bytes(n)], { type });

let http: Http;
let cache: MemoryIdCache;
let delays: number[];
const make = (over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
  new GoogleDriveProvider({ getToken: async () => 'tok-1', cache, fetch: http.fetch as typeof fetch, sleep: async (ms) => void delays.push(ms), ...over });
let provider: GoogleDriveProvider;
beforeEach(() => {
  http = new Http();
  cache = new MemoryIdCache();
  delays = [];
  provider = make();
});

const req = (over: Partial<SaveExportRequest> = {}): SaveExportRequest => ({
  caseId: 'case-aaaa1111',
  format: 'pdf',
  patientFolderName: 'Ali Hassan - 1234',
  fileName: 'Ali_Hassan_CaseCapture.pdf',
  blob: blobOf(1000),
  mime: 'application/pdf',
  ...over,
});
const folders = () => http.byProp('exportdir');

describe('the folder layout', () => {
  it('makes "CaseCapture exports" > one folder per patient > the file, each tagged, separate from the backup folder', async () => {
    const res = await provider.saveExport(req());
    const roots = http.byProp('exportsroot');
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ name: EXPORTS_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', parents: [] });
    expect(EXPORTS_FOLDER_NAME).toBe('CaseCapture exports');
    expect(http.byProp('root')).toHaveLength(0); // the backup folder is never touched or needed
    expect(folders()).toHaveLength(1);
    expect(folders()[0]).toMatchObject({ name: 'Ali Hassan - 1234', parents: [roots[0]!.id], appProperties: { cc: 'exportdir', caseId: 'case-aaaa1111', nm: nameTag('Ali Hassan - 1234') } });
    const files = http.byProp('export');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'Ali_Hassan_CaseCapture.pdf', mimeType: 'application/pdf', parents: [folders()[0]!.id], appProperties: { cc: 'export', caseId: 'case-aaaa1111', format: 'pdf' } });
    expect(files[0]!.content.length).toBe(1000);
    expect(res).toMatchObject({ fileId: files[0]!.id, folderId: folders()[0]!.id, folderLink: `https://drive.google.com/drive/folders/${folders()[0]!.id}`, webViewLink: expect.stringContaining(files[0]!.id), rootFolderId: roots[0]!.id });
  });

  it('puts every format of a case in the same folder, and every case in its own, under ONE exports folder', async () => {
    await provider.saveExport(req({ format: 'pdf' }));
    await provider.saveExport(req({ format: 'pptx', fileName: 'Ali.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
    await provider.saveExport(req({ format: 'html', fileName: 'Ali.html', mime: 'text/html', blob: blobOf(300, 'text/html') }));
    await provider.saveExport(req({ caseId: 'case-bbbb2222', patientFolderName: 'Mona Said' }));
    expect(http.byProp('exportsroot')).toHaveLength(1);
    expect(folders().map((f) => f.name).sort()).toEqual(['Ali Hassan - 1234', 'Mona Said']);
    const ali = folders().find((f) => f.appProperties.caseId === 'case-aaaa1111')!;
    expect(http.byProp('export').filter((f) => f.parents[0] === ali.id).map((f) => f.appProperties.format).sort()).toEqual(['html', 'pdf', 'pptx']);
    expect(http.byProp('export').find((f) => f.appProperties.format === 'html')!.mimeType).toBe('text/html');
  });

  it('two different cases with the same patient name get distinct folders (a short piece of the case id is added)', async () => {
    await provider.saveExport(req({ caseId: 'case-aaaa1111', patientFolderName: 'Ali Hassan' }));
    await provider.saveExport(req({ caseId: 'case-bbbb2222', patientFolderName: 'Ali Hassan' }));
    const names = folders().map((f) => f.name).sort();
    expect(names).toEqual(['Ali Hassan', 'Ali Hassan (case)'].sort());
    // A third one with the same name and the same first letters still gets its own.
    await provider.saveExport(req({ caseId: 'case-cccc3333', patientFolderName: 'Ali Hassan' }));
    expect(new Set(folders().map((f) => f.name.toLowerCase())).size).toBe(3);
    // Saving the second case again does not rename or duplicate it.
    await provider.saveExport(req({ caseId: 'case-bbbb2222', patientFolderName: 'Ali Hassan' }));
    expect(folders()).toHaveLength(3);
  });
});

describe('finding things again', () => {
  it('re-saving the same format updates the same file (a new version), with no create call', async () => {
    const first = await provider.saveExport(req({ blob: blobOf(100) }));
    const creates = http.creates().length;
    const second = await provider.saveExport(req({ blob: blobOf(200) }));
    expect(second.fileId).toBe(first.fileId);
    expect(second.folderId).toBe(first.folderId);
    expect(http.byProp('export')).toHaveLength(1);
    expect(http.items.get(first.fileId)!.content.length).toBe(200);
    expect(http.items.get(first.fileId)!.revisions).toBe(2);
    expect(http.creates().length).toBe(creates);
    expect(http.log.some((c) => c.method === 'PATCH' && c.url.includes(`/upload/drive/v3/files/${first.fileId}`))).toBe(true);
  });

  it('a new device (nothing remembered) finds the folder and the file by their tags instead of making copies', async () => {
    const first = await provider.saveExport(req());
    const fresh = make({ cache: new MemoryIdCache() });
    const second = await fresh.saveExport(req({ blob: blobOf(50) }));
    expect(second).toMatchObject({ fileId: first.fileId, folderId: first.folderId });
    expect(http.byProp('export')).toHaveLength(1);
    expect(folders()).toHaveLength(1);
    expect(http.byProp('exportsroot')).toHaveLength(1);
  });

  it('uses the remembered file id (replaceFileId) first; an id that belongs to something else is ignored', async () => {
    const first = await provider.saveExport(req());
    const other = await provider.saveExport(req({ caseId: 'case-bbbb2222', patientFolderName: 'Mona' }));
    const fresh = make({ cache: new MemoryIdCache() });
    // The hint is the other case's file: it must not be overwritten.
    const res = await fresh.saveExport(req({ replaceFileId: other.fileId, blob: blobOf(77) }));
    expect(res.fileId).toBe(first.fileId);
    expect(http.items.get(other.fileId)!.content.length).toBe(1000);
    // The right hint: no search for the file at all.
    http.log.length = 0;
    const again = await make({ cache: new MemoryIdCache() }).saveExport(req({ replaceFileId: first.fileId }));
    expect(again.fileId).toBe(first.fileId);
    expect(http.log.some((c) => c.method === 'GET' && c.url.includes('appProperties') && c.url.includes('export') && decodeURIComponent(c.url).includes("value='pdf'"))).toBe(false);
  });

  it('a folder the dentist moved elsewhere in Drive is still found (not made again)', async () => {
    const first = await provider.saveExport(req());
    http.items.get(first.folderId)!.parents = ['somewhere-else'];
    await provider.saveExport(req());
    await make({ cache: new MemoryIdCache() }).saveExport(req());
    expect(folders()).toHaveLength(1);
    expect(http.byProp('export')).toHaveLength(1);
  });

  it('a file or folder in the trash is made again; one deleted for good too', async () => {
    const first = await provider.saveExport(req());
    http.items.get(first.fileId)!.trashed = true;
    const second = await provider.saveExport(req());
    expect(second.fileId).not.toBe(first.fileId);
    expect(second.folderId).toBe(first.folderId);

    http.items.get(first.folderId)!.trashed = true;
    http.items.get(second.fileId)!.trashed = true; // what is inside a trashed folder is in the trash too
    const third = await provider.saveExport(req());
    expect(third.folderId).not.toBe(first.folderId);
    expect(http.items.get(third.folderId)).toMatchObject({ name: 'Ali Hassan - 1234', parents: [http.byProp('exportsroot')[0]!.id] });
    expect(http.items.get(third.fileId)!.parents).toEqual([third.folderId]);

    // Deleted for good (the remembered ids now lead nowhere).
    http.items.delete(third.fileId);
    http.items.delete(third.folderId);
    const fourth = await provider.saveExport(req());
    expect(http.items.get(fourth.folderId)).toBeDefined();
    expect(http.items.get(fourth.fileId)!.parents).toEqual([fourth.folderId]);
    expect(http.byProp('export').filter((f) => !f.trashed)).toHaveLength(1);
  });

  it('an exports folder that is gone is made again when a new patient folder is needed', async () => {
    const first = await provider.saveExport(req());
    http.items.get(http.byProp('exportsroot')[0]!.id)!.trashed = true;
    http.items.get(first.folderId)!.trashed = true;
    await provider.saveExport(req({ caseId: 'case-bbbb2222', patientFolderName: 'Mona' }));
    expect(http.byProp('exportsroot').filter((f) => !f.trashed)).toHaveLength(1);
  });
});

describe('renaming', () => {
  it('a renamed patient renames the SAME folder, and the new file name is used', async () => {
    const first = await provider.saveExport(req());
    const second = await provider.saveExport(req({ patientFolderName: 'Ali Hassan Mahmoud - 1234', fileName: 'Ali_Hassan_Mahmoud_CaseCapture.pdf' }));
    expect(second.folderId).toBe(first.folderId);
    expect(folders()).toHaveLength(1);
    expect(folders()[0]!.name).toBe('Ali Hassan Mahmoud - 1234');
    expect(http.items.get(second.fileId)!.name).toBe('Ali_Hassan_Mahmoud_CaseCapture.pdf');
  });

  it('a folder the dentist renamed in Drive keeps their name while the patient name is unchanged', async () => {
    const first = await provider.saveExport(req());
    http.items.get(first.folderId)!.name = 'My own name';
    await provider.saveExport(req());
    await make({ cache: new MemoryIdCache() }).saveExport(req());
    expect(http.items.get(first.folderId)!.name).toBe('My own name');
  });

  it('renaming onto a name another case already uses keeps the folders distinct', async () => {
    await provider.saveExport(req({ caseId: 'case-bbbb2222', patientFolderName: 'Mona Said' }));
    const first = await provider.saveExport(req({ patientFolderName: 'Ali' }));
    await provider.saveExport(req({ patientFolderName: 'Mona Said' }));
    expect(http.items.get(first.folderId)!.name).toMatch(/^Mona Said \(/);
    expect(new Set(folders().map((f) => f.name.toLowerCase())).size).toBe(2);
  });
});

describe('keep both', () => {
  it('makes a NEW file next to the old one; the old one is untouched and stays the one replaced later', async () => {
    const first = await provider.saveExport(req({ blob: blobOf(100) }));
    const copy = await provider.saveExport(req({ keepBoth: true, fileName: 'Ali_Hassan_CaseCapture (2026-10-02 14-30).pdf', blob: blobOf(120) }));
    expect(copy.fileId).not.toBe(first.fileId);
    expect(http.items.get(first.fileId)!.content.length).toBe(100);
    expect(http.items.get(copy.fileId)).toMatchObject({ name: 'Ali_Hassan_CaseCapture (2026-10-02 14-30).pdf', appProperties: { cc: 'exportcopy', format: 'pdf' } });
    expect(http.byProp('export')).toHaveLength(1);

    const replaced = await provider.saveExport(req({ blob: blobOf(150) }));
    expect(replaced.fileId).toBe(first.fileId);
    expect(http.items.get(copy.fileId)!.content.length).toBe(120);
    // Even on a device that remembers nothing.
    const fresh = await make({ cache: new MemoryIdCache() }).saveExport(req({ blob: blobOf(160) }));
    expect(fresh.fileId).toBe(first.fileId);
  });
});

describe('small and big files', () => {
  it('a small file goes in ONE multipart request (no upload session)', async () => {
    await provider.saveExport(req({ blob: blobOf(RESUMABLE_THRESHOLD - 1) }));
    const uploads = http.log.filter((c) => c.url.includes('/upload/'));
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.url).toContain('uploadType=multipart');
    expect(uploads[0]!.url).toContain('fields=id%2CwebViewLink%2Cparents');
    expect(http.chunks()).toHaveLength(0);
  });

  it('a file over 5 MB uses a resumable upload: one session request with the details, then pieces of 4 MiB, ending with 200/201', async () => {
    const size = 5 * 1024 * 1024 + 1234;
    const progress: [number, number][] = [];
    const res = await provider.saveExport(req({ blob: blobOf(size), onProgress: (s, t) => progress.push([s, t]) }));
    const start = http.log.find((c) => c.url.includes('uploadType=resumable'))!;
    expect(start.method).toBe('POST');
    expect(start.url).toContain('fields=id%2CwebViewLink%2Cparents');
    expect(start.headers['X-Upload-Content-Type']).toBe('application/pdf');
    expect(start.headers['X-Upload-Content-Length']).toBe(String(size));
    expect(start.headers.Authorization).toBe('Bearer tok-1');
    expect(JSON.parse(start.body!.toString())).toMatchObject({ name: 'Ali_Hassan_CaseCapture.pdf', appProperties: { cc: 'export', caseId: 'case-aaaa1111', format: 'pdf' }, parents: [folders()[0]!.id] });
    const ranges = http.chunks().map((c) => c.headers['Content-Range']);
    expect(ranges).toEqual([`bytes 0-${UPLOAD_CHUNK - 1}/${size}`, `bytes ${UPLOAD_CHUNK}-${size - 1}/${size}`]);
    expect(UPLOAD_CHUNK % (256 * 1024)).toBe(0);
    // The session address carries its own permission: the pieces send no sign-in token.
    expect(http.chunks().every((c) => c.headers.Authorization === undefined)).toBe(true);
    expect(Buffer.compare(http.items.get(res.fileId)!.content, Buffer.from(bytes(size)))).toBe(0);
    expect(progress[0]).toEqual([0, size]);
    expect(progress.at(-1)).toEqual([size, size]);
    expect(progress.map((p) => p[0])).toEqual([...progress.map((p) => p[0])].sort((a, b) => a - b));
  });

  it('a big file that is saved again is a resumable UPDATE of the same file (PATCH)', async () => {
    const small = make({ resumableThreshold: 1000, chunkSize: 256 * 1024 });
    const first = await small.saveExport(req({ blob: blobOf(700_000) }));
    http.log.length = 0;
    const second = await small.saveExport(req({ blob: blobOf(600_000) }));
    expect(second.fileId).toBe(first.fileId);
    expect(http.log.find((c) => c.url.includes('uploadType=resumable'))!.method).toBe('PATCH');
    expect(http.items.get(first.fileId)!.content.length).toBe(600_000);
    expect(http.byProp('export')).toHaveLength(1);
  });

  describe('resuming', () => {
    const big = () => make({ resumableThreshold: 1000, chunkSize: 256 * 1024 });
    const size = 1_000_000; // 4 pieces: 3 x 262144 + 213568
    const isPiece = (n: number) => (c: Call) => c.method === 'PUT' && (c.headers['Content-Range'] ?? '').startsWith(`bytes ${n * 262144}-`);

    it('a piece lost to a network error: Google is asked how far it got, and the upload carries on from there', async () => {
      http.failures.push({ when: isPiece(1), make: () => 'throw', times: 1 });
      const res = await big().saveExport(req({ blob: blobOf(size) }));
      const ranges = http.chunks().map((c) => c.headers['Content-Range']);
      expect(ranges).toEqual([`bytes 0-262143/${size}`, `bytes 262144-524287/${size}`, `bytes 262144-524287/${size}`, `bytes 524288-786431/${size}`, `bytes 786432-999999/${size}`]);
      const asks = http.log.filter((c) => c.method === 'PUT' && c.headers['Content-Range'] === `bytes */${size}`);
      expect(asks).toHaveLength(1);
      expect(Buffer.compare(http.items.get(res.fileId)!.content, Buffer.from(bytes(size)))).toBe(0);
      expect(delays).toEqual([1000]); // a short wait before asking
    });

    it('a piece Google DID receive although the answer was lost is not sent twice', async () => {
      http.failures.push({ when: isPiece(1), make: () => 'throw-after', times: 1 });
      const res = await big().saveExport(req({ blob: blobOf(size) }));
      const ranges = http.chunks().map((c) => c.headers['Content-Range']);
      expect(ranges).toEqual([`bytes 0-262143/${size}`, `bytes 262144-524287/${size}`, `bytes 524288-786431/${size}`, `bytes 786432-999999/${size}`]);
      expect(Buffer.compare(http.items.get(res.fileId)!.content, Buffer.from(bytes(size)))).toBe(0);
    });

    it('a Google hiccup (503) on a piece is waited out and resumed; a 429 honours Retry-After', async () => {
      http.failures.push({ when: isPiece(2), make: () => new Response(null, { status: 503 }), times: 1 });
      http.failures.push({ when: isPiece(3), make: () => new Response(null, { status: 429, headers: { 'Retry-After': '7' } }), times: 1 });
      const res = await big().saveExport(req({ blob: blobOf(size) }));
      expect(Buffer.compare(http.items.get(res.fileId)!.content, Buffer.from(bytes(size)))).toBe(0);
      expect(delays).toEqual([1000, 7000]);
    });

    it('gives up (Offline) after five failures in a row', async () => {
      http.failures.push({ when: isPiece(1), make: () => 'throw', times: 99 });
      await expect(big().saveExport(req({ blob: blobOf(size) }))).rejects.toBeInstanceOf(Offline);
      expect(delays).toEqual([1000, 2000, 4000, 8000]);
    });

    it('a session Google forgot (404) is opened once more and the file is sent again from the start', async () => {
      http.failures.push({ when: isPiece(1), make: () => new Response(null, { status: 404 }), times: 1 });
      const res = await big().saveExport(req({ blob: blobOf(size) }));
      expect(http.log.filter((c) => c.url.includes('uploadType=resumable') && !c.url.includes('upload_id'))).toHaveLength(2);
      expect(Buffer.compare(http.items.get(res.fileId)!.content, Buffer.from(bytes(size)))).toBe(0);
    });

    it('a session that is forgotten twice is an error, not a loop', async () => {
      http.failures.push({ when: (c) => c.method === 'PUT', make: () => new Response(null, { status: 404 }), times: 99 });
      await expect(big().saveExport(req({ blob: blobOf(size) }))).rejects.toBeInstanceOf(ServerError);
    });

    it('a quota refusal on a piece is Drive-full, not retried', async () => {
      http.failures.push({ when: isPiece(1), make: () => new Response(JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), { status: 403 }), times: 1 });
      await expect(big().saveExport(req({ blob: blobOf(size) }))).rejects.toBeInstanceOf(QuotaExceeded);
      expect(delays).toEqual([]);
    });
  });
});

describe('errors', () => {
  it('maps 401 to AuthExpired, a full Drive to QuotaExceeded, no network to Offline', async () => {
    http.failures.push({ when: (c) => c.method === 'GET', make: () => new Response('{}', { status: 401 }), times: 1 });
    await expect(provider.saveExport(req())).rejects.toBeInstanceOf(AuthExpired);

    http.failures.push({ when: (c) => c.url.includes('/upload/'), make: () => new Response(JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), { status: 403 }), times: 1 });
    await expect(provider.saveExport(req())).rejects.toBeInstanceOf(QuotaExceeded);

    http.offline = true;
    await expect(provider.saveExport(req())).rejects.toBeInstanceOf(Offline);
  });

  it('waits out a rate limit with growing delays (or what Google asked for) and then succeeds', async () => {
    http.failures.push({ when: (c) => c.method === 'GET', make: () => new Response('{}', { status: 429 }), times: 2 });
    await provider.saveExport(req());
    expect(delays).toEqual([1000, 2000]);

    delays.length = 0;
    http.failures.push({ when: (c) => c.url.includes('/upload/'), make: () => new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }), times: 1 });
    await provider.saveExport(req({ format: 'pptx', fileName: 'a.pptx' }));
    expect(delays).toEqual([3000]);
  });

  it('after five rate-limit answers in a row it throws RateLimited', async () => {
    http.failures.push({ when: (c) => c.method === 'GET', make: () => new Response('{}', { status: 429 }), times: 99 });
    await expect(provider.saveExport(req())).rejects.toBeInstanceOf(RateLimited);
    expect(delays).toEqual([1000, 2000, 4000, 8000]);
  });

  it('a Google 5xx on a request is retried a few times', async () => {
    http.failures.push({ when: (c) => c.method === 'POST' && !c.url.includes('/upload/'), make: () => new Response('{}', { status: 502 }), times: 1 });
    await provider.saveExport(req());
    expect(folders()).toHaveLength(1);
  });

  it('a cancelled save rejects with Cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(provider.saveExport(req({ signal: controller.signal }))).rejects.toBeInstanceOf(Cancelled);
    expect(http.items.size).toBe(0);
  });

  it('never puts the file or patient name in an error message', async () => {
    http.failures.push({ when: (c) => c.url.includes('/upload/'), make: () => new Response('{}', { status: 500 }), times: 99 });
    const err = await provider.saveExport(req()).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toMatch(/Ali|Hassan|CaseCapture\.pdf/);
  });
});

describe('getExportFolderLink', () => {
  it('is null before anything was saved, the folder link after, and null again when the folder is gone; it creates nothing', async () => {
    expect(await provider.getExportFolderLink('case-aaaa1111')).toBeNull();
    expect(http.items.size).toBe(0);
    const res = await provider.saveExport(req());
    expect(await provider.getExportFolderLink('case-aaaa1111')).toBe(res.folderLink);
    expect(await make({ cache: new MemoryIdCache() }).getExportFolderLink('case-aaaa1111')).toBe(res.folderLink);
    http.items.get(res.folderId)!.trashed = true;
    expect(await provider.getExportFolderLink('case-aaaa1111')).toBeNull();
  });
});

describe('nameTag', () => {
  it('is stable, ignores case and outer spaces, and differs for a different name', () => {
    expect(nameTag(' Ali ')).toBe(nameTag('ali'));
    expect(nameTag('Ali')).not.toBe(nameTag('Ali H'));
    expect(nameTag('علي حسن')).toMatch(/^[0-9a-f]{8}$/);
  });
});
