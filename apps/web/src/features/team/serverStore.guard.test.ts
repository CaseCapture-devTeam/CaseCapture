// The pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCase } from '@/features/cases/repo';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { bindHealth } from '@/features/photos/health/signal';
import { db } from '@/storage/db';
import { World, makeLeadCase, type Person } from './teamHarness';
import { saveTeamKey } from './keys';
import { photoRowId } from './cache';

vi.setConfig({ testTimeout: 30000 });

// A reader that is stuck: asking a stored picture for a byte fails (size and type still work).
let unreadable = false;
const realSlice = Blob.prototype.slice;
let stuck = false;
let check: ReturnType<typeof vi.fn<(reason: string) => void>>;
let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  unreadable = false;
  stuck = false;
  Blob.prototype.slice = function (this: Blob, ...a: Parameters<Blob['slice']>) {
    const part = realSlice.apply(this, a);
    if (unreadable && this.type === 'image/jpeg' && a[0] === 0 && a[1] === 1) return { arrayBuffer: () => Promise.reject(new Error('reader stuck')) } as unknown as Blob;
    return part;
  };
  check = vi.fn<(reason: string) => void>();
  bindHealth({ check, stuck: () => stuck });
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
});
afterEach(async () => {
  Blob.prototype.slice = realSlice;
  bindHealth(null);
  await w.cleanup();
});

async function joinViewer(): Promise<{ teamId: string; photoId: string }> {
  const { caseId, teamId, key } = await w.as(lead, async () => {
    const { c } = await makeLeadCase();
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    return { caseId: c.id, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
  });
  const inv = await w.as(lead, () => lead.store.invite(caseId, { role: 'viewer', stageIds: [] }));
  await w.server.as(col.userId).acceptInvite(/\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!);
  await w.as(col, () => saveTeamKey(teamId, key));
  const photoId = (await w.as(col, () => col.store.open(teamId))).photos[0]!.id;
  return { teamId, photoId };
}

const getBlobs = (p: Person) => p.calls.filter((c) => c.method === 'getBlob').length;

describe('the team picture cache heals itself', () => {
  it('a cached picture that cannot be read is dropped and downloaded again; one that reads is not downloaded twice', async () => {
    const { teamId, photoId } = await joinViewer();
    await w.as(col, async () => {
      await col.store.photo(teamId, photoId);
      expect(getBlobs(col)).toBe(1);
      expect(await db.teamPhotos.get(photoRowId(teamId, photoId))).toBeTruthy();

      unreadable = true;
      const again = await col.store.photo(teamId, photoId);
      expect(again.size).toBeGreaterThan(0);
      expect(getBlobs(col)).toBe(2);
      expect(check).toHaveBeenCalled();

      // The new copy was kept: once the device reads again it is served from the device.
      unreadable = false;
      await col.store.photo(teamId, photoId);
      expect(getBlobs(col)).toBe(2);
    });
  });

  it('on a device known to be stuck nothing is deleted or downloaded: it says the pictures cannot be opened', async () => {
    const { teamId, photoId } = await joinViewer();
    await w.as(col, async () => {
      await col.store.photo(teamId, photoId);
      unreadable = true;
      stuck = true;
      await expect(col.store.photo(teamId, photoId)).rejects.toBeInstanceOf(PicturesUnreadableError);
      expect(getBlobs(col)).toBe(1);
      expect(await db.teamPhotos.get(photoRowId(teamId, photoId))).toBeTruthy();
      expect(check).toHaveBeenCalled();

      unreadable = false;
      stuck = false;
      expect((await col.store.photo(teamId, photoId)).size).toBeGreaterThan(0);
      expect(getBlobs(col)).toBe(1);
    });
  });

  it("the lead's own picture that cannot be read is reported, not handed on", async () => {
    const { teamId, photoId } = await joinViewer();
    await w.as(lead, async () => {
      unreadable = true;
      await expect(lead.store.photo(teamId, photoId)).rejects.toBeInstanceOf(PicturesUnreadableError);
      unreadable = false;
      expect((await lead.store.photo(teamId, photoId)).size).toBeGreaterThan(0);
    });
  });
});

describe('the preview memo', () => {
  it('does not remember a preview that failed because the picture cannot be read, but does remember one that failed for another reason', async () => {
    await joinViewer();
    const store = col.store as unknown as { thumbOf(memo: string, blob: Blob): Promise<string>; images: { thumbUrl(b: Blob): Promise<string> } };
    let works = false;
    store.images = { ...store.images, thumbUrl: vi.fn(async () => (works ? 'data:image/jpeg;base64,/9j/AAAA' : '')) } as never;
    const blob = new Blob(['picture-bytes'], { type: 'image/jpeg' });

    unreadable = true;
    expect(await store.thumbOf('m1', blob)).toBe('');
    works = true;
    unreadable = false;
    expect(await store.thumbOf('m1', blob)).toBe('data:image/jpeg;base64,/9j/AAAA');

    // A picture that reads but cannot be made small is remembered as "no preview" (as before): no work is repeated.
    works = false;
    expect(await store.thumbOf('m2', blob)).toBe('');
    works = true;
    expect(await store.thumbOf('m2', blob)).toBe('');
  });
});
