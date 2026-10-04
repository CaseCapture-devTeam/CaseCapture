import { DRIVE_API, DRIVE_UPLOAD, DriveCore, ITEM_FIELDS, makeEnv, MemoryIdCache, multipart, quote, type DriveItem, type GoogleDriveDeps } from './driveCore';
import { DriveError } from './provider';

/**
 * "Check Google Drive": asks the REAL Google Drive, once, the questions the app's folder code was written around. Every answer the
 * provider relies on has a name here (`ASSUMPTIONS`), so a surprise from Google shows up as one clearly named line instead of as a
 * mystery in somebody's backup. Where Google is known to be able to answer either way, the provider copes with both (see
 * `DriveCore.alive`, the two-step removal of twin folders, `listAll`); the check says which one this Drive does.
 *
 * Safety: the check makes ONE temporary folder at the Drive root, "CaseCapture self-check (temporary)", does everything inside it and
 * nowhere else, and at the end permanently deletes that folder and what the check made in it (only that: it is found again by a tag
 * and by its exact name, never by anything else). It never reads or touches the dentist's cases.
 */

export const SELF_CHECK_FOLDER = 'CaseCapture self-check (temporary)';

/** What the provider relies on, by the name the report uses. */
export const ASSUMPTIONS = {
  createUnderTrashed: 'What Google does when a file is created inside a folder that is in the bin (the provider copes with both answers)',
  trashedDescendants: 'Files inside a folder that was just put in the bin report trashed = true at once, and a search that leaves out the bin no longer lists them (the provider treats trashed or missing as "not there")',
  moveWithUpload: 'addParents / removeParents on the upload (multipart) update move a file (used when a case file or picture is moved)',
  removeNonParent: 'removeParents naming a folder that is no longer a parent is ignored (not an error), so a move that two devices race over does not fail',
  nameQuery: "name = '…' matches exactly or ignoring letter case (the provider checks a name is free before using it); quotes, backslashes and Arabic work",
  propsMerge: 'Updating appProperties keeps the keys it does not mention, and null removes one (a tag written later never wipes the others)',
  propsLimit: 'A tag (key + value) of up to 124 bytes is accepted (every tag the app writes is shorter)',
  searchDelay: 'How long a new folder takes to show up in a search by tag and in a folder listing (twins are merged when the delay made two)',
  renameBumpsModified: 'Whether renaming a file, and changing one of its tags, bump its modified time (the app picks the real copy of a picture by a stamp it writes, so either answer is fine)',
  orderByCreated: 'A search with orderBy=createdTime returns the oldest first, and createdTime is given (the oldest twin is the one kept)',
} as const;
export type AssumptionId = keyof typeof ASSUMPTIONS;

export interface SelfCheckLine {
  id: AssumptionId;
  /** Plain words: what the app relies on. */
  what: string;
  /** true: as the app expects; false: not as expected (the app is built to cope, or the report says what to tell us); null: could not be tried. */
  ok: boolean | null;
  /** What Google answered, in a few words (no patient data: only the check's own names). */
  detail: string;
}

export interface SelfCheckReport {
  appVersion: string;
  at: string;
  lines: SelfCheckLine[];
  /** The temporary folder and everything the check made in it were deleted. */
  cleanedUp: boolean;
  /** When it could not be cleaned up: where to find it (the dentist can delete it). */
  leftover: string | null;
  /** The check could not run (no sign-in, offline…): a plain reason. */
  stopped: string | null;
}

export interface SelfCheckDeps extends Pick<GoogleDriveDeps, 'getToken' | 'fetch' | 'sleep' | 'signal'> {
  appVersion: string;
  now?: () => Date;
  /** Called as each line is done. */
  onLine?: (line: SelfCheckLine) => void;
}

const status = (e: unknown): string => (e instanceof DriveError ? e.name + ('status' in e ? ` ${(e as { status: number }).status}` : '') : 'error');

/** Runs every check. Never throws: a problem ends in the report (`stopped`). */
export async function runDriveSelfCheck(deps: SelfCheckDeps): Promise<SelfCheckReport> {
  const env = makeEnv({ getToken: deps.getToken, cache: new MemoryIdCache(), fetch: deps.fetch, sleep: deps.sleep, signal: deps.signal });
  const core = new DriveCore(env);
  const report: SelfCheckReport = { appVersion: deps.appVersion, at: (deps.now?.() ?? new Date()).toISOString(), lines: [], cleanedUp: false, leftover: null, stopped: null };
  const add = (id: AssumptionId, ok: boolean | null, detail: string) => {
    const line = { id, what: ASSUMPTIONS[id], ok, detail };
    report.lines.push(line);
    deps.onLine?.(line);
  };
  /** Our own temporary folders (the tag AND the exact name, nothing else): found by search, deleted for good. Returns the ones that are still there. */
  const sweep = async (): Promise<DriveItem[]> => {
    let left: DriveItem[] = [];
    for (let round = 0; round < 2; round++) {
      left = (await core.listAll({ cc: 'selfcheck' }, 'id,name,appProperties')).filter((f) => f.name === SELF_CHECK_FOLDER && f.appProperties?.cc === 'selfcheck');
      if (left.length === 0) break;
      for (const f of left) await core.deleteFile(f.id);
    }
    return left;
  };
  let temp: DriveItem | null = null;
  try {
    // One a former run left behind (its clean-up was cut short) goes first.
    await sweep().catch(() => undefined);
    temp = await core.createFolder(SELF_CHECK_FOLDER, { cc: 'selfcheck' }, null);
    await runChecks(core, env.deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), temp.id, add);
  } catch (e) {
    report.stopped = e instanceof DriveError ? `${e.name}: ${e.message}` : 'The check could not finish.';
  }
  // Clean up: only folders with our tag AND our exact name, found by a search (so even a folder whose creation answer was lost is found),
  // deleted for good with what is inside; the clean-up counts as done only when a second search finds nothing.
  try {
    const left = await sweep();
    if (left.length === 0) report.cleanedUp = true;
    else report.leftover = `https://drive.google.com/drive/folders/${left[0]!.id}`;
  } catch {
    report.leftover = temp ? `https://drive.google.com/drive/folders/${temp.id}` : null;
    if (!temp) report.cleanedUp = false;
  }
  return report;
}

async function runChecks(core: DriveCore, sleep: (ms: number) => Promise<void>, tempId: string, add: (id: AssumptionId, ok: boolean | null, detail: string) => void): Promise<void> {
  const folder = (name: string, parent: string, props: Record<string, string> = {}) => core.createFolder(name, { cc: 'selfcheck-part', ...props }, parent);
  const file = async (name: string, parent: string, props: Record<string, string> = { cc: 'selfcheck-part' }, body = 'x') => {
    const { body: b, contentType } = multipart({ name, parents: [parent], appProperties: props }, body, 'text/plain');
    return core.json<DriveItem>(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=${encodeURIComponent(ITEM_FIELDS)}`, { method: 'POST', headers: { 'Content-Type': contentType }, body: b });
  };
  const raw = async (id: string) => core.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(ITEM_FIELDS)}`);

  // 1 + 2: the bin.
  try {
    const bin = await folder('bin test', tempId);
    await core.patch(bin.id, { trashed: true });
    try {
      const made = await file('made in the bin', bin.id);
      const seen = await raw(made.id);
      // Accepted: the file is in the bin too (the app then notices and makes it again in the right folder). A file that is accepted AND
      // reports itself as live inside a binned folder would be the one answer the app cannot see through.
      add('createUnderTrashed', seen.trashed === true, `accepted; the new file reports trashed = ${seen.trashed === true}${seen.trashed === true ? ' (the app notices and makes it again in the right folder)' : ' (unexpected)'}`);
    } catch (e) {
      add('createUnderTrashed', true, `refused (${status(e)}); the app then makes the folder again`);
    }
    const parent = await folder('bin test 2', tempId);
    const child = await file('child', parent.id);
    await core.patch(parent.id, { trashed: true });
    const after = await raw(child.id);
    // And in a SEARCH: a listing of the binned folder's children that excludes the bin must not show the child either.
    const stillListed = (await core.listAll(`${quote(parent.id)} in parents and trashed = false`, 'id', { size: 10 })).some((f) => f.id === child.id);
    const both = after.trashed === true && !stillListed;
    add('trashedDescendants', both, `${after.trashed === true ? 'a read says trashed at once' : 'a read still says NOT trashed'}; ${stillListed ? 'a search that leaves out the bin still shows it' : 'a search that leaves out the bin no longer shows it'}${both ? '' : ' (the app then also checks the folder)'}`);
  } catch (e) {
    add('createUnderTrashed', null, `could not try (${status(e)})`);
    add('trashedDescendants', null, `could not try (${status(e)})`);
  }

  // 3 + 4: moving.
  try {
    const a = await folder('move A', tempId);
    const b = await folder('move B', tempId);
    const f = await file('moved', a.id);
    const { body, contentType } = multipart({ appProperties: { cc: 'selfcheck-part', moved: '1' } }, 'y', 'text/plain');
    await core.json(`${DRIVE_UPLOAD}/files/${f.id}?uploadType=multipart&fields=id&addParents=${b.id}&removeParents=${a.id}`, { method: 'PATCH', headers: { 'Content-Type': contentType }, body });
    const moved = await raw(f.id);
    const ok = moved.parents?.length === 1 && moved.parents[0] === b.id;
    add('moveWithUpload', ok, ok ? 'yes' : `no: the file is in ${moved.parents?.length ?? 0} folder(s) afterwards`);
    try {
      await core.patch(f.id, {}, { add: b.id, remove: [a.id] }); // A is not a parent any more
      add('removeNonParent', true, 'ignored, no error');
    } catch (e) {
      add('removeNonParent', false, `refused (${status(e)}): a move that two devices race over can fail once and is then repeated by the next pass`);
    }
  } catch (e) {
    add('moveWithUpload', null, `could not try (${status(e)})`);
    add('removeNonParent', null, `could not try (${status(e)})`);
  }

  // 5: names.
  try {
    const names = ['Ali Hassan', "O'Brien", 'a\\b', 'علي حسن'];
    await Promise.all(names.map((n) => folder(n, tempId)));
    const found = async (q: string) => (await core.listAll(`${quote(tempId)} in parents and name = ${quote(q)} and trashed = false`, 'id,name', { size: 10 })).length;
    const exact = await Promise.all(names.map((n) => found(n)));
    const lower = await found('ali hassan');
    const allFound = exact.every((n) => n === 1);
    add('nameQuery', allFound, `${allFound ? 'quotes, backslashes and Arabic all match' : 'some names did not match: ' + exact.join(',')}; letter case is ${lower > 0 ? 'ignored' : 'respected'}`);
  } catch (e) {
    add('nameQuery', null, `could not try (${status(e)})`);
  }

  // 5b: does a rename bump the modified time?
  try {
    const f = await file('rename me', tempId);
    const before = (await raw(f.id)).modifiedTime;
    await sleep(1100);
    await core.patch(f.id, { name: 'renamed' });
    const afterRename = (await raw(f.id)).modifiedTime;
    await sleep(1100);
    await core.patch(f.id, { appProperties: { retag: '1' } });
    const afterTag = (await raw(f.id)).modifiedTime;
    const yes = (a: string | undefined, b: string | undefined) => !!a && !!b && a !== b;
    add('renameBumpsModified', true, `a rename ${yes(before, afterRename) ? 'changes' : 'leaves alone'} the modified time; a change of a tag ${yes(afterRename, afterTag) ? 'changes' : 'leaves alone'} it (the app never uses it to tell a newer picture: it uses a stamp it writes itself)`);
  } catch (e) {
    add('renameBumpsModified', null, `could not try (${status(e)})`);
  }

  // 6: tags.
  try {
    const f = await file('tags', tempId, { cc: 'selfcheck-part', a: '1', b: '2' });
    await core.patch(f.id, { appProperties: { a: '3' } });
    let now = (await raw(f.id)).appProperties ?? {};
    const merged = now.a === '3' && now.b === '2';
    await core.patch(f.id, { appProperties: { a: null } });
    now = (await raw(f.id)).appProperties ?? {};
    const removed = now.a === undefined && now.b === '2';
    add('propsMerge', merged && removed, merged && removed ? 'yes (and null removes a key)' : `merge ${merged ? 'works' : 'does NOT keep the other keys'}; null ${removed ? 'removes' : 'does NOT remove'} a key`);
    try {
      const long = 'v'.repeat(124 - 'k'.length);
      await core.patch(f.id, { appProperties: { k: long } });
      let over: string;
      try {
        await core.patch(f.id, { appProperties: { k: long + 'v' } });
        over = 'and a longer one is accepted too';
      } catch (e) {
        over = `and 125 bytes is refused (${status(e)})`;
      }
      add('propsLimit', true, `124 bytes accepted, ${over}`);
    } catch (e) {
      add('propsLimit', false, `124 bytes refused (${status(e)}): tags would have to be shorter`);
    }
  } catch (e) {
    add('propsMerge', null, `could not try (${status(e)})`);
    add('propsLimit', null, `could not try (${status(e)})`);
  }

  // 7: search delay.
  try {
    const key = `probe${Date.now().toString(36)}`;
    const probe = await folder('probe', tempId, { probe: key });
    const t0 = Date.now();
    const seen = { tag: -1, parent: -1 };
    while ((seen.tag < 0 || seen.parent < 0) && Date.now() - t0 < 10_000) {
      if (seen.tag < 0 && (await core.listAll({ probe: key }, 'id', { size: 10 })).some((f) => f.id === probe.id)) seen.tag = Date.now() - t0;
      if (seen.parent < 0 && (await core.children(tempId, 'id')).some((f) => f.id === probe.id)) seen.parent = Date.now() - t0;
      if (seen.tag < 0 || seen.parent < 0) await sleep(400);
    }
    const word = (ms: number) => (ms < 0 ? 'not within 10 s (10000 ms)' : ms < 300 ? `at once (${ms} ms)` : `after about ${Math.round(ms / 100) / 10} s (${ms} ms)`);
    add('searchDelay', seen.tag >= 0 && seen.parent >= 0, `a search by tag sees it ${word(seen.tag)}; a folder listing ${word(seen.parent)}`);
  } catch (e) {
    add('searchDelay', null, `could not try (${status(e)})`);
  }

  // 8: ordering.
  try {
    const order = `order${Date.now().toString(36)}`;
    const made: DriveItem[] = [];
    for (const n of ['first', 'second', 'third']) made.push(await folder(n, tempId, { order }));
    let list: DriveItem[] = [];
    for (let i = 0; i < 12 && list.length < 3; i++) {
      list = await core.listAll({ order }, 'id,name,createdTime', { size: 10 });
      if (list.length < 3) await sleep(500);
    }
    const names = list.map((f) => f.name).join(',');
    const ok = names === 'first,second,third' && list.every((f) => typeof f.createdTime === 'string');
    add('orderByCreated', ok, ok ? 'oldest first, createdTime given' : `order was ${names || 'not returned'}${list.every((f) => typeof f.createdTime === 'string') ? '' : '; createdTime missing'}`);
  } catch (e) {
    add('orderByCreated', null, `could not try (${status(e)})`);
  }
}

/** The plain-text report the dentist can copy and send. */
export function selfCheckText(r: SelfCheckReport): string {
  const mark = (ok: boolean | null) => (ok === null ? '[not tried]' : ok ? '[ok]' : '[different]');
  return [
    'CaseCapture - Google Drive check',
    `App version: ${r.appVersion}`,
    `Time: ${r.at}`,
    '',
    ...r.lines.map((l) => `${mark(l.ok)} ${l.id}: ${l.detail}\n    (${l.what})`),
    '',
    r.stopped ? `Stopped: ${r.stopped}` : 'Finished.',
    r.cleanedUp ? 'The temporary folder was deleted.' : `The temporary folder could not be deleted: ${r.leftover ?? ''}`,
  ].join('\n');
}
