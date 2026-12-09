// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthExpired, Cancelled, NotFound, Offline, PicturesUnreadable, QuotaExceeded, RateLimited, ServerError, type CaseDisplay } from './provider';
import { HttpDrive, parseMultipart, type Call, type Item as FakeFile } from './driveHttpFake';
import { DRIVE_API, DRIVE_UPLOAD, GoogleDriveProvider, MemoryIdCache, fetchDriveAccountEmail, mapHttpError, photoExtension } from './google';

type LoggedCall = Call;

let drive: HttpDrive;
let cache: MemoryIdCache;
let provider: GoogleDriveProvider;
beforeEach(() => {
  drive = new HttpDrive();
  cache = new MemoryIdCache();
  provider = new GoogleDriveProvider({ getToken: async () => 'tok-1', cache, fetch: drive.fetch as typeof fetch });
});

const blob = (...bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
const bytesOf = (f: FakeFile) => [...f.content];

const disp = (over: Partial<CaseDisplay> = {}): CaseDisplay => ({ folderName: 'Ahmed Mohamed Ali', specialtyId: 'ortho', specialtyName: 'Orthodontics', ...over });
const otherDevice = () => new GoogleDriveProvider({ getToken: async () => 't', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch });

describe('ensureRoot', () => {
  it('creates the "CaseCapture" folder once, tagged with appProperties (and the layout version), and finds it again', async () => {
    const first = await provider.ensureRoot();
    expect(first).toEqual({ id: expect.any(String), created: true, layout: '2' });
    const roots = drive.byProp('root');
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ name: 'CaseCapture', mimeType: 'application/vnd.google-apps.folder', appProperties: { cc: 'root', layout: '2' } });

    expect(await provider.ensureRoot()).toEqual({ id: first.id, created: false, layout: '2' });
    // A new device (nothing remembered) finds it by its property instead of making a second one.
    expect(await otherDevice().ensureRoot()).toEqual({ id: first.id, created: false, layout: '2' });
    expect(drive.byProp('root')).toHaveLength(1);
  });

  it('notices the folder is gone (deleted or in the trash) and makes a new one, forgetting what it remembered', async () => {
    const { id } = await provider.ensureRoot();
    await cache.set('casedir:c1', 'stale');
    drive.items.get(id)!.trashed = true;
    const again = await provider.ensureRoot();
    expect(again.created).toBe(true);
    expect(again.id).not.toBe(id);
    expect(await cache.get('casedir:c1')).toBeUndefined();

    drive.items.delete(again.id);
    expect((await provider.ensureRoot()).created).toBe(true);
  });

  it('a root the dentist renamed or moved is still THE root: never "created" (that would send everything again)', async () => {
    const first = await provider.ensureRoot();
    drive.items.get(first.id)!.name = 'My dental backups';
    drive.items.get(first.id)!.parents = ['somewhere-else'];
    expect(await provider.ensureRoot()).toMatchObject({ id: first.id, created: false });
    expect(await otherDevice().ensureRoot()).toMatchObject({ id: first.id, created: false });
    expect(drive.byProp('root')).toHaveLength(1);
  });

  it('an older Drive (a root without a layout tag) reports no layout', async () => {
    drive.add({ name: 'CaseCapture backup', mimeType: 'application/vnd.google-apps.folder', appProperties: { cc: 'root' } }, Buffer.alloc(0));
    expect(await provider.ensureRoot()).toMatchObject({ created: false, layout: null });
  });

  it('uses the bearer token on every call and sends no Google script', async () => {
    await provider.ensureRoot();
    expect(drive.log.every((c) => c.headers.Authorization === 'Bearer tok-1')).toBe(true);
    expect(drive.log.every((c) => c.url.startsWith('https://www.googleapis.com/'))).toBe(true);
  });
});

describe('putCase', () => {
  it('builds CaseCapture > specialty > patient > "App backup (do not edit)" > case.json, then updates the same file (no duplicate)', async () => {
    const res = await provider.putCase('c1', '{"a":1}', { updatedAt: 111 }, undefined, disp());
    expect(drive.layout()).toEqual([
      'CaseCapture/ [root]',
      'CaseCapture/Orthodontics/ [specialtydir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/ [casedir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/ [backupdir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/case.json [case]',
    ]);
    const files = drive.byProp('case');
    expect(files[0]).toMatchObject({ id: res.fileId, name: 'case.json', appProperties: { cc: 'case', caseId: 'c1', updatedAt: '111', deleted: '0' } });
    expect(files[0]!.content.toString()).toBe('{"a":1}');
    expect(files[0]!.parents).toEqual([drive.byProp('backupdir')[0]!.id]);
    expect(drive.byProp('casedir')[0]).toMatchObject({ id: res.folderId, appProperties: { cc: 'casedir', caseId: 'c1', lay: '2' } });
    expect(drive.byProp('specialtydir')[0]!.appProperties).toEqual({ cc: 'specialtydir', specialty: 'ortho' });

    const createsBefore = drive.creates().length;
    const second = await provider.putCase('c1', '{"a":2}', { updatedAt: 222 }, undefined, disp());
    expect(second).toEqual(res);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"a":2}');
    expect(drive.byProp('case')[0]!.appProperties.updatedAt).toBe('222');
    // The repeat made a PATCH only: no create call at all.
    expect(drive.creates().length).toBe(createsBefore);
    expect(drive.log.at(-1)!.method).toBe('PATCH');
  });

  it('a fresh device (nothing remembered) updates the existing file found by appProperties instead of duplicating it', async () => {
    const first = await provider.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, disp());
    const second = await otherDevice().putCase('c1', '{"v":2}', { updatedAt: 2 }, undefined, disp());
    expect(second).toEqual(first);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('casedir')).toHaveLength(1);
    expect(drive.byProp('root')).toHaveLength(1);
    expect(drive.byProp('specialtydir')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"v":2}');
  });

  it('recovers from a remembered file id that gives 404: searches by appProperties, then creates if none', async () => {
    const first = await provider.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, disp());
    // 1) the remembered id is wrong but the file exists under its properties
    await cache.set('casefile:c1', 'ghost');
    const second = await provider.putCase('c1', '{"v":2}', { updatedAt: 2 }, undefined, disp());
    expect(second.fileId).toBe(first.fileId);
    expect(await cache.get('casefile:c1')).toBe(first.fileId);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"v":2}');
    // 2) the file was really deleted: a new one is created
    drive.items.delete(first.fileId);
    const third = await provider.putCase('c1', '{"v":3}', { updatedAt: 3 }, undefined, disp());
    expect(third.fileId).not.toBe(first.fileId);
    expect(drive.byProp('case')).toHaveLength(1);
    expect(drive.byProp('case')[0]!.content.toString()).toBe('{"v":3}');
  });

  it('recovers from a stale remembered case folder: finds or recreates it (and what is inside) and keeps going', async () => {
    const first = await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp());
    // Deleting the folder for good takes what is inside with it.
    await drive.fetch(`${DRIVE_API}/files/${first.folderId}`, { method: 'DELETE' });
    expect(drive.byProp('case')).toHaveLength(0);
    const again = await provider.putCase('c1', '{"back":true}', { updatedAt: 2 }, { folderId: first.folderId }, disp());
    expect(again.folderId).not.toBe(first.folderId);
    expect(drive.pathOf(again.fileId)).toBe('CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/case.json');
    expect(drive.live('casedir')).toHaveLength(1);
    expect(await cache.get('casedir:c1')).toBe(again.folderId);
  });

  it('uses the folder id the device remembers on the case as a hint (no search for the folder, no new folder)', async () => {
    const first = await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp());
    const fresh = otherDevice();
    drive.log.length = 0;
    await fresh.putCase('c1', '{}', { updatedAt: 2 }, { folderId: first.folderId }, disp());
    // The folder is read by its id (and its tags checked); it is not searched for.
    expect(drive.log.filter((c) => c.method === 'GET' && new URL(c.url).searchParams.get('q')?.includes("value='casedir'"))).toHaveLength(0);
    expect(drive.byProp('casedir')).toHaveLength(1);
  });

  it('a wrong hint (the id of something else) is not trusted: the case folder is found by its tags', async () => {
    const a = await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp({ folderName: 'Ali' }));
    const b = await provider.putCase('c2', '{}', { updatedAt: 1 }, undefined, disp({ folderName: 'Mona' }));
    const res = await otherDevice().putCase('c1', '{}', { updatedAt: 2 }, { folderId: b.folderId }, disp({ folderName: 'Ali' }));
    expect(res.folderId).toBe(a.folderId);
  });

  it('sends one multipart/related request: JSON details first, then the content', async () => {
    await provider.putCase('c1', '{"x":"é"}', { updatedAt: 7 }, undefined, disp());
    const upload = drive.log.find((c) => c.method === 'POST' && c.url.startsWith(DRIVE_UPLOAD))!;
    expect(upload.url).toBe(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,trashed`);
    expect(upload.headers['Content-Type']).toMatch(/^multipart\/related; boundary=cc[0-9a-f]+$/);
    const { meta, mediaHead, media } = parseMultipart(upload.body!, upload.headers['Content-Type']!);
    expect(meta).toMatchObject({ name: 'case.json', mimeType: 'application/json', appProperties: { cc: 'case', caseId: 'c1', updatedAt: '7', deleted: '0' } });
    expect(meta.parents).toHaveLength(1);
    expect(mediaHead).toContain('Content-Type: application/json');
    expect(media.toString('utf8')).toBe('{"x":"é"}');
    // Updates do not move the file: no parents in the details (the app's own file name case.json is written again so a file once kept as an older copy gets it back).
    await provider.putCase('c1', '{}', { updatedAt: 8 }, undefined, disp());
    const patch = drive.log.filter((c) => c.method === 'PATCH').at(-1)!;
    expect(patch.url).toMatch(/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\/id\d+\?uploadType=multipart&fields=id,trashed,appProperties$/);
    const sent = parseMultipart(patch.body!, patch.headers['Content-Type']!).meta;
    expect(sent.parents).toBeUndefined();
    expect(sent.name).toBeUndefined(); // no name and no identity tags on an update: a file kept as an older copy stays one
    expect(sent.appProperties).toEqual({ updatedAt: '8', deleted: '0' });
  });

  it('without display information the case still lands somewhere safe, and a later real prepareCase puts it right', async () => {
    const res = await provider.putCase('c1', '{}', { updatedAt: 1 });
    expect(drive.pathOf(res.folderId)).toBe('CaseCapture/Other/Unnamed case c1');
    await provider.prepareCase('c1', disp());
    expect(drive.pathOf(res.folderId)).toBe('CaseCapture/Orthodontics/Ahmed Mohamed Ali');
    // The stand-in "Other cases" folder is NOT removed (the app cannot see what a dentist keeps in a folder): it is left as it is.
    expect(drive.live('specialtydir').map((f) => f.name).sort()).toEqual(['Orthodontics', 'Other']);
  });
});

describe('photos', () => {
  const named = (name: string) => ({ name });

  it('stores the full image under Photos/ with a readable name and the thumbnail under App backup/thumbs/ with a machine name, and updates in place', async () => {
    await provider.prepareCase('c1', disp());
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1, 2, 3), 'image/png', { fileId: null }, named('01 Frontal smile'));
    const thumb = await provider.putPhoto('c1', 'p1', 'thumb', blob(9), 'image/jpeg');
    const photo = drive.items.get(full.fileId)!;
    const th = drive.items.get(thumb.fileId)!;
    expect(photo).toMatchObject({ name: '01 Frontal smile.png', appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p1', nm: expect.any(String) } });
    expect(th).toMatchObject({ name: 'p1.jpg', appProperties: { cc: 'thumb', caseId: 'c1', photoId: 'p1' } });
    expect(bytesOf(photo)).toEqual([1, 2, 3]);
    expect(drive.pathOf(photo.id)).toBe('CaseCapture/Orthodontics/Ahmed Mohamed Ali/Photos/01 Frontal smile.png');
    expect(drive.pathOf(th.id)).toBe('CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/thumbs/p1.jpg');

    const again = await provider.putPhoto('c1', 'p1', 'full', blob(4, 5), 'image/png', { fileId: full.fileId }, named('01 Frontal smile'));
    expect(again.fileId).toBe(full.fileId);
    expect(drive.byProp('photo')).toHaveLength(1);
    expect(bytesOf(drive.byProp('photo')[0]!)).toEqual([4, 5]);
    expect(drive.byProp('photosdir')).toHaveLength(1);
  });

  it('an update without a name never puts a machine name back over a readable one', async () => {
    await provider.prepareCase('c1', disp());
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg', undefined, named('02 Smile'));
    await provider.putPhoto('c1', 'p1', 'full', blob(2), 'image/jpeg');
    expect(drive.items.get(full.fileId)!.name).toBe('02 Smile.jpg');
  });

  it('a photo sent before anything else (no case folder yet) still makes the folders, once', async () => {
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg');
    expect(drive.items.get(full.fileId)).toMatchObject({ name: 'p1.jpg' });
    expect(drive.live('casedir')).toHaveLength(1);
    expect(drive.live('photosdir')).toHaveLength(1);
  });

  it('a wrong remembered file id (hint) is searched again, never duplicated', async () => {
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg');
    const again = await otherDevice().putPhoto('c1', 'p1', 'full', blob(2), 'image/jpeg', { fileId: 'ghost' });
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

  it('keeps the untouched original of an edited photo under App backup/originals/, next to (never instead of) the picture', async () => {
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(1, 2, 3), 'image/jpeg', { fileId: null });
    const orig = await provider.putPhoto('c1', 'p1', 'orig', blob(7, 7, 7, 7), 'image/png');
    const file = drive.items.get(orig.fileId)!;
    expect(orig.fileId).not.toBe(full.fileId);
    expect(file).toMatchObject({ name: 'p1.png', appProperties: { cc: 'orig', caseId: 'c1', photoId: 'p1' } });
    expect(drive.items.get(file.parents[0]!)).toMatchObject({ name: 'originals', appProperties: { cc: 'originalsdir', caseId: 'c1' } });
    expect(drive.pathOf(file.id)).toMatch(/\/App backup \(do not edit\)\/originals\/p1\.png$/);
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
    const device2 = otherDevice();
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
    drive.items.set('dup', { id: 'dup', name: 'case.json', parents: [], trashed: false, created: 99, visibleAt: 0, revisions: 1, modified: 99, content: Buffer.from('{}'), appProperties: { cc: 'case', caseId: 'c3', updatedAt: '5', deleted: '0' } });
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
    const f = drive.items.get(fileId)!;
    expect(f.appProperties).toEqual({ cc: 'case', caseId: 'c1', updatedAt: '900', deleted: '1' });
    expect(f.content.toString()).not.toContain('Secret');
    expect(JSON.parse(f.content.toString())).toMatchObject({ kind: 'deleted', caseId: 'c1', deletedAt: 900 });
    await provider.markDeleted('never', 5);
    expect(drive.byProp('case').find((x) => x.appProperties.caseId === 'never')!.appProperties.deleted).toBe('1');
  });

  it('keeps one library.json in App data (do not edit), updated in place', async () => {
    expect(await provider.getLibrary()).toBeNull();
    await provider.putLibrary('{"a":1}');
    await provider.putLibrary('{"a":2}');
    expect(drive.byProp('library')).toHaveLength(1);
    expect(drive.pathOf(drive.byProp('library')[0]!.id)).toBe('CaseCapture/App data (do not edit)/library.json');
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
    drive.failures.push({ when: () => true, make: fail(401), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(AuthExpired);
  });

  it('403 storageQuotaExceeded is QuotaExceeded; other 403 reasons map to RateLimited / AuthExpired / ServerError', async () => {
    drive.failures.push({ when: onWrite, make: fail(403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), times: 1 });
    await expect(provider.putCase('c1', '{}', { updatedAt: 1 })).rejects.toBeInstanceOf(QuotaExceeded);
    for (const reason of ['rateLimitExceeded', 'userRateLimitExceeded']) {
      drive.failures.push({ when: () => true, make: fail(403, { error: { errors: [{ reason }] } }, { 'Retry-After': '7' }), times: 1 });
      const e = await provider.ensureRoot().catch((x) => x);
      expect(e).toBeInstanceOf(RateLimited);
      expect((e as RateLimited).retryAfterMs).toBe(7000);
    }
    drive.failures.push({ when: () => true, make: fail(403, { error: { errors: [{ reason: 'insufficientPermissions' }] } }), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(AuthExpired);
    drive.failures.push({ when: () => true, make: fail(403, { error: { errors: [{ reason: 'somethingElse' }] } }), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(ServerError);
    drive.failures.push({ when: () => true, make: fail(403, 'not json'), times: 1 });
    await expect(provider.ensureRoot()).rejects.toBeInstanceOf(ServerError);
  });

  it('429 is RateLimited and honours Retry-After (seconds or a date)', async () => {
    drive.failures.push({ when: () => true, make: fail(429, {}, { 'Retry-After': '12' }), times: 1 });
    const a = await provider.ensureRoot().catch((x) => x);
    expect(a).toBeInstanceOf(RateLimited);
    expect((a as RateLimited).retryAfterMs).toBe(12_000);
    drive.failures.push({ when: () => true, make: fail(429), times: 1 });
    expect(((await provider.ensureRoot().catch((x) => x)) as RateLimited).retryAfterMs).toBeNull();
    const date = new Date(Date.now() + 30_000).toUTCString();
    const b = (await mapHttpError(new Response('{}', { status: 429, headers: { 'Retry-After': date } }))) as RateLimited;
    expect(b.retryAfterMs).toBeGreaterThan(20_000);
    expect(b.retryAfterMs).toBeLessThanOrEqual(30_000);
  });

  it('404 is NotFound (from a plain read), 5xx is ServerError, a dead network is Offline', async () => {
    expect(await mapHttpError(new Response('{}', { status: 404 }))).toBeInstanceOf(NotFound);
    drive.failures.push({ when: () => true, make: fail(503), times: 1 });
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

describe('a picture that cannot be read', () => {
  it('is reported as that, not as a lost connection; a lost connection with a readable picture stays "offline"', async () => {
    let down = true;
    const flaky = new GoogleDriveProvider({
      getToken: async () => 'tok-1',
      cache: new MemoryIdCache(),
      fetch: ((url: string, init?: RequestInit) => (down && String(url).includes('/upload/') ? Promise.reject(new TypeError('Failed to fetch')) : drive.fetch(url, init))) as typeof fetch,
    });
    const stuck = blob(1, 2, 3);
    // A stored picture whose reader is stuck: its size and type answer, its bytes do not.
    stuck.slice = (() => ({ arrayBuffer: () => Promise.reject(new Error('reader stuck')) })) as never;
    await expect(flaky.putPhoto('c1', 'p1', 'full', stuck, 'image/jpeg', undefined, undefined)).rejects.toBeInstanceOf(PicturesUnreadable);
    await expect(flaky.putPhoto('c1', 'p1', 'full', blob(1, 2, 3), 'image/jpeg')).rejects.toBeInstanceOf(Offline);
    down = false;
    expect((await flaky.putPhoto('c1', 'p1', 'full', blob(1, 2, 3), 'image/jpeg')).fileId).toBeTruthy();
  });
});
