// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { HttpDrive } from './driveHttpFake';
import type { CaseDisplay } from './provider';

/** `getCaseKnown`: the case file read by the id the device remembers, in one request, never a search. */
let drive: HttpDrive;
let cache: MemoryIdCache;
const make = (c: MemoryIdCache = cache) => new GoogleDriveProvider({ getToken: async () => 'tok', cache: c, fetch: drive.fetch as typeof fetch, sleep: async () => undefined });
const display: CaseDisplay = { folderName: 'Ali', specialtyId: 'ortho', specialtyName: 'Orthodontics' };

beforeEach(() => {
  drive = new HttpDrive();
  cache = new MemoryIdCache();
});

describe('getCaseKnown', () => {
  it('reads the remembered case file in ONE request, without any search', async () => {
    const writer = make();
    await writer.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, display);
    // This device remembers the id (its own upload remembered it; a listing does the same for a case another device made).
    const before = drive.requests;
    expect(await writer.getCaseKnown('c1')).toEqual({ v: 1 });
    expect(drive.requests - before).toBe(1);
    expect(drive.log.at(-1)!.url).toContain('alt=media');
    expect(drive.log.at(-1)!.url).not.toContain('/files?');
  });

  it('a device that remembers nothing for the case answers null without a single request (the full look finds the case)', async () => {
    await make().putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, display);
    const other = make(new MemoryIdCache());
    const before = drive.requests;
    expect(await other.getCaseKnown('c1')).toBeNull();
    expect(drive.requests).toBe(before);
  });

  it('the remembered file is gone: null, the id is forgotten, and no search is made to guess another file', async () => {
    const p = make();
    await p.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, display);
    for (const f of drive.live('case')) drive.items.delete(f.id);
    const before = drive.requests;
    expect(await p.getCaseKnown('c1')).toBeNull();
    expect(drive.requests - before).toBe(1);
    expect(await cache.get('casefile:c1')).toBeUndefined();
    // Asked again, it costs nothing: the full look is what finds a file now.
    const again = drive.requests;
    expect(await p.getCaseKnown('c1')).toBeNull();
    expect(drive.requests).toBe(again);
  });

  it('a case file the listing showed is read by the id the listing remembered', async () => {
    await make().putCase('c1', '{"v":7}', { updatedAt: 7 }, undefined, display);
    const reader = make(new MemoryIdCache());
    const seen: string[] = [];
    for await (const e of reader.listCases()) seen.push(e.caseId);
    expect(seen).toEqual(['c1']);
    const before = drive.requests;
    expect(await reader.getCaseKnown('c1')).toEqual({ v: 7 });
    expect(drive.requests - before).toBe(1);
  });
});
