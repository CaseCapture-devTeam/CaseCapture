// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { HttpDrive } from './driveHttpFake';
import type { CaseDisplay } from './provider';

/** Change notes: the catch-up segments in the dentist's own Google Drive (a folder `.sync` inside the CaseCapture folder), written once, listed in one request, read, and removed by the device that wrote them. */
let drive: HttpDrive;
const make = (cache = new MemoryIdCache()) => new GoogleDriveProvider({ getToken: async () => 'tok', cache, fetch: drive.fetch as typeof fetch, sleep: async () => undefined });
const display: CaseDisplay = { folderName: 'Ali', specialtyId: 'ortho', specialtyName: 'Orthodontics' };

beforeEach(() => {
  drive = new HttpDrive();
});

describe('catch-up segments', () => {
  it('are written as small files tagged with the device and the numbers, in a folder of their own inside the CaseCapture folder', async () => {
    const p = make();
    await p.putNoteSegment({ d: 'devA', first: 1, last: 4 }, '{"v":1,"d":"devA"}');
    const files = drive.live('notes');
    expect(files).toHaveLength(1);
    expect(files[0]!.appProperties).toMatchObject({ cc: 'notes', dev: 'devA', first: '1', last: '4' });
    expect(files[0]!.name).toBe('devA-1-4.ccn');
    const folder = drive.live('syncdir');
    expect(folder).toHaveLength(1);
    expect(folder[0]!.name).toBe('.sync');
    expect(files[0]!.parents).toEqual([folder[0]!.id]);
    // inside the CaseCapture folder (the root)
    const root = drive.live('root')[0]!;
    expect(folder[0]!.parents).toEqual([root.id]);
  });

  it('are listed in ONE request without reading any of them, and read by their id', async () => {
    const p = make();
    await p.putNoteSegment({ d: 'devA', first: 1, last: 4 }, '{"v":1,"d":"devA","n":1}');
    await p.putNoteSegment({ d: 'devB', first: 1, last: 2 }, '{"v":1,"d":"devB","n":2}');
    const other = make(new MemoryIdCache()); // another device: remembers nothing
    const before = drive.requests;
    const list = await other.listNoteSegments();
    expect(drive.requests - before).toBe(1);
    expect(list.map((e) => [e.d, e.first, e.last]).sort()).toEqual([
      ['devA', 1, 4],
      ['devB', 1, 2],
    ]);
    const a = list.find((e) => e.d === 'devA')!;
    expect(await other.getNoteSegment(a.fileId)).toEqual({ v: 1, d: 'devA', n: 1 });
  });

  it('are removed by the device that wrote them, and removing what is gone is fine; a segment that is gone reads as null', async () => {
    const p = make();
    await p.putNoteSegment({ d: 'devA', first: 1, last: 4 }, '{"v":1}');
    const [entry] = await p.listNoteSegments();
    await p.deleteNoteSegments([entry!.fileId]);
    expect(await p.listNoteSegments()).toEqual([]);
    await p.deleteNoteSegments([entry!.fileId]);
    expect(await p.getNoteSegment(entry!.fileId)).toBeNull();
  });

  it('do not disturb the case files: the case listing and the backup of a case are the same with segments around', async () => {
    const p = make();
    await p.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, display);
    await p.putNoteSegment({ d: 'devA', first: 1, last: 4 }, '{"v":1}');
    const cases: string[] = [];
    for await (const c of p.listCases()) cases.push(c.caseId);
    expect(cases).toEqual(['c1']);
    expect(await p.getCase('c1')).toEqual({ v: 1 });
  });

  it('a damaged listing entry (no numbers) is left out', async () => {
    const p = make();
    await p.putNoteSegment({ d: 'devA', first: 1, last: 4 }, '{"v":1}');
    const f = drive.live('notes')[0]!;
    f.appProperties.last = 'x';
    expect(await p.listNoteSegments()).toEqual([]);
  });
});
