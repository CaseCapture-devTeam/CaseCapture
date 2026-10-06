import { describe, expect, it } from 'vitest';
import type { DriveCaller, DriveReply, DriveRequest } from './driveCall';
import { PUBLIC_API_KEY, cleanUp, createTestFolder, isDriveId, makeEditable, readAsOtherAccount, readWithoutSignIn, shareAsReader, testFolderName, writeAsOtherAccount } from './driveTest';

const FOLDER = 'FOLDERID0123456789';
const PERM = 'anyoneWithLink01';
const ok = (json: unknown = {}, status = 200): DriveReply => ({ status, ok: true, reason: null, json });
const bad = (status: number, reason: string): DriveReply => ({ status, ok: false, reason, json: { error: { errors: [{ reason }] } } });

/** A fake Drive: answers by the first matching rule, and remembers every request. */
function fake(rules: [(r: DriveRequest) => boolean, DriveReply][]): DriveCaller & { calls: DriveRequest[] } {
  const calls: DriveRequest[] = [];
  return {
    calls,
    async call(req) {
      calls.push(req);
      return rules.find(([m]) => m(req))?.[1] ?? ok();
    },
  };
}
const url = (part: string) => (r: DriveRequest) => r.url.includes(part);

describe('isDriveId and the folder name', () => {
  it('accepts Drive ids and nothing that could change an address', () => {
    expect(isDriveId(FOLDER)).toBe(true);
    for (const s of ['', 'short', 'a/b/cdefghijkl', "x' or '1'='1abcdef", 'a b c d e f g h i j', '../../etc/passwd']) expect(isDriveId(s)).toBe(false);
  });
  it('names the test folder with the date', () => {
    expect(testFolderName(new Date('2026-10-06T10:00:00Z'))).toBe('CaseCapture team test 2026-10-06');
  });
});

describe('step 1: make the test folder', () => {
  it('makes the folder, the journal subfolder and case.json, and gives back the ids', async () => {
    let n = 0;
    const d: DriveCaller & { calls: DriveRequest[] } = {
      calls: [],
      async call(req) {
        this.calls.push(req);
        return ok({ id: `ID000000000${++n}` });
      },
    };
    const r = await createTestFolder(d, new Date('2026-10-06T00:00:00Z'));
    expect(r.outcome).toBe('pass');
    expect(r.lines.map((l) => [l.call, l.status, l.ok])).toEqual([
      ['folder', 200, true],
      ['journal', 200, true],
      ['caseFile', 200, true],
    ]);
    expect(r.data).toEqual({ folderId: 'ID0000000001', journalId: 'ID0000000002', fileId: 'ID0000000003' });
    expect(d.calls[0]).toMatchObject({ method: 'POST', json: { name: 'CaseCapture team test 2026-10-06', mimeType: 'application/vnd.google-apps.folder' } });
    expect(d.calls[1]!.json).toMatchObject({ name: 'journal', parents: ['ID0000000001'] });
    expect(d.calls[2]!.url).toContain('uploadType=multipart');
    expect(await d.calls[2]!.upload!.body.text()).toContain('{"test":true}');
  });
  it("fails with the status and Google's reason, and stops", async () => {
    const d = fake([[() => true, bad(403, 'insufficientFilePermissions')]]);
    const r = await createTestFolder(d);
    expect(r).toMatchObject({ outcome: 'fail', lines: [{ call: 'folder', status: 403, ok: false, reason: 'insufficientFilePermissions' }] });
    expect(d.calls).toHaveLength(1);
  });
  it('fails when a later call fails, and still gives back the folder to clean up', async () => {
    const d = fake([
      [url('uploadType'), bad(500, 'backendError')],
      [() => true, ok({ id: 'ID00000000AA' })],
    ]);
    const r = await createTestFolder(d);
    expect(r.outcome).toBe('fail');
    expect(r.lines.at(-1)).toMatchObject({ call: 'caseFile', status: 500, reason: 'backendError' });
    expect(r.data!.folderId).toBe('ID00000000AA');
  });
});

describe('step 2: share by link as a reader', () => {
  it('asks for "anyone" as a reader and reports the role and the permission id', async () => {
    const d = fake([[() => true, ok({ id: PERM, role: 'reader', type: 'anyone' })]]);
    const r = await shareAsReader(d, FOLDER);
    expect(r).toMatchObject({ outcome: 'pass', data: { folderId: FOLDER, permissionId: PERM, role: 'reader' } });
    expect(d.calls[0]).toMatchObject({ method: 'POST', json: { type: 'anyone', role: 'reader' } });
    expect(d.calls[0]!.url).toContain(`/files/${FOLDER}/permissions`);
  });
  it("fails with Google's answer", async () => {
    expect((await shareAsReader(fake([[() => true, bad(403, 'sharingRateLimitExceeded')]]), FOLDER)).lines[0]).toMatchObject({ status: 403, reason: 'sharingRateLimitExceeded' });
  });
  it('does nothing without a good folder id', async () => {
    const d = fake([]);
    expect(await shareAsReader(d, '')).toMatchObject({ outcome: 'skipped', note: 'noFolder' });
    expect(await shareAsReader(d, "x/../y'zzzzzzzz")).toMatchObject({ outcome: 'skipped' });
    expect(d.calls).toHaveLength(0);
  });
});

describe('step 3: read as another account', () => {
  const listing = {
    files: [
      { id: 'FILEID01234567', name: 'case.json' },
      { id: 'JOURNAL0123456', name: 'journal' },
    ],
  };
  it('passes when the folder opens, lists and case.json comes back whole', async () => {
    const d = fake([
      [url('alt=media'), ok({ test: true })],
      [url('q='), ok(listing)],
      [() => true, ok({ id: FOLDER })],
    ]);
    const r = await readAsOtherAccount(d, FOLDER);
    expect(r.outcome).toBe('pass');
    expect(r.lines.map((l) => l.call)).toEqual(['get', 'list', 'download']);
  });
  it('fails at once when the other account cannot even see the folder (what drive.file may do)', async () => {
    const d = fake([[() => true, bad(404, 'notFound')]]);
    const r = await readAsOtherAccount(d, FOLDER);
    expect(r).toMatchObject({ outcome: 'fail', lines: [{ call: 'get', status: 404, reason: 'notFound' }] });
    expect(d.calls).toHaveLength(1);
  });
  it('fails when the list is empty or case.json is not in it', async () => {
    const d = fake([
      [url('q='), ok({ files: [] })],
      [() => true, ok({ id: FOLDER })],
    ]);
    expect(await readAsOtherAccount(d, FOLDER)).toMatchObject({ outcome: 'fail', note: 'noCaseFile' });
  });
  it('fails when the download is refused, or is not what was written', async () => {
    const refused = fake([
      [url('alt=media'), bad(403, 'forbidden')],
      [url('q='), ok(listing)],
      [() => true, ok({ id: FOLDER })],
    ]);
    expect((await readAsOtherAccount(refused, FOLDER)).lines.at(-1)).toMatchObject({ call: 'download', status: 403, ok: false });
    const wrong = fake([
      [url('alt=media'), ok({ other: 1 })],
      [url('q='), ok(listing)],
      [() => true, ok({ id: FOLDER })],
    ]);
    const r = await readAsOtherAccount(wrong, FOLDER);
    expect(r.outcome).toBe('fail');
    expect(r.lines.at(-1)).toMatchObject({ status: 200, ok: false, reason: 'unexpectedContent' });
  });
});

describe('step 4: read with no sign-in', () => {
  it('is skipped: the app has no API key', async () => {
    const d = fake([]);
    expect(PUBLIC_API_KEY).toBeNull();
    expect(await readWithoutSignIn(d, FOLDER)).toEqual({ outcome: 'skipped', lines: [], note: 'needsApiKey' });
    expect(d.calls).toHaveLength(0);
  });
  it('with a key it asks with no sign-in on the call', async () => {
    const d = fake([[() => true, ok({ id: FOLDER })]]);
    expect((await readWithoutSignIn(d, FOLDER, 'KEY123')).outcome).toBe('pass');
    expect(d.calls[0]).toMatchObject({ auth: false });
    expect(d.calls[0]!.url).toContain('key=KEY123');
  });
});

describe('step 5: let a colleague write', () => {
  it('makes the link an editor', async () => {
    const d = fake([[() => true, ok({ id: PERM, role: 'writer' })]]);
    expect(await makeEditable(d, FOLDER, PERM)).toMatchObject({ outcome: 'pass', data: { role: 'writer' } });
    expect(d.calls[0]).toMatchObject({ method: 'PATCH', json: { role: 'writer' } });
    expect(d.calls[0]!.url).toContain(`/permissions/${PERM}`);
    expect(await makeEditable(d, FOLDER, '')).toMatchObject({ outcome: 'skipped' });
  });
  it('uploads journal/<user>.jsonl into the journal subfolder, as the other account', async () => {
    const d = fake([
      [url('q='), ok({ files: [{ id: 'JOURNAL0123456', name: 'journal' }] })],
      [() => true, ok({ id: 'NEWFILE0123456' })],
    ]);
    const r = await writeAsOtherAccount(d, FOLDER, 'user/../42');
    expect(r.outcome).toBe('pass');
    expect(d.calls[1]!.url).toContain('uploadType=multipart');
    const body = await d.calls[1]!.upload!.body.text();
    expect(body).toContain('"name":"user42.jsonl"');
    expect(body).toContain('"parents":["JOURNAL0123456"]');
  });
  it('fails when the colleague cannot see the journal folder, or cannot write', async () => {
    expect(await writeAsOtherAccount(fake([[() => true, ok({ files: [] })]]), FOLDER, 'u1')).toMatchObject({ outcome: 'fail', note: 'noJournalFolder' });
    expect((await writeAsOtherAccount(fake([[url('q='), bad(404, 'notFound')]]), FOLDER, 'u1')).lines[0]).toMatchObject({ call: 'findJournal', status: 404 });
    const d = fake([
      [url('q='), ok({ files: [{ id: 'JOURNAL0123456' }] })],
      [url('uploadType'), bad(403, 'insufficientFilePermissions')],
    ]);
    expect((await writeAsOtherAccount(d, FOLDER, 'u1')).lines.at(-1)).toMatchObject({ call: 'write', status: 403, ok: false, reason: 'insufficientFilePermissions' });
  });
});

describe('step 6: clean up', () => {
  it('switches the link off and moves the folder to the bin', async () => {
    const d = fake([]);
    const r = await cleanUp(d, FOLDER, PERM);
    expect(r.outcome).toBe('pass');
    expect(d.calls.map((c) => c.method)).toEqual(['DELETE', 'PATCH']);
    expect(d.calls[1]!.json).toEqual({ trashed: true });
  });
  it('still bins the folder when there is no permission id to remove', async () => {
    const d = fake([]);
    await cleanUp(d, FOLDER);
    expect(d.calls.map((c) => c.method)).toEqual(['PATCH']);
  });
  it('fails when a call fails', async () => {
    expect((await cleanUp(fake([[() => true, bad(404, 'notFound')]]), FOLDER, PERM)).outcome).toBe('fail');
  });
});
