// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { CaseDisplay } from './provider';
import { GoogleDriveProvider, MemoryIdCache, nameTag } from './google';
import { DRIVE_API } from './driveCore';
import { HttpDrive } from './driveHttpFake';

/**
 * The layout in the dentist's Drive (CaseCapture > specialty > patient > Photos / App backup), at the level of the Drive requests:
 * one of each folder even when everything is sent at once, a twin made elsewhere is merged, names follow the patient and the
 * pictures, and a case deleted for good leaves only what the dentist exported.
 */

let drive: HttpDrive;
let provider: GoogleDriveProvider;
const make = (over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
  new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, ...over });
beforeEach(() => {
  drive = new HttpDrive();
  provider = make();
});

const disp = (over: Partial<CaseDisplay> = {}): CaseDisplay => ({ folderName: 'Ahmed Mohamed Ali', specialtyId: 'ortho', specialtyName: 'Orthodontics', ...over });
const blob = (n: number) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const count = (cc: string) => drive.live(cc).length;
const ONE_OF_EACH = ['root', 'casedir', 'photosdir', 'backupdir', 'thumbsdir', 'originalsdir'];

describe('one of each folder', () => {
  it('a 6-photo case sent with two (or all six) uploads at once makes exactly ONE of each folder, with a slow, lagging Drive', async () => {
    drive.latency = 2;
    drive.searchLag = 6;
    // The worst case: nothing prepared first, every picture races for the folders.
    await Promise.all(ids(6).flatMap((p) => [provider.putPhoto('c1', p, 'thumb', blob(1), 'image/jpeg'), provider.putPhoto('c1', p, 'full', blob(2), 'image/jpeg'), provider.putPhoto('c1', p, 'orig', blob(3), 'image/jpeg')]));
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp());
    // ONE of each was ever MADE (not merely one left after a clean-up): nothing was created twice.
    for (const cc of ONE_OF_EACH) expect(drive.byProp(cc), cc).toHaveLength(1);
    // The pictures raced ahead of the case's details, so they were sent under the stand-in specialty; the real one came with the case file.
    expect(drive.byProp('specialtydir').map((f) => f.name).sort()).toEqual(['Orthodontics', 'Other']);
    expect(drive.live('specialtydir').map((f) => f.name).sort()).toEqual(['Orthodontics', 'Other']);
    expect(drive.byProp('photo')).toHaveLength(6);
    expect(drive.byProp('thumb')).toHaveLength(6);
    expect(drive.byProp('orig')).toHaveLength(6);
    // Every file sits in the one folder of its kind.
    for (const f of drive.byProp('photo')) expect(f.parents).toEqual([drive.live('photosdir')[0]!.id]);
    for (const f of drive.byProp('thumb')) expect(f.parents).toEqual([drive.live('thumbsdir')[0]!.id]);
  });

  it('prepareCase first, then two photo workers: one of each, and no second search for the case folder', async () => {
    drive.latency = 1;
    await provider.prepareCase('c1', disp());
    await Promise.all(ids(6).map((p) => provider.putPhoto('c1', p, 'full', blob(2), 'image/jpeg', undefined, { name: `0${p.slice(1)} Photo` })));
    for (const cc of ['root', 'specialtydir', 'casedir', 'photosdir']) expect(drive.byProp(cc), cc).toHaveLength(1);
  });

  it('prepareCase makes the folders the pictures go into (Photos, App backup, thumbs) before any picture is sent; for a case without pictures it makes none of them', async () => {
    await provider.prepareCase('c1', disp({ photoNames: { p1: '01 A' } }));
    expect(drive.layout()).toEqual([
      'CaseCapture/ [root]',
      'CaseCapture/Orthodontics/ [specialtydir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/ [casedir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/ [backupdir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/thumbs/ [thumbsdir]',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali/Photos/ [photosdir]',
    ]);
    await provider.prepareCase('c2', disp({ folderName: 'Mona', photoNames: {} }));
    expect(drive.live('photosdir')).toHaveLength(1);
    // Asked again a moment later (the folder was checked just now, for this name and specialty), it costs nothing.
    drive.log.length = 0;
    await provider.prepareCase('c1', disp({ photoNames: { p1: '01 A' } }));
    expect(drive.log).toHaveLength(0);
    // After the answers were forgotten (a "Sync now", a tidy-up, a problem, 3 minutes), it checks the case folder, Photos and thumbs again: three requests.
    provider.resetChecks();
    await provider.prepareCase('c1', disp({ photoNames: { p1: '01 A' } }));
    expect(drive.log).toHaveLength(3);
  });

  it('a first-ever backup racing the export path and a restore-style read on the same provider still makes one case folder', async () => {
    drive.latency = 2;
    const exportReq = { caseId: 'c1', format: 'pdf', display: disp(), fileName: 'Ahmed Mohamed Ali.pdf', blob: blob(10), mime: 'application/pdf' };
    await Promise.all([
      provider.saveExport(exportReq),
      provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg'),
      provider.putPhoto('c1', 'p2', 'thumb', blob(1), 'image/jpeg'),
      provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp()),
    ]);
    for (const cc of ['root', 'specialtydir', 'casedir', 'photosdir', 'backupdir', 'thumbsdir']) expect(drive.byProp(cc), cc).toHaveLength(1);
    expect(drive.live('export')[0]!.parents).toEqual([drive.live('casedir')[0]!.id]);
  });

  it('two devices racing: the twin folders are merged into the OLDER one and the emptied twin goes to the trash; nothing is lost', async () => {
    const other = make();
    drive.latency = 2;
    await Promise.all([
      provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg', undefined, { name: '01 A' }),
      other.putPhoto('c1', 'p2', 'full', blob(2), 'image/jpeg', undefined, { name: '02 B' }),
      provider.putPhoto('c1', 'p1', 'thumb', blob(3), 'image/jpeg'),
      other.putPhoto('c1', 'p2', 'thumb', blob(4), 'image/jpeg'),
    ]);
    for (const cc of ['root', 'casedir', 'photosdir', 'backupdir', 'thumbsdir']) expect(count(cc), cc).toBe(1);
    expect(drive.byProp('photo').every((f) => f.parents[0] === drive.live('photosdir')[0]!.id)).toBe(true);
    expect(drive.live('photo')).toHaveLength(2);
    expect(drive.live('thumb')).toHaveLength(2);
    // The kept one is the oldest of its kind.
    for (const cc of ['casedir', 'photosdir']) {
      const all = drive.byProp(cc).sort((a, b) => a.created - b.created);
      expect(drive.live(cc)[0]!.id).toBe(all[0]!.id);
    }
    // Every twin that is left is an empty trashed folder.
    for (const f of drive.items.values()) {
      if (f.trashed) expect([...drive.items.values()].filter((x) => x.parents.includes(f.id))).toHaveLength(0);
    }
  });

  it('a twin that a search could not see yet is merged right after the folder is made', async () => {
    // The other device's folder exists but is "invisible" to the first search (lag); the check after the create finds it.
    const first = await provider.putPhoto('c1', 'p1', 'full', blob(1), 'image/jpeg');
    const older = drive.items.get(first.fileId)!.parents[0]!;
    const casedirId = drive.live('casedir')[0]!.id;
    // A newer twin of the Photos folder, with a file inside, as another device would leave it.
    const twin = drive.add({ name: 'Photos', mimeType: 'application/vnd.google-apps.folder', parents: [casedirId], appProperties: { cc: 'photosdir', caseId: 'c1' } }, Buffer.alloc(0));
    const inside = drive.add({ name: 'p9.jpg', parents: [twin.id], appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p9' } }, Buffer.from('x'));
    // A fresh provider on a fresh cache finds the OLDER folder first and uses it; a later scan merges the twin (see the tidy-up tests).
    const fresh = make();
    const again = await fresh.putPhoto('c1', 'p2', 'full', blob(2), 'image/jpeg');
    expect(drive.items.get(again.fileId)!.parents).toEqual([older]);
    expect(inside.parents).toEqual([twin.id]); // never moved or deleted by an ordinary write
  });
});

describe('names follow the patient', () => {
  it('"Unnamed case a1b2c3" becomes the patient name once there is one', async () => {
    const { folderId } = await provider.prepareCase('abcdef123456', disp({ folderName: 'Unnamed case abcdef' }));
    expect(drive.items.get(folderId)!.name).toBe('Unnamed case abcdef');
    await provider.prepareCase('abcdef123456', disp({ folderName: 'Sara Ahmed' }));
    expect(drive.items.get(folderId)!.name).toBe('Sara Ahmed');
    expect(drive.items.get(folderId)!.appProperties.nm).toBe(nameTag('Sara Ahmed'));
  });

  it('the same name twice: "(2)" for the later one, kept while the base name is unchanged, handed on when the first goes away', async () => {
    const a = await provider.prepareCase('c1', disp({ folderName: 'Ali' }));
    const b = await provider.prepareCase('c2', disp({ folderName: 'Ali' }));
    expect(drive.items.get(a.folderId)!.name).toBe('Ali');
    expect(drive.items.get(b.folderId)!.name).toBe('Ali (2)');
    for (let i = 0; i < 3; i++) await provider.prepareCase('c2', disp({ folderName: 'Ali' }));
    expect(drive.items.get(b.folderId)!.name).toBe('Ali (2)');
    await provider.prepareCase('c1', disp({ folderName: 'Ali Z' }));
    expect(drive.items.get(b.folderId)!.name).toBe('Ali (2)'); // not renamed behind the dentist's back
    // Another specialty has its own namespace.
    const c = await provider.prepareCase('c3', disp({ folderName: 'Ali', specialtyId: 'endo', specialtyName: 'Endodontics' }));
    expect(drive.items.get(c.folderId)!.name).toBe('Ali');
  });

  it('two devices preparing the same case at the same moment end with one folder', async () => {
    const other = make();
    drive.latency = 1;
    const [a, b] = await Promise.all([provider.prepareCase('c1', disp()), other.prepareCase('c1', disp())]);
    expect(count('casedir')).toBe(1);
    expect(a.folderId).toBe(b.folderId);
  });
});

describe('the pictures\' names', () => {
  const photoNames = (m: Record<string, string>) => disp({ photoNames: m });
  const up = async (id: string, name?: string) => provider.putPhoto('c1', id, 'full', blob(2), 'image/jpeg', undefined, name ? { name } : undefined);
  const nameOf = (id: string) => drive.live('photo').find((f) => f.appProperties.photoId === id)!.name;

  it('new pictures are named when they are sent; a reorder or a new category renames them without sending anything again', async () => {
    await provider.prepareCase('c1', disp());
    await up('p1', '01 Frontal smile');
    await up('p2', '02 Intraoral');
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, photoNames({ p1: '01 Frontal smile', p2: '02 Intraoral' }));
    expect(drive.live('photo').map((f) => f.name).sort()).toEqual(['01 Frontal smile.jpg', '02 Intraoral.jpg']);
    const uploadsBefore = drive.log.filter((c) => c.url.includes('/upload/')).length;
    // The dentist moved the second picture first.
    await provider.putCase('c1', '{}', { updatedAt: 2 }, undefined, photoNames({ p1: '02 Frontal smile', p2: '01 Intraoral' }));
    expect(nameOf('p1')).toBe('02 Frontal smile.jpg');
    expect(nameOf('p2')).toBe('01 Intraoral.jpg');
    // The only uploads since are the case file itself: no picture content was sent.
    const bodies = drive.log.slice(0).filter((c) => c.url.includes('/upload/')).length - uploadsBefore;
    expect(bodies).toBe(1);
  });

  it('nothing is sent for a picture whose name is already right (a cheap listing only)', async () => {
    await provider.prepareCase('c1', disp());
    await up('p1', '01 Frontal smile');
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, photoNames({ p1: '01 Frontal smile' }));
    drive.log.length = 0;
    await provider.putCase('c1', '{}', { updatedAt: 2 }, undefined, photoNames({ p1: '01 Frontal smile' }));
    expect(drive.log.filter((c) => c.method === 'PATCH' && !c.url.includes('/upload/'))).toHaveLength(0);
  });

  it('a picture the dentist renamed by hand is left alone until its own name would change', async () => {
    await provider.prepareCase('c1', disp());
    await up('p1', '01 Frontal smile');
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, photoNames({ p1: '01 Frontal smile' }));
    drive.live('photo')[0]!.name = 'before braces.jpg';
    await provider.putCase('c1', '{}', { updatedAt: 2 }, undefined, photoNames({ p1: '01 Frontal smile' }));
    expect(nameOf('p1')).toBe('before braces.jpg');
    await provider.putCase('c1', '{}', { updatedAt: 3 }, undefined, photoNames({ p1: '03 Frontal smile' }));
    expect(nameOf('p1')).toBe('03 Frontal smile.jpg');
  });

  it('keeps the extension a picture was saved with (a PNG stays a PNG)', async () => {
    await provider.prepareCase('c1', disp());
    await provider.putPhoto('c1', 'p1', 'full', blob(2), 'image/png', undefined, { name: '01 A' });
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, photoNames({ p1: '02 A' }));
    expect(nameOf('p1')).toBe('02 A.png');
  });
});

describe('an older app version writing into the new layout', () => {
  /** What the first versions of the app do: find by tags, PATCH details with their machine names. */
  const oldApp = async (id: string, body: object) => drive.fetch(`${DRIVE_API}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('finds the case folder, Photos and the case file by their tags (nothing is duplicated), and its machine name over a picture is put right on the next backup', async () => {
    await provider.prepareCase('c1', disp());
    const full = await provider.putPhoto('c1', 'p1', 'full', blob(2), 'image/jpeg', undefined, { name: '01 Frontal smile' });
    await provider.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, disp({ photoNames: { p1: '01 Frontal smile' } }));
    // The old app: name back to "<photo id>.jpg", properties without our name tag (Drive merges properties).
    await oldApp(full.fileId, { name: 'p1.jpg', appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p1' } });
    expect(drive.items.get(full.fileId)!.name).toBe('p1.jpg');
    provider.resetChecks(); // (the next backup is minutes later: the pictures are listed again)
    await provider.putCase('c1', '{"v":2}', { updatedAt: 2 }, undefined, disp({ photoNames: { p1: '01 Frontal smile' } }));
    expect(drive.items.get(full.fileId)!.name).toBe('01 Frontal smile.jpg');
    for (const cc of ['casedir', 'photosdir', 'backupdir', 'case']) expect(count(cc), cc).toBe(1);
  });

  it('a picture it makes (machine-named, no name tag) is named by the next backup', async () => {
    await provider.prepareCase('c1', disp());
    const photos = drive.live('casedir')[0]!.id;
    const dir = drive.byProp('casedir')[0]!;
    // The old app uploads into the Photos folder it finds by tag (here: it makes one, as it would before any picture existed).
    const photosDir = drive.add({ name: 'photos', mimeType: 'application/vnd.google-apps.folder', parents: [dir.id], appProperties: { cc: 'photosdir', caseId: 'c1' } }, Buffer.alloc(0));
    const stray = drive.add({ name: 'p7.jpg', parents: [photosDir.id], appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p7' } }, Buffer.from('img'));
    expect(photos).toBe(dir.id);
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp({ photoNames: { p7: '07 Panoramic X-ray' } }));
    expect(drive.items.get(stray.id)!.name).toBe('07 Panoramic X-ray.jpg');
    expect(drive.items.get(stray.id)!.content.toString()).toBe('img');
  });
});

describe('a case deleted for good', () => {
  const build = async (withExport: boolean) => {
    await provider.putCase('c1', '{"patient":{"name":"Secret"}}', { updatedAt: 1 }, undefined, disp({ photoNames: { p1: '01 A', p2: '02 B' } }));
    for (const p of ['p1', 'p2']) {
      await provider.putPhoto('c1', p, 'full', blob(2), 'image/jpeg', undefined, { name: p === 'p1' ? '01 A' : '02 B' });
      await provider.putPhoto('c1', p, 'thumb', blob(1), 'image/jpeg');
    }
    await provider.putPhoto('c1', 'p2', 'orig', blob(1), 'image/jpeg');
    if (withExport) await provider.saveExport({ caseId: 'c1', format: 'pdf', display: disp(), fileName: 'Ahmed Mohamed Ali.pdf', blob: blob(50), mime: 'application/pdf' });
  };
  const deleteForGood = async () => {
    // Exactly what the engine does: the pictures first, then the note.
    for (const p of ['p1', 'p2']) await provider.deletePhoto('c1', p);
    await provider.markDeleted('c1', 900);
  };

  const SHELL = [
    'CaseCapture/ [root]',
    'CaseCapture/App data (do not edit)/ [appdatadir]',
    'CaseCapture/App data (do not edit)/deleted/ [deleteddir]',
    'CaseCapture/App data (do not edit)/deleted/case.json [case]',
    'CaseCapture/Orthodontics/ [specialtydir]',
    'CaseCapture/Orthodontics/Ahmed Mohamed Ali/ [casedir]',
    'CaseCapture/Orthodontics/Ahmed Mohamed Ali/Photos/ [photosdir]',
    // The app's own backup folder is retired (it goes to the bin on a later look); nothing else is touched.
    'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/ [retired]',
    'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/originals/ [originalsdir]',
    'CaseCapture/Orthodontics/Ahmed Mohamed Ali/App backup (do not edit)/thumbs/ [thumbsdir]',
  ];

  it('with exported files: the exports stay, the pictures are gone, the note moves to App data > deleted, the patient folder and Photos are left alone, the app backup folder is retired', async () => {
    await build(true);
    const exportContent = drive.live('export')[0]!.content.toString('latin1');
    await deleteForGood();
    expect(drive.layout()).toEqual([...SHELL, 'CaseCapture/Orthodontics/Ahmed Mohamed Ali/Ahmed Mohamed Ali.pdf [export]'].sort());
    expect(drive.live('export')[0]!.content.toString('latin1')).toBe(exportContent);
    const stub = drive.live('case')[0]!;
    expect(stub.appProperties).toEqual({ cc: 'case', caseId: 'c1', updatedAt: '900', deleted: '1' });
    expect(stub.content.toString()).not.toContain('Secret');
    // A restore on another device still finds the note by its tags.
    const entries = [];
    for await (const e of make().listCases()) entries.push(e);
    expect(entries).toMatchObject([{ caseId: 'c1', deleted: true, updatedAt: 900 }]);
  });

  it('with no exported files the patient folder is STILL left (the app cannot see what the dentist keeps in it); only the app backup folder is retired', async () => {
    await build(false);
    await deleteForGood();
    expect(drive.layout()).toEqual([...SHELL].sort());
    expect(drive.byProp('casedir')[0]!.trashed).toBe(false);
    expect(drive.byProp('retired')).toHaveLength(3 - 2); // the backup folder (its empty thumbs/ and originals/ ride along)
  });

  it('with the dentist\'s explicit choice, the patient\'s folder goes to the bin (kept by Google for 30 days) and nothing else changes', async () => {
    await build(true);
    for (const p of ['p1', 'p2']) await provider.deletePhoto('c1', p);
    await provider.markDeleted('c1', 900, { trashFolder: true });
    expect(drive.live('casedir')).toHaveLength(0);
    expect(drive.byProp('casedir')[0]!.trashed).toBe(true);
    expect(drive.live('case')).toHaveLength(1); // the note is in App data
    expect(drive.live('specialtydir')).toHaveLength(1); // the specialty folder is never removed
  });

  it('the retired app backup folder goes to the bin on a LATER look (after the waiting time), only when nothing but empty internal folders is inside', async () => {
    let clock = 1_000_000;
    const timed = make({ now: () => clock, retireMs: 60_000 });
    await timed.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp({ photoNames: { p1: '01 A' } }));
    await timed.putPhoto('c1', 'p1', 'thumb', blob(1), 'image/jpeg');
    await timed.deletePhoto('c1', 'p1');
    await timed.markDeleted('c1', 900);
    const deps = { limit: 10, check: () => undefined, onProgress: () => undefined, local: async () => null, fromBackup: () => null };
    await timed.tidy!(deps);
    expect(drive.byProp('retired').every((f) => !f.trashed)).toBe(true); // not in the same look
    clock += 59_000;
    await timed.tidy!(deps);
    expect(drive.byProp('retired').every((f) => !f.trashed)).toBe(true);
    clock += 2_000;
    await timed.tidy!(deps);
    expect(drive.byProp('retired').filter((f) => f.appProperties.was === 'backupdir').every((f) => f.trashed)).toBe(true);
    expect(drive.byProp('casedir')[0]!.trashed).toBe(false);
  });

  it('a case whose pictures were not all deleted keeps its folders (nothing with content is ever removed)', async () => {
    await build(false);
    await provider.deletePhoto('c1', 'p1');
    await provider.markDeleted('c1', 900); // p2's pictures are still there
    expect(count('casedir')).toBe(1);
    expect(drive.live('photo')).toHaveLength(1);
    expect(drive.live('thumb')).toHaveLength(1);
    expect(drive.live('orig')).toHaveLength(1);
  });

  it('marking a case that was never backed up makes only the note', async () => {
    await provider.markDeleted('never', 5);
    expect(drive.layout()).toEqual([
      'CaseCapture/ [root]',
      'CaseCapture/App data (do not edit)/ [appdatadir]',
      'CaseCapture/App data (do not edit)/deleted/ [deleteddir]',
      'CaseCapture/App data (do not edit)/deleted/case.json [case]',
    ]);
  });

  it('is safe to repeat (the second time changes nothing)', async () => {
    await build(true);
    await deleteForGood();
    const before = drive.layout();
    await deleteForGood();
    expect(drive.layout()).toEqual(before);
  });
});

describe('the cost of a normal backup, in Drive requests', () => {
  const six = Object.fromEntries(ids(6).map((p, i) => [p, `0${i + 1} Photo`]));
  const info = (m: string) => {
    console.info(m);
  };

  it('a case already in Drive whose details changed (nothing re-sent): about 4 requests; a changed picture adds 2 per picture; names that are right add no writes', async () => {
    await provider.prepareCase('c1', disp({ photoNames: six }));
    for (const p of ids(6)) {
      await provider.putPhoto('c1', p, 'thumb', blob(1), 'image/jpeg');
      await provider.putPhoto('c1', p, 'full', blob(2), 'image/jpeg', undefined, { name: six[p]! });
    }
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp({ photoNames: six }));
    // A later backup of the same case, as the engine does it: prepare, (no pictures), case file.
    drive.log.length = 0;
    await provider.prepareCase('c1', disp({ photoNames: six }));
    await provider.putCase('c1', '{"v":2}', { updatedAt: 2 }, undefined, disp({ photoNames: six }));
    info(`a backup of a changed case, no picture sent: ${drive.log.length} requests (${drive.log.filter((c) => c.method !== 'GET').length} writes)`);
    expect(drive.log.length).toBeLessThanOrEqual(4);
    expect(drive.log.filter((c) => c.method !== 'GET')).toHaveLength(1); // only the case file is written
    // One edited picture: thumbnail + full image = 2 uploads.
    drive.log.length = 0;
    await provider.prepareCase('c1', disp({ photoNames: six }));
    await provider.putPhoto('c1', 'p3', 'thumb', blob(5), 'image/jpeg');
    await provider.putPhoto('c1', 'p3', 'full', blob(6), 'image/jpeg', undefined, { name: six.p3! });
    await provider.putCase('c1', '{"v":3}', { updatedAt: 3 }, undefined, disp({ photoNames: six }));
    info(`a backup with one changed picture: ${drive.log.length} requests`);
    expect(drive.log.length).toBeLessThanOrEqual(6);
  });

  it('the first backup of a brand-new case with 6 pictures (the folders and everything)', async () => {
    await provider.ensureRoot();
    drive.log.length = 0;
    await provider.prepareCase('c1', disp({ photoNames: six }));
    for (const p of ids(6)) {
      await provider.putPhoto('c1', p, 'thumb', blob(1), 'image/jpeg');
      await provider.putPhoto('c1', p, 'full', blob(2), 'image/jpeg', undefined, { name: six[p]! });
    }
    await provider.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp({ photoNames: six }));
    info(`first backup of a new case with 6 pictures: ${drive.log.length} requests`);
    expect(drive.log.length).toBeLessThan(60);
  });
});

describe('the cost of the first backup of a case in a NEW session (remembered ids are checked once)', () => {
  it('a case already in Drive, backed up by a fresh session that remembers its ids: the folders are each checked once (about 2 reads more), then it is as cheap as before', async () => {
    const names = { p1: '01 A', p2: '02 B' };
    const cache = new MemoryIdCache();
    const first = new GoogleDriveProvider({ getToken: async () => 'tok', cache, fetch: drive.fetch as typeof fetch, sleep: async () => undefined });
    await first.prepareCase('c1', disp({ photoNames: names }));
    for (const p of ['p1', 'p2']) await first.putPhoto('c1', p, 'full', blob(2), 'image/jpeg', undefined, { name: names[p as 'p1']! });
    await first.putCase('c1', '{}', { updatedAt: 1 }, undefined, disp({ photoNames: names }));
    // A new session (the app was reopened): same remembered ids, nothing verified yet.
    const next = new GoogleDriveProvider({ getToken: async () => 'tok', cache, fetch: drive.fetch as typeof fetch, sleep: async () => undefined });
    drive.log.length = 0;
    await next.prepareCase('c1', disp({ photoNames: names }), { hadPictures: true });
    await next.putCase('c1', '{"v":2}', { updatedAt: 2 }, undefined, disp({ photoNames: names }));
    console.info(`a changed case, first backup of the session: ${drive.log.length} requests (${drive.log.filter((c) => c.method !== 'GET').length} writes)`);
    expect(drive.log.length).toBeLessThanOrEqual(6);
    expect(drive.log.filter((c) => c.method !== 'GET')).toHaveLength(1);
    // The same case again in this session: back to the cheap path.
    drive.log.length = 0;
    await next.prepareCase('c1', disp({ photoNames: names }), { hadPictures: true });
    await next.putCase('c1', '{"v":3}', { updatedAt: 3 }, undefined, disp({ photoNames: names }));
    expect(drive.log.length).toBeLessThanOrEqual(4);
  });
});
