// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthExpired, Cancelled, NotFound, Offline, QuotaExceeded, RateLimited, ServerError } from './provider';
import { DRIVE_API, DRIVE_UPLOAD, GoogleDriveProvider, MemoryIdCache, fetchDriveAccountEmail, mapHttpError, photoExtension } from './google';

/** A tiny in-memory Google Drive: just the calls the provider makes (list by appProperties, create, update, get, delete). */
interface FakeFile {
  id: string;
  name: string;
  mimeType?: string;
  parents: string[];
  appProperties: Record<string, string>;
  trashed: boolean;
  created: number;
  content: Buffer;
}
interface LoggedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer | null;
}

class FakeDrive {
  files = new Map<string, FakeFile>();
  log: LoggedCall[] = [];
  nextId = 1;
  clock = 1;
  pageSize: number | null = null;
  /** Make the next calls fail: [matcher, response factory]. */
  failures: { when: (c: LoggedCall) => boolean; res: () => Response; times: number }[] = [];
  offline = false;

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    if (this.offline) throw new TypeError('network down');
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? Buffer.from(await new Response(init.body as BodyInit).arrayBuffer()) : null;
    const call: LoggedCall = { method, url, headers: Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {})), body };
    this.log.push(call);
    const failure = this.failures.find((f) => f.times > 0 && f.when(call));
    if (failure) {
      failure.times--;
      return failure.res();
    }
    const u = new URL(url);
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    const notFound = () => json({ error: { code: 404, errors: [{ reason: 'notFound' }] } }, 404);

    if (u.origin + u.pathname === `${DRIVE_API}/files` && method === 'GET') return this.list(u, json);
    if (u.origin + u.pathname === `${DRIVE_API}/files` && method === 'POST') {
      const meta = JSON.parse(body!.toString('utf8'));
      if ((meta.parents ?? []).some((p: string) => !this.files.has(p))) return notFound();
      return json(this.add(meta, Buffer.alloc(0)));
    }
    const upload = u.origin + u.pathname;
    if (upload === `${DRIVE_UPLOAD}/files` && method === 'POST') {
      const { meta, media } = parseMultipart(body!, call.headers['Content-Type']!);
      if ((meta.parents ?? []).some((p: string) => !this.files.has(p))) return notFound();
      return json(this.add(meta, media));
    }
    const m = /\/files\/([^/]+)$/.exec(u.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]!);
      const f = this.files.get(id);
      if (!f) return notFound();
      if (method === 'PATCH' && upload.startsWith(DRIVE_UPLOAD)) {
        const { meta, media } = parseMultipart(body!, call.headers['Content-Type']!);
        f.name = meta.name ?? f.name;
        f.appProperties = meta.appProperties ?? f.appProperties;
        f.content = media;
        return json({ id: f.id, trashed: f.trashed });
      }
      if (method === 'DELETE') {
        this.files.delete(id);
        return new Response(null, { status: 204 });
      }
      if (method === 'GET' && u.searchParams.get('alt') === 'media') return new Response(new Uint8Array(f.content), { status: 200 });
      if (method === 'GET') return json({ id: f.id, trashed: f.trashed });
    }
    return json({ error: 'unhandled' }, 500);
  };

  private add(meta: { name: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string> }, content: Buffer) {
    const id = `id${this.nextId++}`;
    this.files.set(id, { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], appProperties: meta.appProperties ?? {}, trashed: false, created: this.clock++, content });
    return { id };
  }

  private list(u: URL, json: (d: unknown, s?: number) => Response) {
    const q = u.searchParams.get('q') ?? '';
    const wanted = [...q.matchAll(/appProperties has \{ key='((?:[^'\\]|\\.)*)' and value='((?:[^'\\]|\\.)*)' \}/g)].map((x) => [x[1]!.replace(/\\(.)/g, '$1'), x[2]!.replace(/\\(.)/g, '$1')] as const);
    const live = q.includes('trashed = false');
    const all = [...this.files.values()].filter((f) => (!live || !f.trashed) && wanted.every(([k, v]) => f.appProperties[k] === v)).sort((a, b) => a.created - b.created);
    const size = Math.min(Number(u.searchParams.get('pageSize') ?? 100), this.pageSize ?? 100000);
    const start = Number(u.searchParams.get('pageToken') ?? 0);
    const page = all.slice(start, start + size);
    return json({ files: page.map((f) => ({ id: f.id, appProperties: f.appProperties })), ...(start + size < all.length ? { nextPageToken: String(start + size) } : {}) });
  }

  byProp(cc: string) {
    return [...this.files.values()].filter((f) => f.appProperties.cc === cc);
  }
  creates() {
    return this.log.filter((c) => c.method === 'POST');
  }
}

function parseMultipart(body: Buffer, contentType: string) {
  const boundary = /boundary=(.+)$/.exec(contentType)![1]!;
  const text = body.toString('latin1');
  const parts = text.split(`--${boundary}`).filter((p) => p.trim() !== '' && p.trim() !== '--');
  const split = (p: string) => {
    const at = p.indexOf('\r\n\r\n');
    return { head: p.slice(0, at), data: p.slice(at + 4).replace(/\r\n$/, '') };
  };
  const meta = JSON.parse(Buffer.from(split(parts[0]!).data, 'latin1').toString('utf8'));
  const media = Buffer.from(split(parts[1]!).data, 'latin1');
  return { meta, media, mediaHead: split(parts[1]!).head };
}

let drive: FakeDrive;
let cache: MemoryIdCache;
let provider: GoogleDriveProvider;
beforeEach(() => {
  drive = new FakeDrive();
  cache = new MemoryIdCache();
  provider = new GoogleDriveProvider({ getToken: async () => 'tok-1', cache, fetch: drive.fetch as typeof fetch });
});

const blob = (...bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
const bytesOf = (f: FakeFile) => [...f.content];

describe('ensureRoot', () => {
  it('creates the backup folder once, tagged with appProperties, and finds it again', async () => {
    const first = await provider.ensureRoot();
    expect(first.created).toBe(true);
    const roots = drive.byProp('root');
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ name: 'CaseCapture backup', mimeType: 'application/vnd.google-apps.folder', appProperties: { cc: 'root' } });

    expect(await provider.ensureRoot()).toEqual({ id: first.id, created: false });
    // A new device (nothing remembered) finds it by its property instead of making a second one.
    const other = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    expect(await other.ensureRoot()).toEqual({ id: first.id, created: false });
    expect(drive.byProp('root')).toHaveLength(1);
  });

  it('notices the folder is gone (deleted or in the trash) and makes a new one, forgetting what it remembered', async () => {
    const { id } = await provider.ensureRoot();
    await cache.set('casedir:c1', 'stale');
    drive.files.get(id)!.trashed = true;
    const again = await provider.ensureRoot();
    expect(again.created).toBe(true);
    expect(again.id).not.toBe(id);
    expect(await cache.get('casedir:c1')).toBeUndefined();

    drive.files.delete(again.id);
    expect((await provider.ensureRoot()).created).toBe(true);
  });

  it('uses the bearer token on every call and sends no Google script', async () => {
    await provider.ensureRoot();
    expect(drive.log.every((c) => c.headers.Authorization === 'Bearer tok-1')).toBe(true);
    expect(drive.log.every((c) => c.url.startsWith('https://www.googleapis.com/'))).toBe(true);
  });
});

describe('putCase', () => {
  it('builds the folder tree and the case file with its appProperties, then updates the same file (no duplicate)', async () => {
    const res = await provider.putCase('c1', '{"a":1}', { updatedAt: 111 });
    expect(drive.byProp('root')).toHaveLength(1);
    expect(drive.byProp('casesdir')).toHaveLength(1);
    expect(drive.byProp('casedir')).toHaveLength(1);
    const files = drive.byProp('case');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ id: res.fileId, name: 'case.json', appProperties: { cc: 'case', caseId: 'c1', updatedAt: '111', deleted: '0' }, parents: [res.folderId] });
    expect(files[0]!.content.toString()).toBe('{"a":1}');
    // Tree: root > cases > c1
    const casesDir = drive.byProp('casesdir')[0]!;
    expect(casesDir.parents).toEqual([drive.byProp('root')[0]!.id]);
    expect(drive.byProp('casedir')[0]).toMatchObject({ name: 'c1', parents: [casesDir.id], id: res.folderId });

    const createsBefore = drive.creates().length;
    const second = await provider.putCase('c1', '{"a":2}', { updatedAt: 222 });
    expect(second).toEqual(res);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"a":2}');
    expect(drive.byProp('case')[0]!.appProperties.updatedAt).toBe('222');
    // The repeat made a PATCH only: no create call at all.
    expect(drive.creates().length).toBe(createsBefore);
    expect(drive.log.at(-1)!.method).toBe('PATCH');
  });

  it('a fresh device (nothing remembered) updates the existing file found by appProperties instead of duplicating it', async () => {
    const first = await provider.putCase('c1', '{"v":1}', { updatedAt: 1 });
    const fresh = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    const second = await fresh.putCase('c1', '{"v":2}', { updatedAt: 2 });
    expect(second).toEqual(first);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('casedir')).toHaveLength(1);
    expect(drive.byProp('root')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"v":2}');
  });

  it('recovers from a remembered file id that gives 404: searches by appProperties, then creates if none', async () => {
    const first = await provider.putCase('c1', '{"v":1}', { updatedAt: 1 });
    // 1) the remembered id is wrong but the file exists under its properties
    await cache.set('casefile:c1', 'ghost');
    const second = await provider.putCase('c1', '{"v":2}', { updatedAt: 2 });
    expect(second.fileId).toBe(first.fileId);
    expect(await cache.get('casefile:c1')).toBe(first.fileId);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"v":2}');
    // 2) the file was really deleted: a new one is created
    drive.files.delete(first.fileId);
    const third = await provider.putCase('c1', '{"v":3}', { updatedAt: 3 });
    expect(third.fileId).not.toBe(first.fileId);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"v":3}');
  });

  it('recovers from a stale remembered case folder: finds or recreates it and keeps going', async () => {
    const first = await provider.putCase('c1', '{}', { updatedAt: 1 });
    drive.files.delete(first.fileId);
    drive.files.delete(first.folderId);
    const again = await provider.putCase('c1', '{"back":true}', { updatedAt: 2 }, { folderId: first.folderId });
    expect(again.folderId).not.toBe(first.folderId);
    expect(drive.files.get(again.fileId)!.parents).toEqual([again.folderId]);
    expect(drive.byProp('casedir')).toHaveLength(1);
    expect(await cache.get('casedir:c1')).toBe(again.folderId);
  });

  it('uses the folder id the device remembers on the case as a hint (no search, no new folder)', async () => {
    const first = await provider.putCase('c1', '{}', { updatedAt: 1 });
    const fresh = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    drive.log.length = 0;
    await fresh.putCase('c1', '{}', { updatedAt: 2 }, { folderId: first.folderId });
    // Only the case file lookup (a search) and its update: the folder was not searched for.
    expect(drive.log.filter((c) => c.method === 'GET' && new URL(c.url).searchParams.get('q')?.includes("value='casedir'"))).toHaveLength(0);
    expect(drive.byProp('casedir')).toHaveLength(1);
  });

  it('sends one multipart/related request: JSON details first, then the content', async () => {
    await provider.putCase('c1', '{"x":"é"}', { updatedAt: 7 });
    const upload = drive.log.find((c) => c.method === 'POST' && c.url.startsWith(DRIVE_UPLOAD))!;
    expect(upload.url).toBe(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`);
    expect(upload.headers['Content-Type']).toMatch(/^multipart\/related; boundary=cc[0-9a-f]+$/);
    const { meta, mediaHead, media } = parseMultipart(upload.body!, upload.headers['Content-Type']!);
    expect(meta).toMatchObject({ name: 'case.json', mimeType: 'application/json', appProperties: { cc: 'case', caseId: 'c1', updatedAt: '7', deleted: '0' } });
    expect(meta.parents).toHaveLength(1);
    expect(mediaHead).toContain('Content-Type: application/json');
    expect(media.toString('utf8')).toBe('{"x":"é"}');
    // Updates do not move the file: no parents in the details.
    await provider.putCase('c1', '{}', { updatedAt: 8 });
    const patch = drive.log.filter((c) => c.method === 'PATCH').at(-1)!;
    expect(patch.url).toMatch(/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\/id\d+\?uploadType=multipart&fields=id,trashed$/);
    expect(parseMultipart(patch.body!, patch.headers['Content-Type']!).meta.parents).toBeUndefined();
  });
});

describe('photos', () => {
  it('stores the full image under photos/ and the thumbnail under thumbs/ with their properties, and updates in place', async () => {
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1, 2, 3), 'image/png', { fileId: null });
    const thumb = await provider.putPhoto('c1', 'p1', 'thumb', blob(9), 'image/jpeg');
    const photo = drive.files.get(full.fileId)!;
    const th = drive.files.get(thumb.fileId)!;
    expect(photo).toMatchObject({ name: 'p1.png', appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p1' } });
    expect(th).toMatchObject({ name: 'p1.jpg', appProperties: { cc: 'thumb', caseId: 'c1', photoId: 'p1' } });
    expect(bytesOf(photo)).toEqual([1, 2, 3]);
    expect(drive.files.get(photo.parents[0]!)).toMatchObject({ name: 'photos', appProperties: { cc: 'photosdir', caseId: 'c1' } });
    expect(drive.files.get(th.parents[0]!)).toMatchObject({ name: 'thumbs', appProperties: { cc: 'thumbsdir', caseId: 'c1' } });
    expect(drive.files.get(drive.files.get(photo.parents[0]!)!.parents[0]!)).toMatchObject({ name: 'c1' });

    const again = await provider.putPhoto('c1', 'p1', 'full', blob(4, 5), 'image/png', { fileId: full.fileId });
    expect(again.fileId).toBe(full.fileId);
    expect(drive.byProp('photo')).toHaveLength(1);
    expect(bytesOf(drive.byProp('photo')[0]!)).toEqual([4, 5]);
    expect(drive.byProp('photosdir')).toHaveLength(1);
  });

  it('a wrong remembered file id (hint) is searched again, never duplicated', async () => {
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg');
    const fresh = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    const again = await fresh.putPhoto('c1', 'p1', 'full', blob(2), 'image/jpeg', { fileId: 'ghost' });
    expect(again.fileId).toBe(full.fileId);
    expect(drive.byProp('photo')).toHaveLength(1);
  });

  it('reads photos back and deletes both images (nothing to delete is fine)', async () => {
    await provider.putPhoto('c1', 'p1', 'full', blob(7, 8), 'image/jpeg');
    await provider.putPhoto('c1', 'p1', 'thumb', blob(1), 'image/jpeg');
    const back = await provider.getPhoto('c1', 'p1', 'full');
    expect([...new Uint8Array(await back!.arrayBuffer())]).toEqual([7, 8]);
    expect(await provider.getPhoto('c1', 'nope', 'full')).toBeNull();
    await provider.deletePhoto('c1', 'p1');
    expect(drive.byProp('photo')).toHaveLength(0);
    expect(drive.byProp('thumb')).toHaveLength(0);
    await provider.deletePhoto('c1', 'p1');
    await provider.deletePhoto('c1', 'never-existed');
  });

  it('keeps the untouched original of an edited photo under originals/, next to (never instead of) the picture', async () => {
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1, 2, 3), 'image/jpeg', { fileId: null });
    const orig = await provider.putPhoto('c1', 'p1', 'orig', blob(7, 7, 7, 7), 'image/png');
    const file = drive.files.get(orig.fileId)!;
    expect(orig.fileId).not.toBe(full.fileId);
    expect(file).toMatchObject({ name: 'p1.png', appProperties: { cc: 'orig', caseId: 'c1', photoId: 'p1' } });
    expect(drive.files.get(file.parents[0]!)).toMatchObject({ name: 'originals', appProperties: { cc: 'originalsdir', caseId: 'c1' } });
    // The case's other pictures are untouched, and a second write updates in place.
    expect(drive.byProp('photo')).toHaveLength(1);
    const again = await provider.putPhoto('c1', 'p1', 'orig', blob(9), 'image/png');
    expect(again.fileId).toBe(orig.fileId);
    expect(drive.byProp('orig')).toHaveLength(1);
    const back = await provider.getPhoto('c1', 'p1', 'orig');
    expect([...new Uint8Array(await back!.arrayBuffer())]).toEqual([9]);
    expect(await provider.getPhoto('c1', 'other', 'orig')).toBeNull();
  });

  it('lists the originals of a case in one request, and a restore on another device finds them', async () => {
    await provider.putPhoto('c1', 'p1', 'orig', blob(1), 'image/jpeg');
    await provider.putPhoto('c1', 'p2', 'orig', blob(2), 'image/jpeg');
    await provider.putPhoto('c1', 'p3', 'full', blob(3), 'image/jpeg');
    const device2 = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    const found = await device2.listPhotoFiles('c1', 'orig');
    expect([...found.keys()].sort()).toEqual(['p1', 'p2']);
    expect([...new Uint8Array(await (await device2.getPhoto('c1', 'p2', 'orig'))!.arrayBuffer())]).toEqual([2]);
  });

  it('deleting a photo removes its original too; "only the original" leaves the pictures; nothing to delete is fine', async () => {
    await provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg');
    await provider.putPhoto('c1', 'p1', 'thumb', blob(1), 'image/jpeg');
    await provider.putPhoto('c1', 'p1', 'orig', blob(1), 'image/jpeg');
    await provider.deletePhoto('c1', 'p1', ['orig']);
    expect(drive.byProp('orig')).toHaveLength(0);
    expect(drive.byProp('photo')).toHaveLength(1);
    expect(drive.byProp('thumb')).toHaveLength(1);
    await provider.deletePhoto('c1', 'p1', ['orig']);
    await provider.putPhoto('c1', 'p1', 'orig', blob(1), 'image/jpeg');
    await provider.deletePhoto('c1', 'p1');
    expect(drive.byProp('orig')).toHaveLength(0);
    expect(drive.byProp('photo')).toHaveLength(0);
    expect(drive.byProp('thumb')).toHaveLength(0);
  });

  it('picks the file extension from the type', () => {
    expect(photoExtension('image/jpeg')).toBe('jpg');
    expect(photoExtension('image/PNG')).toBe('png');
    expect(photoExtension('image/webp')).toBe('webp');
    expect(photoExtension('application/weird')).toBe('jpg');
  });
});

describe('listCases / getCase / library / markDeleted', () => {
  it('lists every case across pages, newest copy of a duplicate wins, and reports deletions', async () => {
    drive.pageSize = 2;
    for (let i = 1; i <= 5; i++) await provider.putCase(`c${i}`, `{"i":${i}}`, { updatedAt: i * 10 });
    // a stray duplicate with an older stamp must not win
    drive.files.set('dup', { id: 'dup', name: 'case.json', parents: [], trashed: false, created: 99, content: Buffer.from('{}'), appProperties: { cc: 'case', caseId: 'c3', updatedAt: '5', deleted: '0' } });
    await provider.markDeleted('c2', 500);
    drive.log.length = 0;
    const out = [];
    for await (const e of provider.listCases()) out.push(e);
    expect(out.map((e) => e.caseId).sort()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    expect(out.find((e) => e.caseId === 'c3')).toMatchObject({ updatedAt: 30, deleted: false });
    expect(out.find((e) => e.caseId === 'c2')).toMatchObject({ updatedAt: 500, deleted: true });
    // 6 files at 2 per page = 3 list calls, each carrying the previous page token
    const lists = drive.log.filter((c) => c.method === 'GET');
    expect(lists).toHaveLength(3);
    expect(new URL(lists[0]!.url).searchParams.get('pageToken')).toBeNull();
    expect(new URL(lists[1]!.url).searchParams.get('pageToken')).toBe('2');
    expect(new URL(lists[2]!.url).searchParams.get('pageToken')).toBe('4');
    expect(new URL(lists[0]!.url).searchParams.get('q')).toBe("appProperties has { key='cc' and value='case' } and trashed = false");
  });

  it('reads a case back (also on a fresh device) and null when there is none', async () => {
    await provider.putCase('c1', '{"patient":"x"}', { updatedAt: 1 });
    expect(await provider.getCase('c1')).toEqual({ patient: 'x' });
    const fresh = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    expect(await fresh.getCase('c1')).toEqual({ patient: 'x' });
    expect(await fresh.getCase('zzz')).toBeNull();
  });

  it('markDeleted flags the case file and replaces the patient data with a note; works for a never-uploaded case', async () => {
    const { fileId } = await provider.putCase('c1', '{"patient":{"name":"Secret"}}', { updatedAt: 1 });
    await provider.markDeleted('c1', 900);
    const f = drive.files.get(fileId)!;
    expect(f.appProperties).toEqual({ cc: 'case', caseId: 'c1', updatedAt: '900', deleted: '1' });
    expect(f.content.toString()).not.toContain('Secret');
    expect(JSON.parse(f.content.toString())).toMatchObject({ kind: 'deleted', caseId: 'c1', deletedAt: 900 });
    await provider.markDeleted('never', 5);
    expect(drive.byProp('case').find((x) => x.appProperties.caseId === 'never')!.appProperties.deleted).toBe('1');
  });

  it('keeps one library.json at the root, updated in place', async () => {
    expect(await provider.getLibrary()).toBeNull();
    await provider.putLibrary('{"a":1}');
    await provider.putLibrary('{"a":2}');
    expect(drive.byProp('library')).toHaveLength(1);
    expect(drive.byProp('library')[0]).toMatchObject({ name: 'library.json', parents: [drive.byProp('root')[0]!.id] });
    expect(await provider.getLibrary()).toEqual({ a: 2 });
  });

  it('escapes quotes and backslashes in search values', async () => {
    await provider.putCase("a'b\\c", '{}', { updatedAt: 1 });
    const fresh = new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
    await fresh.putCase("a'b\\c", '{}', { updatedAt: 2 });
    expect(drive.byProp('case')).toHaveLength(1);
  });
});

describe('error mapping', () => {
  const fail = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers });
  const onWrite = (c: LoggedCall) => c.method === 'POST' || c.method === 'PATCH';

  it('401 is AuthExpired', async () => {
    drive.failures.push({ when: () => true, res: fail(401), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(AuthExpired);
  });

  it('403 storageQuotaExceeded is QuotaExceeded; other 403 reasons map to RateLimited / AuthExpired / ServerError', async () => {
    drive.failures.push({ when: onWrite, res: fail(403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), times: 1 });
    await expect(provider.putCase('c1', '{}', { updatedAt: 1 })).rejects.toBeInstanceOf(QuotaExceeded);
    for (const reason of ['rateLimitExceeded', 'userRateLimitExceeded']) {
      drive.failures.push({ when: () => true, res: fail(403, { error: { errors: [{ reason }] } }, { 'Retry-After': '7' }), times: 1 });
      const e = await provider.ensureRoot().catch((x) => x);
      expect(e).toBeInstanceOf(RateLimited);
      expect((e as RateLimited).retryAfterMs).toBe(7000);
    }
    drive.failures.push({ when: () => true, res: fail(403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(AuthExpired);
    drive.failures.push({ when: () => true, res: fail(403, { error: { errors: [{ reason: 'somethingElse' }] } }), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(ServerError);
    drive.failures.push({ when: () => true, res: fail(403, 'not json'), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(ServerError);
  });

  it('429 is RateLimited and honours Retry-After (seconds or a date)', async () => {
    drive.failures.push({ when: () => true, res: fail(429, {}, { 'Retry-After': '12' }), times: 1 });
    const a = await provider.ensureRoot().catch((x) => x);
    expect(a).toBeInstanceOf(RateLimited);
    expect((a as RateLimited).retryAfterMs).toBe(12_000);
    drive.failures.push({ when: () => true, res: fail(429), times: 1 });
    expect(((await provider.ensureRoot().catch((x) => x)) as RateLimited).retryAfterMs).toBeNull();
    const date = new Date(Date.now() + 30_000).toUTCString();
    const b = (await mapHttpError(new Response('{}', { status: 429, headers: { 'Retry-After': date } }))) as RateLimited;
    expect(b.retryAfterMs).toBeGreaterThan(20_000);
    expect(b.retryAfterMs).toBeLessThanOrEqual(30_000);
  });

  it('404 is NotFound (from a plain read), 5xx is ServerError, a dead network is Offline', async () => {
    expect(await mapHttpError(new Response('{}', { status: 404 }))).toBeInstanceOf(NotFound);
    drive.failures.push({ when: () => true, res: fail(503), times: 1 });
    const e = await provider.ensureRoot().catch((x) => x);
    expect(e).toBeInstanceOf(ServerError);
    expect((e as ServerError).status).toBe(503);
    drive.offline = true;
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(Offline);
  });

  it('a cancelled request is Cancelled, not Offline', async () => {
    const ac = new AbortController();
    const p = new GoogleDriveProvider({
      getToken: async () => 't',
      cache,
      signal: ac.signal,
      fetch: (async () => {
        ac.abort();
        throw new DOMException('aborted', 'AbortError');
      }) as typeof fetch,
    });
    await expect(p.ensureRoot()).rejects.toBeInstanceOf(Cancelled);
  });

  it('error messages never contain Google\'s response body', async () => {
    const e = await mapHttpError(new Response(JSON.stringify({ error: { message: 'patient-detail-xyz', errors: [{ reason: 'weird' }] } }), { status: 403 }));
    expect(e.message).not.toContain('patient-detail-xyz');
  });
});

describe('fetchDriveAccountEmail', () => {
  it('reads the email from about, null on any problem', async () => {
    const ok = (async (url: string) => {
      expect(url).toBe(`${DRIVE_API}/about?fields=user(emailAddress)`);
      return new Response(JSON.stringify({ user: { emailAddress: 'dr@example.com' } }));
    }) as unknown as typeof fetch;
    expect(await fetchDriveAccountEmail('t', ok)).toBe('dr@example.com');
    expect(await fetchDriveAccountEmail('t', (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchDriveAccountEmail('t', (async () => { throw new Error('x'); }) as unknown as typeof fetch)).toBeNull();
  });
});

describe('reading everything back on a new device (restore)', () => {
  const fresh = () => new GoogleDriveProvider({ getToken: async () => 'tok-2', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });
  const lists = () => drive.log.filter((c) => c.method === 'GET' && !c.url.includes('alt=media'));
  const downloads = () => drive.log.filter((c) => c.method === 'GET' && c.url.includes('alt=media'));

  it('one list request names every picture of a case; the reads that follow need no search at all', async () => {
    await provider.putCase('c1', '{"k":1}', { updatedAt: 5 });
    for (const id of ['p0', 'p1', 'p2']) {
      await provider.putPhoto('c1', id, 'thumb', blob(1), 'image/jpeg');
      await provider.putPhoto('c1', id, 'full', blob(2, 2), 'image/jpeg');
    }
    await provider.putPhoto('other', 'x', 'thumb', blob(9), 'image/jpeg'); // another case's picture is not listed

    const device2 = fresh();
    for await (const _e of device2.listCases()) void _e;
    drive.log.length = 0;
    const thumbs = await device2.listPhotoFiles('c1', 'thumb');
    expect([...thumbs.keys()].sort()).toEqual(['p0', 'p1', 'p2']);
    expect(lists()).toHaveLength(1);
    expect(new URL(lists()[0]!.url).searchParams.get('q')).toBe("appProperties has { key='cc' and value='thumb' } and appProperties has { key='caseId' and value='c1' } and trashed = false");

    drive.log.length = 0;
    expect(await device2.getCase('c1')).toEqual({ k: 1 }); // the case file's id came with the listing
    for (const id of ['p0', 'p1', 'p2']) expect(await device2.getPhoto('c1', id, 'thumb')).not.toBeNull();
    expect(lists()).toHaveLength(0);
    expect(downloads()).toHaveLength(4);

    // The same for the full images, when a case is opened later.
    expect((await device2.listPhotoFiles('c1', 'full')).size).toBe(3);
    drive.log.length = 0;
    await device2.getPhoto('c1', 'p1', 'full');
    expect(lists()).toHaveLength(0);
  });

  it('the start-up check for a dentist with 200 cases is ONE list request (a page holds 1000), asking only for ids and properties', async () => {
    for (let i = 0; i < 200; i++) {
      (drive as unknown as { add: (m: unknown, c: Buffer) => unknown }).add({ name: 'case.json', appProperties: { cc: 'case', caseId: `c${i}`, updatedAt: String(100 + i), deleted: '0' } }, Buffer.alloc(0));
    }
    const device2 = fresh();
    drive.log.length = 0;
    const out = [];
    for await (const e of device2.listCases()) out.push(e);
    expect(out).toHaveLength(200);
    expect(drive.log).toHaveLength(1);
    const url = new URL(drive.log[0]!.url);
    expect(url.searchParams.get('pageSize')).toBe('1000');
    expect(url.searchParams.get('fields')).toBe('nextPageToken,files(id,appProperties)');
  });
});
