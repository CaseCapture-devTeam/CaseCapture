// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthExpired, Cancelled, NotFound, Offline, QuotaExceeded, RateLimited, ServerError, type CaseDisplay, type SaveExportRequest } from './provider';
import { GoogleDriveProvider, MemoryIdCache, RESUMABLE_THRESHOLD, UPLOAD_CHUNK, nameTag } from './google';
import { HttpDrive as Http, type Call } from './driveHttpFake';

/**
 * Exported files in Google Drive, against a small in-memory imitation of the parts of the Drive API the provider uses (see
 * `driveHttpFake.ts`): they go into the patient's folder, the same folder the backup uses.
 */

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

const disp = (over: Partial<CaseDisplay> = {}): CaseDisplay => ({ folderName: 'Ali Hassan', specialtyId: 'ortho', specialtyName: 'Orthodontics', ...over });
const req = (over: Partial<SaveExportRequest> = {}): SaveExportRequest => ({
  caseId: 'case-aaaa1111',
  format: 'pdf',
  display: disp(),
  fileName: 'Ali Hassan.pdf',
  blob: blobOf(1000),
  mime: 'application/pdf',
  ...over,
});
const folders = () => http.live('casedir');

describe('the folder layout', () => {
  it('puts the file in CaseCapture > specialty > patient, the same folder the backup uses (no separate exports folder)', async () => {
    const res = await provider.saveExport(req());
    expect(http.live('exportsroot')).toHaveLength(0);
    expect(folders()).toHaveLength(1);
    expect(folders()[0]).toMatchObject({ name: 'Ali Hassan', appProperties: { cc: 'casedir', caseId: 'case-aaaa1111', nm: nameTag('Ali Hassan'), sp: 'ortho', lay: '2' } });
    const files = http.byProp('export');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'Ali Hassan.pdf', mimeType: 'application/pdf', parents: [folders()[0]!.id], appProperties: { cc: 'export', caseId: 'case-aaaa1111', format: 'pdf' } });
    expect(http.pathOf(files[0]!.id)).toBe('CaseCapture/Orthodontics/Ali Hassan/Ali Hassan.pdf');
    expect(files[0]!.content.length).toBe(1000);
    expect(res).toMatchObject({
      fileId: files[0]!.id,
      folderId: folders()[0]!.id,
      folderLink: `https://drive.google.com/drive/folders/${folders()[0]!.id}`,
      webViewLink: expect.stringContaining(files[0]!.id),
      rootFolderId: http.live('root')[0]!.id,
      folderPath: ['CaseCapture', 'Orthodontics', 'Ali Hassan'],
    });
  });

  it('puts every format of a case in the same folder, and every case in its own, under ONE CaseCapture folder', async () => {
    await provider.saveExport(req({ format: 'pdf' }));
    await provider.saveExport(req({ format: 'pptx', fileName: 'Ali Hassan.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
    await provider.saveExport(req({ format: 'html', fileName: 'Ali Hassan.html', mime: 'text/html', blob: blobOf(300, 'text/html') }));
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona Said' }) }));
    expect(http.live('root')).toHaveLength(1);
    expect(http.live('specialtydir')).toHaveLength(1);
    expect(folders().map((f) => f.name).sort()).toEqual(['Ali Hassan', 'Mona Said']);
    const ali = folders().find((f) => f.appProperties.caseId === 'case-aaaa1111')!;
    expect(http.byProp('export').filter((f) => f.parents[0] === ali.id).map((f) => f.appProperties.format).sort()).toEqual(['html', 'pdf', 'pptx']);
    expect(http.byProp('export').find((f) => f.appProperties.format === 'html')!.mimeType).toBe('text/html');
  });

  it('a case in another specialty gets its own specialty folder', async () => {
    await provider.saveExport(req());
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona', specialtyId: 'endo', specialtyName: 'Endodontics' }) }));
    expect(http.live('specialtydir').map((f) => f.name).sort()).toEqual(['Endodontics', 'Orthodontics']);
  });

  it('two different cases with the same patient name in one specialty get " (2)", " (3)": stable, never renamed again', async () => {
    await provider.saveExport(req({ caseId: 'case-aaaa1111', display: disp({ folderName: 'Ali Hassan' }) }));
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Ali Hassan' }) }));
    await provider.saveExport(req({ caseId: 'case-cccc3333', display: disp({ folderName: 'Ali Hassan' }) }));
    expect(folders().map((f) => f.name).sort()).toEqual(['Ali Hassan', 'Ali Hassan (2)', 'Ali Hassan (3)']);
    // Saving the second case again does not rename or duplicate it, even after the first one is renamed away.
    await provider.saveExport(req({ caseId: 'case-aaaa1111', display: disp({ folderName: 'Somebody Else' }) }));
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Ali Hassan' }) }));
    expect(folders().find((f) => f.appProperties.caseId === 'case-bbbb2222')!.name).toBe('Ali Hassan (2)');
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
    expect(http.live('root')).toHaveLength(1);
    expect(http.live('specialtydir')).toHaveLength(1);
  });

  it('uses the remembered file id (replaceFileId) first; an id that belongs to something else is ignored', async () => {
    const first = await provider.saveExport(req());
    const other = await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona' }) }));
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

  it('a folder the dentist moved elsewhere in Drive is still found (not made again), and not moved back', async () => {
    const first = await provider.saveExport(req());
    http.items.get(first.folderId)!.parents = ['somewhere-else'];
    await provider.saveExport(req());
    await make({ cache: new MemoryIdCache() }).saveExport(req());
    expect(folders()).toHaveLength(1);
    expect(http.byProp('export')).toHaveLength(1);
    expect(http.items.get(first.folderId)!.parents).toEqual(['somewhere-else']);
  });

  it('a file or folder in the trash is made again; one deleted for good too', async () => {
    const first = await provider.saveExport(req());
    http.items.get(first.fileId)!.trashed = true;
    const second = await provider.saveExport(req());
    expect(second.fileId).not.toBe(first.fileId);
    expect(second.folderId).toBe(first.folderId);

    http.items.get(first.folderId)!.trashed = true; // what is inside a trashed folder is in the trash too
    const third = await provider.saveExport(req());
    expect(third.folderId).not.toBe(first.folderId);
    expect(http.pathOf(third.folderId)).toBe('CaseCapture/Orthodontics/Ali Hassan');
    expect(http.items.get(third.fileId)!.parents).toEqual([third.folderId]);

    // Deleted for good (the remembered ids now lead nowhere).
    http.items.delete(third.fileId);
    http.items.delete(third.folderId);
    const fourth = await provider.saveExport(req());
    expect(http.items.get(fourth.folderId)).toBeDefined();
    expect(http.items.get(fourth.fileId)!.parents).toEqual([fourth.folderId]);
    expect(http.live('export')).toHaveLength(1);
  });

  it('a specialty folder that is gone is made again when a new patient folder is needed', async () => {
    const first = await provider.saveExport(req());
    http.items.get(http.live('specialtydir')[0]!.id)!.trashed = true;
    const second = await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona' }) }));
    expect(http.live('specialtydir')).toHaveLength(1);
    expect(http.items.get(second.folderId)!.parents).toEqual([http.live('specialtydir')[0]!.id]);
    expect(first.folderId).not.toBe(second.folderId);
  });
});

describe('renaming and moving', () => {
  it('a renamed patient renames the SAME folder and the exported file (on the next export OR backup)', async () => {
    const first = await provider.saveExport(req());
    const second = await provider.saveExport(req({ display: disp({ folderName: 'Ali Hassan Mahmoud' }), fileName: 'Ali Hassan Mahmoud.pdf' }));
    expect(second.folderId).toBe(first.folderId);
    expect(folders()).toHaveLength(1);
    expect(folders()[0]!.name).toBe('Ali Hassan Mahmoud');
    expect(http.items.get(second.fileId)!.name).toBe('Ali Hassan Mahmoud.pdf');
    expect(second.folderPath).toEqual(['CaseCapture', 'Orthodontics', 'Ali Hassan Mahmoud']);
  });

  it('a backup pass (prepareCase) that sees the rename first renames the folder AND its exported files; the later export finds nothing left to rename', async () => {
    const first = await provider.saveExport(req());
    await provider.saveExport(req({ format: 'pptx', fileName: 'Ali Hassan.pptx', mime: 'application/x' }));
    await provider.prepareCase('case-aaaa1111', disp({ folderName: 'Ali Hassan Mahmoud' }));
    expect(http.items.get(first.folderId)!.name).toBe('Ali Hassan Mahmoud');
    expect(http.live('export').map((f) => f.name).sort()).toEqual(['Ali Hassan Mahmoud.pdf', 'Ali Hassan Mahmoud.pptx']);
    http.log.length = 0;
    await provider.saveExport(req({ display: disp({ folderName: 'Ali Hassan Mahmoud' }), fileName: 'Ali Hassan Mahmoud.pdf' }));
    expect(http.log.filter((c) => c.method === 'PATCH' && !c.url.includes('/upload/'))).toHaveLength(0);
  });

  it('a folder the dentist renamed in Drive keeps their name while the patient name is unchanged', async () => {
    const first = await provider.saveExport(req());
    http.items.get(first.folderId)!.name = 'My own name';
    await provider.saveExport(req());
    await make({ cache: new MemoryIdCache() }).saveExport(req());
    await provider.prepareCase('case-aaaa1111', disp());
    expect(http.items.get(first.folderId)!.name).toBe('My own name');
    // ... and the patient's own rename wins over it.
    await provider.prepareCase('case-aaaa1111', disp({ folderName: 'Ali H.' }));
    expect(http.items.get(first.folderId)!.name).toBe('Ali H.');
  });

  it('renaming onto a name another case already uses in the same specialty gets a suffix', async () => {
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona Said' }) }));
    const first = await provider.saveExport(req({ display: disp({ folderName: 'Ali' }) }));
    await provider.saveExport(req({ display: disp({ folderName: 'Mona Said' }) }));
    expect(http.items.get(first.folderId)!.name).toBe('Mona Said (2)');
    expect(new Set(folders().map((f) => f.name.toLowerCase())).size).toBe(2);
  });

  it('a specialty changed moves the folder (with everything in it) to the other specialty folder; the old specialty folder is NEVER removed (the app cannot see what a dentist keeps in it)', async () => {
    const first = await provider.saveExport(req());
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona' }) }));
    await provider.prepareCase('case-aaaa1111', disp({ specialtyId: 'endo', specialtyName: 'Endodontics' }));
    expect(http.pathOf(first.folderId)).toBe('CaseCapture/Endodontics/Ali Hassan');
    expect(http.pathOf(first.fileId)).toBe('CaseCapture/Endodontics/Ali Hassan/Ali Hassan.pdf');
    expect(http.live('specialtydir').map((f) => f.name).sort()).toEqual(['Endodontics', 'Orthodontics']);
    // Mona moves too: Orthodontics is now empty as far as the app can tell, and still stays.
    await provider.prepareCase('case-bbbb2222', disp({ folderName: 'Mona', specialtyId: 'endo', specialtyName: 'Endodontics' }));
    expect(http.live('specialtydir').map((f) => f.name).sort()).toEqual(['Endodontics', 'Orthodontics']);
    expect(http.live('casedir')).toHaveLength(2);
  });

  it('a specialty folder keeps the name it was made with (no rename when the language changes)', async () => {
    await provider.saveExport(req());
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona', specialtyName: 'تقويم الأسنان' }) }));
    expect(http.live('specialtydir').map((f) => f.name)).toEqual(['Orthodontics']);
  });
});

describe('keep both', () => {
  it('makes a NEW file next to the old one; the old one is untouched and stays the one replaced later', async () => {
    const first = await provider.saveExport(req({ blob: blobOf(100) }));
    const copy = await provider.saveExport(req({ keepBoth: true, fileName: 'Ali Hassan (2026-10-02 14-30).pdf', blob: blobOf(120) }));
    expect(copy.fileId).not.toBe(first.fileId);
    expect(http.items.get(first.fileId)!.content.length).toBe(100);
    expect(http.items.get(copy.fileId)).toMatchObject({ name: 'Ali Hassan (2026-10-02 14-30).pdf', appProperties: { cc: 'exportcopy', format: 'pdf' } });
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
    expect(uploads[0]!.url).toContain('fields=id%2CwebViewLink%2Cparents%2Ctrashed');
    expect(http.chunks()).toHaveLength(0);
  });

  it('a file over 5 MB uses a resumable upload: one session request with the details, then pieces of 4 MiB, ending with 200/201', async () => {
    const size = 5 * 1024 * 1024 + 1234;
    const progress: [number, number][] = [];
    const res = await provider.saveExport(req({ blob: blobOf(size), onProgress: (s, t) => progress.push([s, t]) }));
    const start = http.log.find((c) => c.url.includes('uploadType=resumable'))!;
    expect(start.method).toBe('POST');
    expect(start.url).toContain('fields=id%2CwebViewLink%2Cparents%2Ctrashed');
    expect(start.headers['X-Upload-Content-Type']).toBe('application/pdf');
    expect(start.headers['X-Upload-Content-Length']).toBe(String(size));
    expect(start.headers.Authorization).toBe('Bearer tok-1');
    expect(JSON.parse(start.body!.toString())).toMatchObject({ name: 'Ali Hassan.pdf', appProperties: { cc: 'export', caseId: 'case-aaaa1111', format: 'pdf' }, parents: [folders()[0]!.id] });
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

describe('getCaseFolder (the folder of a case, also on a device that never saved anything)', () => {
  it('is null when there is none, and creates nothing', async () => {
    expect(await provider.getCaseFolder('case-aaaa1111')).toBeNull();
    expect(http.items.size).toBe(0);
  });

  it('finds the folder by its tag with an EMPTY memory (a case restored on a second device), and null again when it is in the bin', async () => {
    const res = await provider.saveExport(req());
    const second = make({ cache: new MemoryIdCache() });
    expect(await second.getCaseFolder('case-aaaa1111')).toEqual({ id: res.folderId, link: res.folderLink });
    http.items.get(res.folderId)!.trashed = true;
    expect(await make({ cache: new MemoryIdCache() }).getCaseFolder('case-aaaa1111')).toBeNull();
  });

  it('never returns the folder of another case', async () => {
    await provider.saveExport(req());
    expect(await make({ cache: new MemoryIdCache() }).getCaseFolder('case-bbbb2222')).toBeNull();
  });
});

describe('listExports (the files of a case, on any device)', () => {
  const pptx = { format: 'pptx' as const, fileName: 'Ali Hassan.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', blob: blobOf(2048, 'application/octet-stream') };

  it('is empty for a case with nothing exported, and creates nothing', async () => {
    expect(await provider.listExports('case-aaaa1111')).toEqual([]);
    expect(http.items.size).toBe(0);
  });

  it('lists every exported file with its name, format, size and link; a device with an empty memory sees the same', async () => {
    await provider.saveExport(req());
    await provider.saveExport(req(pptx));
    await provider.saveExport(req({ caseId: 'case-bbbb2222', display: disp({ folderName: 'Mona Said' }), fileName: 'Mona Said.pdf' }));
    const fresh = make({ cache: new MemoryIdCache() });
    const files = await fresh.listExports('case-aaaa1111');
    expect(files.map((f) => [f.name, f.format, f.copy, f.size]).sort()).toEqual([
      ['Ali Hassan.pdf', 'pdf', false, 1000],
      ['Ali Hassan.pptx', 'pptx', false, 2048],
    ]);
    for (const f of files) {
      expect(f.fileId).toBeTruthy();
      expect(f.webViewLink).toContain(f.fileId);
      expect(f.modifiedAt).toBeGreaterThan(0);
    }
    // Newest first.
    expect(files.map((f) => f.modifiedAt)).toEqual([...files.map((f) => f.modifiedAt)].sort((a, b) => b - a));
    expect((await fresh.listExports('case-bbbb2222')).map((f) => f.name)).toEqual(['Mona Said.pdf']);
  });

  it('shows a "keep both" copy next to the main file and marks it as a copy', async () => {
    await provider.saveExport(req());
    await provider.saveExport(req({ keepBoth: true, fileName: 'Ali Hassan (2026-10-02 10-00).pdf' }));
    const files = await provider.listExports('case-aaaa1111');
    expect(files).toHaveLength(2);
    expect(files.filter((f) => f.copy).map((f) => f.name)).toEqual(['Ali Hassan (2026-10-02 10-00).pdf']);
    expect(files.filter((f) => !f.copy)).toHaveLength(1);
  });

  it('follows every page of the answer and leaves out files in the bin', async () => {
    http.pageSize = 2;
    for (const fmt of ['pdf', 'pptx', 'html'] as const) await provider.saveExport(req({ format: fmt, fileName: `Ali Hassan.${fmt}` }));
    await provider.saveExport(req({ keepBoth: true, fileName: 'copy1.pdf' }));
    await provider.saveExport(req({ keepBoth: true, fileName: 'copy2.pdf' }));
    expect(await make({ cache: new MemoryIdCache() }).listExports('case-aaaa1111')).toHaveLength(5);
    const first = (await provider.listExports('case-aaaa1111'))[0]!;
    http.items.get(first.fileId)!.trashed = true;
    expect(await make({ cache: new MemoryIdCache() }).listExports('case-aaaa1111')).toHaveLength(4);
  });

  it('maps problems to the usual typed errors (offline, sign-in)', async () => {
    await provider.saveExport(req());
    http.offline = true;
    await expect(provider.listExports('case-aaaa1111')).rejects.toBeInstanceOf(Offline);
    http.offline = false;
    http.failures.push({ when: (c) => c.url.includes('/files?'), make: () => new Response('{}', { status: 401 }), times: 99 });
    await expect(provider.listExports('case-aaaa1111')).rejects.toBeInstanceOf(AuthExpired);
  });
});

describe('downloadExport', () => {
  it('returns the content of an exported file (also a "keep both" copy) from a device with an empty memory', async () => {
    await provider.saveExport(req({ blob: blobOf(1500) }));
    await provider.saveExport(req({ keepBoth: true, fileName: 'copy.pdf', blob: blobOf(700) }));
    const fresh = make({ cache: new MemoryIdCache() });
    const files = await fresh.listExports('case-aaaa1111');
    const main = files.find((f) => !f.copy)!;
    const copy = files.find((f) => f.copy)!;
    expect((await fresh.downloadExport(main.fileId)).size).toBe(1500);
    expect((await fresh.downloadExport(copy.fileId)).size).toBe(700);
  });

  it('refuses anything that is not an exported file: a case file, a folder, a missing id', async () => {
    const res = await provider.saveExport(req());
    await expect(provider.downloadExport(res.folderId)).rejects.toBeInstanceOf(NotFound);
    await expect(provider.downloadExport('nope')).rejects.toBeInstanceOf(NotFound);
    http.items.get(res.fileId)!.trashed = true;
    await expect(provider.downloadExport(res.fileId)).rejects.toBeInstanceOf(NotFound);
  });
});

describe('nameTag', () => {
  it('is stable, ignores outer spaces but not letter case, and differs for a different name', () => {
    expect(nameTag(' Ali ')).toBe(nameTag('Ali'));
    expect(nameTag('ali')).not.toBe(nameTag('Ali'));
    expect(nameTag('Ali')).not.toBe(nameTag('Ali H'));
    expect(nameTag('علي حسن')).toMatch(/^[0-9a-f]{8}$/);
  });
});
