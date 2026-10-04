import {
  APPDATA,
  CASE_SUBDIRS,
  DELETED,
  LAYOUT,
  LEGACY_ROOT_NAME,
  EXPORTS_FOLDER_NAME,
  ITEM_FIELDS,
  PHOTOS_FOLDER_NAME,
  ROOT,
  ROOT_FOLDER_NAME,
  isFolder,
  newestFirst,
  oldestFirst,
  type DriveCore,
  type DriveItem,
} from './driveCore';
import { exportFileName, extensionOf } from './names';
import { isPermanent } from './pool';
import type { CaseDisplay, TidyDeps, TidyResult } from './provider';

/**
 * Bringing a Drive made by an older app version into the readable layout (CaseCapture > specialty > patient > Photos / App backup),
 * one case at a time. The old layout was:
 *
 *   CaseCapture backup/  cases/<caseId>/ { case.json, photos/, thumbs/, originals/ }   library.json
 *   CaseCapture exports/ <patient - file no>/ { <Name>_CaseCapture.pptx … }
 *
 * What makes it safe:
 *  - everything is found by TAGS and moved or renamed (a PATCH of details); the content of a file is never rewritten here (apart from
 *    the deletion note of a case deleted for good) and no file is deleted (apart from the pictures of a case deleted for good);
 *  - the app only sees what IT made (the \`drive.file\` permission): what the dentist added by hand inside a folder is invisible to it,
 *    so an empty-looking folder is NEVER proof of an empty folder. A patient, specialty, Photos or old exports folder is therefore never
 *    sent to the bin; a twin of one is merged (what the app sees moves) and left renamed "(duplicate - you can delete it)". Only folders
 *    nobody browses (App backup, thumbs, originals, the machine-named old ones) go to the bin, in TWO steps: retired (retagged) now, binned
 *    on a later look and only if still nothing but empty internal folders is inside;
 *  - every step looks at the state it finds and does what is missing, so a crash or a lost connection anywhere leaves a state the next
 *    call finishes; a case is marked done (\`lay\` on its folder) only after all its steps, and the root (\`layout\`) only after all cases;
 *  - a name or place the dentist chose by hand is kept (see \`DriveCore.alignCaseDir\` and \`syncPhotoNames\`).
 * The same \`normaliseCase\` runs when the backup meets a case folder that is not in the new layout yet (an older app version made it
 * or wrote into it): it is cheap when there is nothing to do and repeatable.
 */

/** Cases tidied per call (a big Drive is done over several backup passes, never all at once). */
export const TIDY_CASES_PER_PASS = 15;

const onlyOne = (id: string, parents: readonly string[] | undefined) => !!parents && parents.length === 1 && parents[0] === id;

/** One case into the new layout. `dir` is its (already named and placed) folder. */
export function normaliseCase(core: DriveCore, caseId: string, dir: DriveItem, display: CaseDisplay | null): Promise<DriveItem> {
  return core.once(`normalise:${caseId}`, async (c) => {
    // What is remembered about this case's folders may point at a twin that is about to be retired: forget it.
    for (const k of ['photosdir', 'backupdir', 'thumbsdir', 'originalsdir']) await c.cache.delete(`${k}:${caseId}`);

    // 1. Twins of the patient's folder (made by the old race): merged into the oldest and left renamed, never trashed.
    let home = dir;
    const homes = oldestFirst(await c.listAll({ cc: 'casedir', caseId }, ITEM_FIELDS, { size: 10 }));
    if (homes[0] && homes[0].id !== home.id) home = homes[0];
    for (const twin of homes) if (twin.id !== home.id) await c.absorbTwin(home, twin);
    if (homes.length > 1) home = await c.dropSuffix(home);

    // 2. Twins of the sub-folders: merged into the oldest of each kind.
    const found: Record<string, DriveItem | undefined> = {};
    for (const cc of CASE_SUBDIRS) {
      const all = oldestFirst(await c.listAll({ cc, caseId }, ITEM_FIELDS, { size: 10 }));
      for (const extra of all.slice(1)) await c.absorbTwin(all[0]!, extra);
      found[cc] = all[0];
    }

    // 3. "App backup (do not edit)": made when missing, holds the case file, thumbs/ and originals/.
    const backupId = found.backupdir?.id ?? (await c.folderId(c.backupSpec(caseId)));

    // 4. The case file(s) go inside it (wherever they are now); a second copy of the case file is kept as an older copy.
    const caseFiles = await c.listAll({ cc: 'case', caseId }, ITEM_FIELDS);
    const [real, ...older] = newestFirst(caseFiles).sort((a, b) => (Number(b.appProperties?.updatedAt) || 0) - (Number(a.appProperties?.updatedAt) || 0));
    if (real && !onlyOne(backupId, real.parents)) await c.moveTo(real, backupId);
    for (const o of older) await c.supersede(o, backupId);

    // 5. thumbs/ and originals/ go inside it too.
    for (const cc of ['thumbsdir', 'originalsdir']) {
      const sub = found[cc];
      if (sub) {
        if (!onlyOne(backupId, sub.parents)) await c.moveTo(sub, backupId);
        await c.cache.set(`${cc}:${caseId}`, sub.id);
      }
    }

    // 6. photos/ becomes "Photos" (a folder with another name was renamed by the dentist: kept).
    const photos = found.photosdir;
    if (photos) {
      const body = photos.name === 'photos' ? { name: PHOTOS_FOLDER_NAME } : {};
      if (!onlyOne(home.id, photos.parents) || body.name) await c.moveTo(photos, home.id, body);
      await c.cache.set(`photosdir:${caseId}`, photos.id);
    }
    await c.cache.set(`backupdir:${caseId}`, backupId);

    // 7. The pictures get their readable names.
    if (display?.photoNames) await c.syncPhotoNames(caseId, display.photoNames);

    // 8. What the old "CaseCapture exports" folder holds for this case comes into the patient's folder; two main exports of one kind
    //    (two devices exported at once) keep the newest as the real one and the other as a copy.
    await absorbOldExports(c, caseId, home, display);
    await reconcileExports(c, caseId);

    // 9. Done: only now is the folder marked as being in the new layout.
    const marked = await c.patch(home.id, { appProperties: { lay: LAYOUT } });
    await c.cache.set(`casedir:${caseId}`, home.id);
    return { ...home, ...marked };
  });
}

/**
 * The old exported files (and anything else the app can see in the old patient folder) move into the case folder. The old folder is
 * LEFT where it is (the dentist may keep files in it that the app cannot see) and retagged so it is not looked at again.
 */
async function absorbOldExports(core: DriveCore, caseId: string, home: DriveItem, display: CaseDisplay | null): Promise<void> {
  const olds = await core.listAll({ cc: 'exportdir', caseId }, 'id,parents,appProperties', { size: 10 });
  for (const old of olds) {
    for (const k of await core.children(old.id)) {
      if (isFolder(k)) {
        await core.moveTo(k, home.id); // a folder of the dentist's own that the app can see: moved as it is
        continue;
      }
      const body: { name?: string; appProperties?: Record<string, string> } = {};
      if (k.appProperties?.cc === 'export') {
        const format = k.appProperties.format ?? '';
        const mains = await core.listAll({ cc: 'export', caseId, format }, 'id,parents', { size: 10 });
        // There is already a file of this kind in the case folder (made by the new app): this older one is kept next to it, not in its place.
        if (mains.some((m) => m.id !== k.id && m.parents?.includes(home.id))) body.appProperties = { cc: 'exportcopy' };
        else if (display && /_CaseCapture\.[A-Za-z0-9]+$/.test(k.name ?? '')) body.name = exportFileName(display.folderName, extensionOf(k.name ?? '', 'pdf'));
      }
      await core.moveTo(k, home.id, body);
    }
    await core.patch(old.id, { appProperties: { cc: 'oldexportdir', was: 'exportdir' } });
  }
}

/** Two main exports of one kind for a case: the newest stays the real one (replaced by tag later), the other becomes a kept copy (never deleted). */
async function reconcileExports(core: DriveCore, caseId: string): Promise<void> {
  const byFormat = new Map<string, DriveItem[]>();
  for (const f of await core.listAll({ cc: 'export', caseId }, ITEM_FIELDS)) byFormat.set(f.appProperties?.format ?? '', [...(byFormat.get(f.appProperties?.format ?? '') ?? []), f]);
  for (const list of byFormat.values()) {
    for (const older of newestFirst(list).slice(1)) await core.patch(older.id, { appProperties: { cc: 'exportcopy' } });
  }
}

/**
 * A case deleted for good, found in the old layout (or half cleaned): every older copy of its case file becomes the deletion note and
 * moves to App data > deleted, and the app's own backup folders are retired. NOTHING is deleted here, least of all pictures: a device
 * that kept the case after the deletion may be sending its pictures at this very moment (pictures first, the case file last). The
 * pictures of a deleted case are deleted by the device that deleted it (its deletion path), never by a look. The newest case file is read
 * again right before anything is changed: a case whose newest copy is no longer a deletion note is left alone.
 */
async function normaliseDeleted(core: DriveCore, caseId: string): Promise<void> {
  const deletedId = await core.folderId(DELETED);
  const files = await core.listAll({ cc: 'case', caseId }, 'id,parents,appProperties');
  const newest = [...files].sort((x, y) => (Number(y.appProperties?.updatedAt) || 0) - (Number(x.appProperties?.updatedAt) || 0))[0];
  if (!newest || newest.appProperties?.deleted !== '1') return; // the case came back to life: not ours to touch
  const at = Number(newest.appProperties?.updatedAt) || 0;
  const stub = JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId, deletedAt: at });
  const meta = { name: 'case.json', mimeType: 'application/json', appProperties: { cc: 'case', caseId, updatedAt: String(at), deleted: '1' } };
  for (const [i, f] of newestFirst(files).entries()) {
    const here = f.parents ?? [];
    if (!(f.appProperties?.deleted === '1' && onlyOne(deletedId, here))) {
      // Even a second copy that still holds the patient's data becomes the note.
      await core.patchContent(f.id, meta, stub, 'application/json', onlyOne(deletedId, here) ? undefined : { add: deletedId, remove: here });
    }
    // Two copies of the note: the newest stays the real one, the other is kept as an older copy.
    if (i > 0) await core.supersede({ ...f, name: 'case.json' }, deletedId);
  }
  // Older copies of the case file that were kept aside hold the patient's data too.
  for (const o of await core.listAll({ cc: 'superseded', caseId }, 'id,appProperties')) {
    if (o.appProperties?.was === 'case') await core.patchContent(o.id, { mimeType: 'application/json', appProperties: { updatedAt: String(at), deleted: '1' } }, stub, 'application/json');
  }
  await core.retireBackupFolders(caseId);
  const dirs = oldestFirst(await core.listAll({ cc: 'casedir', caseId }, ITEM_FIELDS, { size: 10 }));
  // Two patient folders for one case (made at the same moment): merged into the oldest, the other left renamed.
  for (const twin of dirs.slice(1)) await core.absorbTwin(dirs[0]!, twin);
  for (const d of dirs.slice(0, 1)) {
    if (d.appProperties?.lay !== LAYOUT) await core.patch(d.id, { appProperties: { lay: LAYOUT } });
  }
  for (const k of ['casedir', 'photosdir', 'backupdir', 'thumbsdir', 'originalsdir']) await core.cache.delete(`${k}:${caseId}`);
}

/* ------------------------------ what is left to do ------------------------------ */

export interface LayoutScan {
  /** Cases the Drive holds (a case with a deletion note counts). */
  total: number;
  /** The ones not in their final place yet. */
  pending: string[];
  /** Folders that exist twice but must exist once (a root, "App data", a specialty folder): each group, with the oldest first. */
  twins: DriveItem[][];
  /** Library files that exist twice. */
  libraries: DriveItem[];
  /** Cases that have a live (not deleted) case file. */
  liveCases: string[];
  /** The provider's "App data" folder exists. */
  appDataPresent: boolean;
}

const byCase = <T extends DriveItem>(items: readonly T[]): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const id = i.appProperties?.caseId;
    if (id) m.set(id, [...(m.get(id) ?? []), i]);
  }
  return m;
};

/**
 * A few listings (each a page of 1000) say what is not in the new layout: a case folder without the layout mark (or two of them), a
 * case file that is not inside an "App backup" folder, an old exports folder for the case, sub-folders that are twins or in the wrong
 * place, a deletion note that is not in App data > deleted, and twin roots / specialty / App data folders. No file is read.
 */
export async function scanLayout(core: DriveCore): Promise<LayoutScan> {
  const F = 'id,appProperties,parents,createdTime';
  const caseFiles = await core.listAll({ cc: 'case' }, F);
  const homes = byCase(await core.listAll({ cc: 'casedir' }, F));
  const backups = byCase(await core.listAll({ cc: 'backupdir' }, F));
  const oldExports = byCase(await core.listAll({ cc: 'exportdir' }, F));
  const mains = byCase(await core.listAll({ cc: 'export' }, F));
  const twinExports = (caseId: string) => {
    const seen = new Set<string>();
    return (mains.get(caseId) ?? []).some((e) => seen.size === seen.add(e.appProperties?.format ?? '').size);
  };
  const subs = await Promise.all((['photosdir', 'thumbsdir', 'originalsdir'] as const).map(async (cc) => ({ cc, items: byCase(await core.listAll({ cc }, F)) })));
  const deletedDirs = await core.listAll(DELETED.props, F);
  const deletedId = oldestFirst(deletedDirs)[0]?.id ?? null;

  const newest = new Map<string, DriveItem>();
  for (const f of caseFiles) {
    const id = f.appProperties?.caseId;
    if (!id) continue;
    const prev = newest.get(id);
    if (!prev || (Number(f.appProperties?.updatedAt) || 0) > (Number(prev.appProperties?.updatedAt) || 0)) newest.set(id, f);
  }
  const copies = byCase(caseFiles);

  const pending: string[] = [];
  for (const [caseId, f] of newest) {
    const dirs = homes.get(caseId) ?? [];
    if (f.appProperties?.deleted === '1') {
      // Done when every copy is the note in App data > deleted, the app's backup folders are retired and no old patient folder is left over for it.
      const stale = (copies.get(caseId) ?? []).some((x) => x.appProperties?.deleted !== '1' || !deletedId || !onlyOne(deletedId, x.parents));
      if (stale || (copies.get(caseId) ?? []).length > 1 || dirs.length > 1 || backups.has(caseId) || dirs.some((h) => h.appProperties?.lay !== LAYOUT)) pending.push(caseId);
      continue;
    }
    const backupIds = new Set((backups.get(caseId) ?? []).map((b) => b.id));
    const subsOk = subs.every(({ cc, items }) => {
      const list = items.get(caseId) ?? [];
      return list.length <= 1 && (cc === 'photosdir' || list.every((x) => (x.parents ?? []).every((p) => backupIds.has(p))));
    });
    // A case filed under the fallback "Other" folder is looked at again: it moves out when its specialty is known.
    const unsorted = dirs.some((h) => h.appProperties?.sp === 'unsorted');
    const clean =
      !unsorted &&
      dirs.length === 1 &&
      dirs[0]!.appProperties?.lay === LAYOUT &&
      backupIds.size === 1 &&
      (copies.get(caseId) ?? []).length === 1 &&
      !!f.parents?.every((p) => backupIds.has(p)) &&
      !oldExports.has(caseId) &&
      !twinExports(caseId) &&
      subsOk;
    if (!clean) pending.push(caseId);
  }
  // A case folder with no case file at all (pictures sent, the case file never written): tidied by its structure.
  let orphans = 0;
  for (const [caseId, dirs] of homes) {
    if (newest.has(caseId)) continue;
    orphans++;
    const twinSubs = subs.some(({ items }) => (items.get(caseId)?.length ?? 0) > 1);
    if (dirs.length !== 1 || dirs[0]!.appProperties?.lay !== LAYOUT || twinSubs) pending.push(caseId);
  }

  // Folders that must exist once.
  const twins: DriveItem[][] = [];
  const group = (items: DriveItem[]) => {
    if (items.length > 1) twins.push(oldestFirst(items));
  };
  group(await core.listAll(ROOT.props, F));
  const appData = await core.listAll(APPDATA.props, F);
  group(appData);
  group(deletedDirs);
  const specialties = new Map<string, DriveItem[]>();
  for (const s of await core.listAll({ cc: 'specialtydir' }, F)) specialties.set(s.appProperties?.specialty ?? '', [...(specialties.get(s.appProperties?.specialty ?? '') ?? []), s]);
  for (const g of specialties.values()) group(g);
  const libraries = await core.listAll({ cc: 'library' }, F);
  const liveCases = [...newest].filter(([, f]) => f.appProperties?.deleted !== '1').map(([id]) => id);
  return { total: newest.size + orphans, pending, twins, libraries: libraries.length > 1 ? libraries : [], liveCases, appDataPresent: appData.length > 0 };
}

/* ------------------------------ one case ------------------------------ */

async function tidyCase(core: DriveCore, deps: TidyDeps, caseId: string): Promise<'done' | 'deferred' | 'skip'> {
  const files = await core.listAll({ cc: 'case', caseId }, ITEM_FIELDS);
  let newest: DriveItem | undefined;
  for (const f of files) if (!newest || (Number(f.appProperties?.updatedAt) || 0) > (Number(newest.appProperties?.updatedAt) || 0)) newest = f;

  if (newest?.appProperties?.deleted === '1') {
    await normaliseDeleted(core, caseId);
    return 'done';
  }

  const dir = await core.liveItem(`casedir:${caseId}`, { cc: 'casedir', caseId });
  if (!newest) {
    // Pictures without a case file: only the structure is put right (nothing tells a name).
    if (dir) await normaliseCase(core, caseId, dir, null);
    return 'done';
  }

  // What names this case: the device's copy or the case file in Drive, whichever changed last (the file is read only when it is newer or the case is not here).
  let display = await deps.local(caseId);
  const remoteAt = Number(newest.appProperties?.updatedAt) || 0;
  if (!display || (display.updatedAt ?? 0) < remoteAt) {
    const raw = await core.readJson(newest.id);
    const remote = raw === null ? null : deps.fromBackup(raw);
    if (remote && (!display || (remote.updatedAt ?? 0) > (display.updatedAt ?? 0))) display = remote;
  }
  if (!display) {
    // A case file we cannot read: its folders are tidied where they are; the name and specialty folder come when the case can be read.
    if (dir) await normaliseCase(core, caseId, dir, null);
    return 'done';
  }
  // The specialty is not known to this device yet (a custom one that has not been restored): wait for the library to arrive. If it did
  // and the specialty is still unknown (a template that was deleted), the case is filed under "Other" so it never holds anything up;
  // it moves by itself (its specialty tag differs) when its specialty is known.
  if (display.provisional) {
    if (!deps.libraryRestored) return 'deferred';
    display = { ...display, specialtyId: 'unsorted', specialtyName: core.env.labels().other, provisional: false };
  }
  // Still unknown after all: it stays under "Other" and is not counted as work (it moves when its specialty becomes known).
  if (display.specialtyId === 'unsorted' && dir?.appProperties?.sp === 'unsorted' && dir.appProperties.lay === LAYOUT) return 'skip';
  // The case folder: made, renamed or moved as needed (the same code the backup uses), then everything in it put in place.
  const home = await core.ensureCaseDir(caseId, display);
  await normaliseCase(core, caseId, home, display);
  return 'done';
}

/* ------------------------------ the whole Drive ------------------------------ */

/**
 * The Drive-wide steps, done whether or not a straggler case is waiting: the library file, the old exports folder's name, the root's
 * name. The root is MARKED as finished (`layout`) only when every case is in place.
 */
async function finish(core: DriveCore, mark: boolean): Promise<void> {
  // library.json moves into "App data (do not edit)".
  const libs = await core.listAll({ cc: 'library' }, 'id,parents');
  if (libs.length > 0) {
    const appDataId = await core.folderId(APPDATA);
    for (const l of libs) if (!onlyOne(appDataId, l.parents)) await core.moveTo(l, appDataId);
  }
  // The old exports folder stays (an older app version on another device may still use it, and the dentist may keep files in it): it is
  // only renamed, so it is clear it can be deleted. The old "cases" folder stays as it is for the same reasons.
  for (const d of await core.listAll({ cc: 'exportsroot' }, 'id,name', { size: 10 })) {
    if (d.name === EXPORTS_FOLDER_NAME) await core.patch(d.id, { name: core.env.labels().oldExports });
  }
  // The root: renamed (unless the dentist named it themselves) and marked, LAST.
  const root = await core.findItem(ROOT.props, 'id,name,appProperties');
  if (root) {
    const body = { ...(root.name === LEGACY_ROOT_NAME ? { name: ROOT_FOLDER_NAME } : {}), ...(mark ? { appProperties: { layout: LAYOUT } } : {}) };
    if ((mark && root.appProperties?.layout !== LAYOUT) || body.name) await core.patch(root.id, body);
  }
}

/**
 * One call of the tidy-up: merges twin root / App data / specialty folders and copies of the library, finds what is not in the new
 * layout, tidies at most `deps.limit` cases, bins retired internal folders whose waiting time is over, and (when nothing is left that
 * can be done) finishes. Cheap when everything is tidy (the listings only).
 */
export async function tidyDrive(core: DriveCore, deps: TidyDeps, retireMs: number): Promise<TidyResult> {
  deps.check();
  const scan = await scanLayout(core);
  for (const g of scan.twins) {
    for (const t of g.slice(1)) {
      deps.check();
      await core.absorbTwin(g[0]!, t);
    }
  }
  if (scan.libraries.length > 1) {
    const [real, ...older] = newestFirst(scan.libraries);
    for (const o of older) await core.supersede(o, o.parents?.[0] ?? real!.parents?.[0] ?? '');
  }
  const todo = scan.pending.filter((id) => !core.env.tidySkip.has(id));
  let done = scan.total - scan.pending.length;
  let handled = 0;
  let skippedNow = 0;
  let deferred = 0;
  let ignored = 0;
  for (const caseId of todo) {
    if (handled >= deps.limit) break;
    deps.check();
    try {
      const outcome = await tidyCase(core, deps, caseId);
      if (outcome === 'deferred') {
        deferred++;
        continue;
      }
      if (outcome === 'skip') {
        ignored++;
        continue;
      }
    } catch (e) {
      // A refusal for this very case (not a network or sign-in problem) must not hold up the others.
      if (!isPermanent(e)) throw e;
      core.env.tidySkip.add(caseId);
      skippedNow++;
      continue;
    }
    handled++;
    done++;
    deps.onProgress({ done, total: scan.total });
  }
  // The second step of removing folders nobody browses.
  deps.check();
  await core.sweepRetired(retireMs);
  // Everything that can be done is done, and nothing was left out: only then is the root marked.
  const finished = todo.length - handled - skippedNow - deferred - ignored === 0 && deferred === 0 && skippedNow === 0 && core.env.tidySkip.size === 0;
  const root = await core.findItem(ROOT.props, 'id,appProperties');
  if (todo.length > 0 || root?.appProperties?.layout !== LAYOUT) await finish(core, finished);
  return { total: scan.total, done, finished, handled, liveCaseIds: scan.liveCases, appDataPresent: scan.appDataPresent };
}
