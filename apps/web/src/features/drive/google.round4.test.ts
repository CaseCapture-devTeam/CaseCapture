// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { CaseDisplay, TidyDeps } from './provider';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { FOLDER_MIME } from './driveCore';
import { HttpDrive } from './driveHttpFake';
import { specialtyTag } from './names';

/** The third review's R3, R4, R5 and R7, at the level of the Google provider against the request-level fake Drive. */

let drive: HttpDrive;
let clock = 9_000_000;
const SP: Record<string, string> = { ortho: 'Orthodontics', endo: 'Endodontics' };
const NAMES = { p1: '01 A', p2: '02 B' };
const display = (name = 'Ali', specialty = 'ortho', photos: Record<string, string> = NAMES, over: Partial<CaseDisplay> = {}): CaseDisplay => ({ folderName: name, specialtyId: specialty, specialtyName: SP[specialty] ?? specialty, photoNames: photos, ...over });
const blob = (s = 'x') => new Blob([s]);
const file = (name: string, parents: string[], props: Record<string, string>, content = name) => drive.add({ name, parents, appProperties: props }, Buffer.from(content));

beforeEach(() => {
  drive = new HttpDrive();
  clock = 9_000_000;
});
const make = (cache = new MemoryIdCache(), over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
  new GoogleDriveProvider({ getToken: async () => 'tok', cache, fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock, retireMs: 1000, ...over });
const deps = (over: Partial<TidyDeps> = {}): TidyDeps => ({ limit: 100, check: () => undefined, onProgress: () => undefined, local: async () => null, fromBackup: () => null, ...over });
const photosDirOf = () => drive.live('photosdir')[0]!;
const thumbsDirOf = () => drive.live('thumbsdir')[0]!;

for (const mode of ['accept', 'notfound'] as const) {
  describe(`Google round 3 (a create inside a binned folder: ${mode})`, () => {
    beforeEach(() => {
      drive.createUnderTrashed = mode;
    });

    describe('R3: one rule for which copy of a file is the real one', () => {
      it('of two copies with stamps, a device that remembers nothing writes the one with the LATER stamp, not the one changed last', async () => {
        const p = make();
        await p.prepareCase('c1', display());
        const photos = photosDirOf().id;
        const real = file('01 A.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1', st: '200' }, 'real');
        const older = file('p1.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1', st: '100' }, 'older');
        older.modified = real.modified + 50; // changed last, but its content is the older one
        const listed = await make().listPhotoFiles('c1', 'full');
        expect(listed.get('p1')).toBe(real.id);
        await make().putPhoto('c1', 'p1', 'full', blob('new'), 'image/jpeg', undefined, { stamp: 300 });
        expect(real.content.toString()).toBe('new');
        expect(older.content.toString()).toBe('older');
      });

      it('copies sent by an older app version have no stamp: the one that is the size of the device\'s picture is the real one, and it gets its stamp on first contact', async () => {
        const p = make();
        await p.prepareCase('c1', display());
        const photos = photosDirOf().id;
        const fits = file('p1.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1' }, 'abcd'); // 4 bytes: what the device holds
        const other = file('p1.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1' }, 'abcdefgh');
        other.modified = fits.modified + 50;
        const d = display('Ali', 'ortho', { p1: '01 A' }, { photoFacts: { p1: { full: 4, thumb: 1, stamp: 777 } } });
        await make().putCase('c1', '{}', { updatedAt: 1 }, undefined, d);
        // The copy that fits stays and is stamped; the other one is set aside as an older copy (never deleted).
        expect(drive.items.get(fits.id)!.appProperties.st).toBe('777');
        expect(drive.items.get(fits.id)!.appProperties.cc).toBe('photo');
        expect(drive.items.get(other.id)!.appProperties.cc).toBe('superseded');
        expect(drive.items.get(other.id)!.trashed).toBe(false);
        expect(drive.items.get(fits.id)!.name).toBe('01 A.jpg');
      });

      it('findFile (a device with nothing remembered) and the photo listing choose the same copy', async () => {
        const p = make();
        await p.prepareCase('c1', display());
        const thumbs = thumbsDirOf().id;
        const a = file('p1.jpg', [thumbs], { cc: 'thumb', caseId: 'c1', photoId: 'p1', st: '5' }, 'a');
        const b = file('p1.jpg', [thumbs], { cc: 'thumb', caseId: 'c1', photoId: 'p1', st: '9' }, 'b');
        a.modified = b.modified + 20;
        expect((await make().listPhotoFiles('c1', 'thumb')).get('p1')).toBe(b.id);
        await make().putPhoto('c1', 'p1', 'thumb', blob('t'), 'image/jpeg', undefined, { stamp: 10 });
        expect(b.content.toString()).toBe('t');
        expect(a.content.toString()).toBe('a');
      });
    });

    describe('S4: the only copy of a legacy picture is the wrong size', () => {
      it('with no stamp and a size that is not the picture the device holds, the picture counts as missing (it is sent again, which stamps it); the right size is fine', async () => {
        const p = make();
        const d = display('Ali', 'ortho', { p1: '01 A' }, { photoFacts: { p1: { full: 4, thumb: 1, stamp: 500 } } });
        await p.prepareCase('c1', d);
        const photos = photosDirOf().id;
        const thumbs = thumbsDirOf().id;
        file('p1.jpg', [thumbs], { cc: 'thumb', caseId: 'c1', photoId: 'p1' }, 't');
        const legacy = file('01 A.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1', nm: 'x' }, 'abcdefgh'); // 8 bytes, the device holds 4
        const expectIt = { expectPhotos: [{ id: 'p1', fileId: legacy.id }] };
        expect((await make().putCase('c1', '{}', { updatedAt: 1 }, expectIt, d)).missing).toEqual(['p1']);
        // The device sends it again: the file is written and stamped, and the doubt is gone.
        await make().putPhoto('c1', 'p1', 'full', blob('abcd'), 'image/jpeg', { fileId: legacy.id }, { stamp: 500, name: '01 A' });
        expect(drive.items.get(legacy.id)!.appProperties.st).toBe('500');
        expect((await make().putCase('c1', '{}', { updatedAt: 2 }, expectIt, d)).missing).toEqual([]);
        // A legacy copy that IS the size of the device's picture is not missing (and gets its stamp).
        const other = file('02 B.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p2' }, 'wxyz');
        file('p2.jpg', [thumbs], { cc: 'thumb', caseId: 'c1', photoId: 'p2' }, 't');
        const d2 = display('Ali', 'ortho', NAMES, { photoFacts: { p1: { full: 4, thumb: 1, stamp: 500 }, p2: { full: 4, thumb: 1, stamp: 600 } } });
        expect((await make().putCase('c1', '{}', { updatedAt: 3 }, { expectPhotos: [{ id: 'p2', fileId: other.id }] }, d2)).missing).toEqual([]);
        expect(drive.items.get(other.id)!.appProperties.st).toBe('600');
      });
    });

    describe('R4: delete for good removes EVERY file of the picture', () => {
      it('several copies of the thumbnail, the original and the full image (and an older copy set aside), more than one page of them; the other picture is untouched', async () => {
        const p = make();
        await p.prepareCase('c1', display());
        drive.pageSize = 2;
        const photos = photosDirOf().id;
        const thumbs = thumbsDirOf().id;
        const origDir = drive.live('originalsdir')[0]?.id ?? thumbs;
        for (let i = 0; i < 4; i++) {
          file(`p1 ${i}.jpg`, [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1', st: String(i) });
          file(`t${i}.jpg`, [thumbs], { cc: 'thumb', caseId: 'c1', photoId: 'p1', st: String(i) });
          file(`o${i}.jpg`, [origDir], { cc: 'orig', caseId: 'c1', photoId: 'p1', st: String(i) });
        }
        file('p1 (older copy).jpg', [photos], { cc: 'superseded', caseId: 'c1', photoId: 'p1', was: 'photo' });
        const keep = file('02 B.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p2', st: '1' });
        await make().deletePhoto('c1', 'p1');
        const left = [...drive.items.values()].filter((f) => f.appProperties.photoId === 'p1' && f.appProperties.caseId === 'c1');
        expect(left.map((f) => `${f.appProperties.cc}:${f.name}`)).toEqual([]);
        expect(drive.items.get(keep.id)).toBeDefined();
        expect(drive.live('photo').filter((f) => f.appProperties.photoId === 'p2')).toHaveLength(1);
      });
    });

    describe('R7: a remembered id is never written through unless it is that very file', () => {
      it('an id the device remembers (a hint) that now belongs to ANOTHER picture is not overwritten: the right file is found or made', async () => {
        const p = make();
        await p.prepareCase('c1', display());
        const photos = photosDirOf().id;
        const f1 = file('01 A.jpg', [photos], { cc: 'photo', caseId: 'c1', photoId: 'p1', st: '1' }, 'picture one');
        const res = await make().putPhoto('c1', 'p2', 'full', blob('picture two'), 'image/jpeg', { fileId: f1.id }, { stamp: 2, name: '02 B' });
        expect(res.fileId).not.toBe(f1.id);
        expect(f1.content.toString()).toBe('picture one');
        expect(drive.items.get(res.fileId)!.appProperties).toMatchObject({ cc: 'photo', caseId: 'c1', photoId: 'p2' });
        // The right hint is used as it is (no second file).
        const again = await make().putPhoto('c1', 'p1', 'full', blob('picture one v2'), 'image/jpeg', { fileId: f1.id }, { stamp: 3 });
        expect(again.fileId).toBe(f1.id);
        expect(drive.live('photo').filter((f) => f.appProperties.photoId === 'p1')).toHaveLength(1);
      });

      it('a thumbnail that is gone (deleted by hand) counts as a missing picture, although the full image is there', async () => {
        const p = make();
        const d = display('Ali', 'ortho', { p1: '01 A' });
        await p.prepareCase('c1', d);
        await p.putPhoto('c1', 'p1', 'thumb', blob('t'), 'image/jpeg', undefined, { stamp: 1 });
        const full = await p.putPhoto('c1', 'p1', 'full', blob('f'), 'image/jpeg', undefined, { stamp: 1, name: '01 A' });
        await p.putCase('c1', '{}', { updatedAt: 1 }, undefined, d);
        const thumb = drive.live('thumb')[0]!;
        drive.items.delete(thumb.id);
        const expect1 = { expectPhotos: [{ id: 'p1', fileId: full.fileId }] };
        // (The next backup is minutes later: the pictures are checked against Drive again.)
        p.resetChecks();
        // A device that remembers the thumbnail's file reads it and finds it gone.
        expect((await p.putCase('c1', '{}', { updatedAt: 2 }, expect1, d)).missing).toEqual(['p1']);
        // One that remembers nothing cannot tell "gone" from "not in the search yet": it does not send anything again for a doubt.
        expect((await make().putCase('c1', '{}', { updatedAt: 3 }, expect1, d)).missing).toEqual([]);
      });
    });

    describe('R5: one fallback rule for the tidy-up and for the backup', () => {
      const unknown = (name = 'Ali'): CaseDisplay => display(name, 'unsorted', NAMES, { specialtyName: 'Other', provisional: true });

      it('a case whose specialty this device does not know is backed up under "Other"; the tidy-up files it in the same folder (one folder, never "General")', async () => {
        const p = make();
        await p.prepareCase('c1', unknown());
        await p.putCase('c1', '{}', { updatedAt: 1 }, undefined, unknown());
        expect(drive.live('casedir').map((f) => drive.pathOf(f.id))).toEqual(['CaseCapture/Other/Ali']);
        const r = await make().tidy!(deps({ libraryRestored: true, local: async () => unknown() }));
        expect(r).toMatchObject({ finished: true });
        expect(drive.live('casedir').map((f) => drive.pathOf(f.id))).toEqual(['CaseCapture/Other/Ali']);
        expect(drive.live('specialtydir').map((f) => f.name)).toEqual(['Other']);
      });

      it('a specialty folder that was made with a stand-in name takes the real name once the real name is known; its cases stay in it', async () => {
        const p = make();
        const root = (await p.ensureRoot()).id;
        const stand = drive.add({ name: 'General', mimeType: FOLDER_MIME, parents: [root], appProperties: { cc: 'specialtydir', specialty: specialtyTag('ortho'), src: 'fallback' } }, Buffer.alloc(0));
        await make().prepareCase('c1', display('Ali', 'ortho'));
        expect(drive.items.get(stand.id)!.name).toBe('Orthodontics');
        expect(drive.items.get(stand.id)!.appProperties.src).toBeUndefined();
        expect(drive.live('specialtydir')).toHaveLength(1);
        expect(drive.live('casedir').map((f) => drive.pathOf(f.id))).toEqual(['CaseCapture/Orthodontics/Ali']);
      });

      it('a case under "Other" moves out at the next look as soon as its specialty is known; the "Other" folder stays', async () => {
        const p = make();
        await p.prepareCase('c1', unknown());
        await p.putCase('c1', '{}', { updatedAt: 1 }, undefined, unknown());
        // Still unknown: the look leaves it where it is (and does not count it as work).
        const still = await make().tidy!(deps({ libraryRestored: true, local: async () => unknown() }));
        expect(still).toMatchObject({ finished: true });
        // The library arrived: the device knows the specialty now.
        const known = await make().tidy!(deps({ libraryRestored: true, local: async () => display('Ali', 'ortho') }));
        expect(known).toMatchObject({ finished: true });
        expect(drive.live('casedir').map((f) => drive.pathOf(f.id))).toEqual(['CaseCapture/Orthodontics/Ali']);
        expect(drive.live('specialtydir').map((f) => f.name).sort()).toEqual(['Orthodontics', 'Other']);
      });
    });
  });
}
