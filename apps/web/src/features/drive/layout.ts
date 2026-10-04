import {
  APPDATA,
  CASE_SUBDIRS,
  DELETED,
  LAYOUT,
  LEGACY_ROOT_NAME,
  PHOTOS_FOLDER_NAME,
  ROOT,
  ROOT_FOLDER_NAME,
  isFolder,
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
 *  - everything is found by TAGS and moved or renamed (a PATCH of details); a file with content is NEVER deleted and its content is
 *    never rewritten here;
 *  - a folder goes to the trash only when a FRESH listing shows it empty (recoverable for 30 days);
 *  - every step looks at the state it finds and does what is missing, so a crash or a lost connection anywhere leaves a state the
 *    next call finishes; a case is marked done (`lay` on its folder) only after all its steps, and the root (`layout`) only after all cases;
 *  - a name or place the dentist chose by hand is kept (see `DriveCore.alignCaseDir` and `syncPhotoNames`).
 * The same `normaliseCase` runs when the backup meets a case folder that is not in the new layout yet (an older app version made it
 * or wrote into it): it is cheap when there is nothing to do and repeatable.
 */

/** Cases tidied per call (a big Drive is done over several backup passes, never all at once). */
export const TIDY_CASES_PER_PASS = 15;

const onlyOne = (id: string, parents: readonly string[] | undefined) => !!parents && parents.length === 1 && parents[0] === id;

/** One case into the new layout. `dir` is its (already named and placed) folder. */
export function normaliseCase(core: DriveCore, caseId: string, dir: DriveItem, display: CaseDisplay | null): Promise<DriveItem> {
  return core.once(`normalise:${caseId}`, async () => {
    // What is remembered about this case's folders may point at a twin that is about to be merged away: forget it.
    for (const k of ['photosdir', 'backupdir', 'thumbsdir', 'originalsdir']) await core.cache.delete(`${k}:${caseId}`);

    // 1. Twins of the patient's folder (made by the old race): merge into the oldest.
    let home = dir;
    const homes = await core.listAll({ cc: 'casedir', caseId }, 'id', { size: 10 });
    const oldest = homes[0]?.id ?? home.id;
    for (const twin of homes.slice(1)) await core.mergeInto(oldest, twin.id);
    if (oldest !== home.id) home = (await core.get(oldest)) ?? home;

    // 2. Twins of the sub-folders: merge into the oldest of each kind.
    const found: Record<string, DriveItem | undefined> = {};
    for (const cc of CASE_SUBDIRS) {
      const all = await core.listAll({ cc, caseId }, 'id,name,parents,appProperties', { size: 10 });
      for (const extra of all.slice(1)) await core.mergeInto(all[0]!.id, extra.id);
      found[cc] = all[0];
    }

    // 3. "App backup (do not edit)": made when missing, holds the case file, thumbs/ and originals/.
    const backupId = found.backupdir?.id ?? (await core.folderId(core.backupSpec(caseId)));

    // 4. The case file(s) go inside it (wherever they are now).
    for (const f of await core.listAll({ cc: 'case', caseId }, 'id,appProperties,parents')) {
      if (!onlyOne(backupId, f.parents)) await core.moveTo(f, backupId);
    }

    // 5. thumbs/ and originals/ go inside it too.
    for (const cc of ['thumbsdir', 'originalsdir']) {
      const sub = found[cc];
      if (sub) {
        if (!onlyOne(backupId, sub.parents)) await core.moveTo(sub, backupId);
        await core.cache.set(`${cc}:${caseId}`, sub.id);
      }
    }

    // 6. photos/ becomes "Photos" (a folder with another name was renamed by the dentist: kept).
    const photos = found.photosdir;
    if (photos) {
      const body = photos.name === 'photos' ? { name: PHOTOS_FOLDER_NAME } : {};
      if (!onlyOne(home.id, photos.parents) || body.name) await core.moveTo(photos, home.id, body);
      await core.cache.set(`photosdir:${caseId}`, photos.id);
    }
    await core.cache.set(`backupdir:${caseId}`, backupId);

    // 7. The pictures get their readable names.
    if (display?.photoNames) await core.syncPhotoNames(caseId, display.photoNames);

    // 8. What the old "CaseCapture exports" folder holds for this case comes into the patient's folder.
    await absorbOldExports(core, caseId, home, display);

    // 9. Done: only now is the folder marked as being in the new layout.
    const marked = await core.patch(home.id, { appProperties: { lay: LAYOUT } });
    await core.cache.set(`casedir:${caseId}`, home.id);
    return { ...home, ...marked };
  });
}

/** The old exported files (and anything else the dentist keeps in the old patient folder) move into the case folder; the old folder goes when empty. */
async function absorbOldExports(core: DriveCore, caseId: string, home: DriveItem, display: CaseDisplay | null): Promise<void> {
  const olds = await core.listAll({ cc: 'exportdir', caseId }, 'id,parents,appProperties', { size: 10 });
  for (const old of olds) {
    for (const k of await core.children(old.id)) {
      if (isFolder(k)) {
        await core.moveTo(k, home.id); // the dentist's own folder: moved as it is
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
    if ((await core.children(old.id, 'id')).length === 0) await core.trash(old.id);
  }
}

/** A case deleted for good, in the old layout: its note moves to App data > deleted and the (empty) folders go. */
async function normaliseDeleted(core: DriveCore, caseId: string): Promise<void> {
  const deletedId = await core.folderId(DELETED);
  for (const f of await core.listAll({ cc: 'case', caseId }, 'id,parents,appProperties')) {
    if (!onlyOne(deletedId, f.parents)) await core.moveTo(f, deletedId);
  }
  for (const d of await core.listAll({ cc: 'casedir', caseId }, 'id,appProperties', { size: 10 })) {
    // A folder that is not empty (the dentist keeps something in it) stays; it is marked so it is not looked at again and again.
    if (!(await core.pruneCaseFolder(d.id)) && d.appProperties?.lay !== LAYOUT) await core.patch(d.id, { appProperties: { lay: LAYOUT } });
  }
  for (const k of ['casedir', 'photosdir', 'backupdir', 'thumbsdir', 'originalsdir']) await core.cache.delete(`${k}:${caseId}`);
}

/* ------------------------------ what is left to do ------------------------------ */

export interface LayoutScan {
  /** Cases the Drive holds (a case with a deletion note counts). */
  total: number;
  /** The ones not in their final place yet. */
  pending: string[];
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
 * A few listings (each a page of 1000) say which cases are not in the new layout: a case folder without the layout mark (or two of
 * them), a case file that is not inside an "App backup" folder, an old exports folder for the case, a deletion note that is not in
 * App data > deleted, twin sub-folders. No file is read.
 */
export async function scanLayout(core: DriveCore): Promise<LayoutScan> {
  const F = 'id,appProperties,parents';
  const caseFiles = await core.listAll({ cc: 'case' }, F);
  const homes = byCase(await core.listAll({ cc: 'casedir' }, F));
  const backups = byCase(await core.listAll({ cc: 'backupdir' }, 'id,appProperties'));
  const oldExports = byCase(await core.listAll({ cc: 'exportdir' }, 'id,appProperties'));
  const subs = await Promise.all((['photosdir', 'thumbsdir', 'originalsdir'] as const).map(async (cc) => byCase(await core.listAll({ cc }, 'id,appProperties'))));
  const deletedId = await core.findId(DELETED.props);

  const newest = new Map<string, DriveItem>();
  for (const f of caseFiles) {
    const id = f.appProperties?.caseId;
    if (!id) continue;
    const prev = newest.get(id);
    if (!prev || (Number(f.appProperties?.updatedAt) || 0) > (Number(prev.appProperties?.updatedAt) || 0)) newest.set(id, f);
  }

  const pending: string[] = [];
  for (const [caseId, f] of newest) {
    if (f.appProperties?.deleted === '1') {
      // Done when the note is in App data > deleted and no old patient folder is left over for it.
      if (!deletedId || !onlyOne(deletedId, f.parents) || (homes.get(caseId) ?? []).some((h) => h.appProperties?.lay !== LAYOUT)) pending.push(caseId);
      continue;
    }
    const dirs = homes.get(caseId) ?? [];
    const backupIds = new Set((backups.get(caseId) ?? []).map((b) => b.id));
    const clean = dirs.length === 1 && dirs[0]!.appProperties?.lay === LAYOUT && backupIds.size === 1 && !!f.parents?.every((p) => backupIds.has(p)) && !oldExports.has(caseId) && subs.every((m) => (m.get(caseId)?.length ?? 0) <= 1);
    if (!clean) pending.push(caseId);
  }
  // A case folder with no case file at all (pictures sent, the case file never written): tidied by its structure.
  let orphans = 0;
  for (const [caseId, dirs] of homes) {
    if (newest.has(caseId)) continue;
    orphans++;
    if (dirs.length !== 1 || dirs[0]!.appProperties?.lay !== LAYOUT) pending.push(caseId);
  }
  return { total: newest.size + orphans, pending };
}

/* ------------------------------ one case ------------------------------ */

async function tidyCase(core: DriveCore, deps: TidyDeps, caseId: string): Promise<void> {
  const files = await core.listAll({ cc: 'case', caseId }, 'id,appProperties,parents');
  let newest: DriveItem | undefined;
  for (const f of files) if (!newest || (Number(f.appProperties?.updatedAt) || 0) > (Number(newest.appProperties?.updatedAt) || 0)) newest = f;

  if (newest?.appProperties?.deleted === '1') return normaliseDeleted(core, caseId);

  const dir = await core.liveItem(`casedir:${caseId}`, { cc: 'casedir', caseId });
  if (!newest) {
    // Pictures without a case file: only the structure is put right (nothing tells a name).
    if (dir) await normaliseCase(core, caseId, dir, null);
    return;
  }

  // What names this case: the device when it has it, else the case file read from Drive (one download).
  let display = await deps.local(caseId);
  if (!display) {
    const raw = await core.readJson(newest.id);
    display = raw === null ? null : deps.fromBackup(raw);
  }
  if (!display) {
    // A case file we cannot read: its folders are tidied where they are; the name and specialty folder come when the case can be read.
    if (dir) await normaliseCase(core, caseId, dir, null);
    return;
  }
  // The case folder: made, renamed or moved as needed (the same code the backup uses), then everything in it put in place.
  const home = await core.ensureCaseDir(caseId, display);
  await normaliseCase(core, caseId, home, display);
}

/* ------------------------------ the whole Drive ------------------------------ */

/** The last step, once every case is in place: the library file, the old (empty) folders, the root's name and mark. */
async function finish(core: DriveCore): Promise<void> {
  // library.json moves into "App data (do not edit)".
  const libs = await core.listAll({ cc: 'library' }, 'id,parents');
  if (libs.length > 0) {
    const appDataId = await core.folderId(APPDATA);
    for (const l of libs) if (!onlyOne(appDataId, l.parents)) await core.moveTo(l, appDataId);
  }
  // The old "cases" and "CaseCapture exports" folders go once a fresh listing shows them empty (what is left in them is the dentist's).
  for (const cc of ['casesdir', 'exportsroot']) {
    for (const d of await core.listAll({ cc }, 'id', { size: 10 })) {
      if ((await core.children(d.id, 'id')).length === 0) await core.trash(d.id);
    }
  }
  // The root: renamed (unless the dentist named it themselves) and marked, LAST.
  const root = await core.findItem(ROOT.props);
  if (root) {
    const body = { ...(root.name === LEGACY_ROOT_NAME ? { name: ROOT_FOLDER_NAME } : {}), appProperties: { layout: LAYOUT } };
    if (root.appProperties?.layout !== LAYOUT || body.name) await core.patch(root.id, body);
  }
}

/**
 * One call of the tidy-up: finds what is not in the new layout, tidies at most `deps.limit` cases, and (when none is left) finishes.
 * Cheap when everything is tidy (the listings only).
 */
export async function tidyDrive(core: DriveCore, deps: TidyDeps): Promise<TidyResult> {
  deps.check();
  const scan = await scanLayout(core);
  const todo = scan.pending.filter((id) => !core.env.tidySkip.has(id));
  let done = scan.total - scan.pending.length;
  let handled = 0;
  let skippedNow = 0;
  if (todo.length > 0) deps.onProgress({ done, total: scan.total });
  for (const caseId of todo) {
    if (handled >= deps.limit) break;
    deps.check();
    try {
      await tidyCase(core, deps, caseId);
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
  // Nothing left that can be tidied now (a case the Drive refused for good is tried again next time the app starts).
  const finished = todo.length - handled - skippedNow === 0;
  if (finished) {
    const root = await core.findItem(ROOT.props, 'id,appProperties');
    if (todo.length > 0 || root?.appProperties?.layout !== LAYOUT) await finish(core);
  }
  return { total: scan.total, done, finished };
}
