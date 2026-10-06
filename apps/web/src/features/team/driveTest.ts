import { DRIVE_API, DRIVE_UPLOAD, FOLDER_MIME, multipart } from '@/features/drive/driveCore';
import type { DriveCaller, DriveReply } from './driveCall';

/**
 * The six steps of the Google sharing test, one function each. Each takes the caller (the real Drive helper, or a fake in tests) and answers
 * with a pass / fail / skipped line per Drive call, with the raw HTTP status and Google's reason. Nothing runs by itself: the screen calls one
 * step when its button is tapped. The question the test answers: can a folder our app made in one Google account be read, and written to,
 * by another account that only has the link, using the narrow `drive.file` permission?
 */

export type Outcome = 'pass' | 'fail' | 'skipped';

export interface Line {
  /** Which call (a key the screen words). */
  call: string;
  status: number;
  ok: boolean;
  reason: string | null;
}

export interface StepResult {
  outcome: Outcome;
  lines: Line[];
  /** What the step found out, for the next steps (never a token). */
  data?: { folderId?: string; journalId?: string; fileId?: string; permissionId?: string; role?: string };
  /** A short key explaining a skip or a special failure. */
  note?: 'needsApiKey' | 'noFolder' | 'noCaseFile' | 'noJournalFolder';
}

/** A Drive id: letters, digits, `-` and `_`. Anything else is never put in an address. */
export const isDriveId = (s: string): boolean => /^[A-Za-z0-9_-]{10,}$/.test(s);

/** The app has no API key (a key would let a request with NO sign-in read a link-shared folder), so the public read is skipped. */
export const PUBLIC_API_KEY: string | null = null;

const line = (call: string, r: DriveReply): Line => ({ call, status: r.status, ok: r.ok, reason: r.reason });
const idOf = (r: DriveReply): string | undefined => {
  const id = (r.json as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : undefined;
};
const result = (lines: Line[], data?: StepResult['data'], note?: StepResult['note']): StepResult => ({
  outcome: lines.length > 0 && lines.every((l) => l.ok) ? 'pass' : 'fail',
  lines,
  ...(data ? { data } : {}),
  ...(note ? { note } : {}),
});
/** The calls all answered, but what came back is not what the test needs: a failure with a reason of its own. */
const failed = (lines: Line[], note: NonNullable<StepResult['note']>): StepResult => ({ outcome: 'fail', lines, note });
const skipped = (note: NonNullable<StepResult['note']>): StepResult => ({ outcome: 'skipped', lines: [], note });
const enc = encodeURIComponent;
const children = (id: string, extra = '') => `${DRIVE_API}/files?q=${enc(`'${id}' in parents and trashed = false${extra}`)}&fields=${enc('files(id,name,mimeType)')}`;

export const testFolderName = (date: Date): string => `CaseCapture team test ${date.toISOString().slice(0, 10)}`;

/** Step 1: the folder, its `journal/` subfolder and a small `case.json`, in the connected account's Drive. */
export async function createTestFolder(c: DriveCaller, date: Date = new Date()): Promise<StepResult> {
  const lines: Line[] = [];
  const folder = await c.call({ method: 'POST', url: `${DRIVE_API}/files?fields=id`, json: { name: testFolderName(date), mimeType: FOLDER_MIME } });
  lines.push(line('folder', folder));
  const folderId = idOf(folder);
  if (!folder.ok || !folderId) return result(lines);
  const journal = await c.call({ method: 'POST', url: `${DRIVE_API}/files?fields=id`, json: { name: 'journal', mimeType: FOLDER_MIME, parents: [folderId] } });
  lines.push(line('journal', journal));
  const journalId = idOf(journal);
  if (!journal.ok) return result(lines, { folderId });
  const up = multipart({ name: 'case.json', parents: [folderId] }, '{"test":true}', 'application/json');
  const file = await c.call({ method: 'POST', url: `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, upload: up });
  lines.push(line('caseFile', file));
  const fileId = idOf(file);
  return result(lines, { folderId, ...(journalId ? { journalId } : {}), ...(fileId ? { fileId } : {}) });
}

/** Step 2: "anyone with the link" on the folder, as a reader. */
export async function shareAsReader(c: DriveCaller, folderId: string): Promise<StepResult> {
  if (!isDriveId(folderId)) return skipped('noFolder');
  const r = await c.call({ method: 'POST', url: `${DRIVE_API}/files/${enc(folderId)}/permissions?fields=${enc('id,role,type')}`, json: { type: 'anyone', role: 'reader' } });
  const j = r.json as { id?: unknown; role?: unknown } | null;
  return result([line('permission', r)], { folderId, ...(typeof j?.id === 'string' ? { permissionId: j.id } : {}), ...(typeof j?.role === 'string' ? { role: j.role } : {}) });
}

/** Step 3 (run with the OTHER account's sign-in): open the folder, list what is in it, and download `case.json`. */
export async function readAsOtherAccount(c: DriveCaller, folderId: string): Promise<StepResult> {
  if (!isDriveId(folderId)) return skipped('noFolder');
  const lines: Line[] = [];
  const get = await c.call({ method: 'GET', url: `${DRIVE_API}/files/${enc(folderId)}?fields=${enc('id,name,mimeType')}` });
  lines.push(line('get', get));
  if (!get.ok) return result(lines);
  const list = await c.call({ method: 'GET', url: children(folderId) });
  lines.push(line('list', list));
  if (!list.ok) return result(lines);
  const files = (list.json as { files?: { id?: unknown; name?: unknown }[] } | null)?.files ?? [];
  const caseFile = files.find((f) => f.name === 'case.json' && typeof f.id === 'string');
  if (!caseFile) return failed(lines, 'noCaseFile');
  const down = await c.call({ method: 'GET', url: `${DRIVE_API}/files/${enc(caseFile.id as string)}?alt=media` });
  // The file must come back as what was written: a pass needs the content, not just a 200.
  const intact = (down.json as { test?: unknown } | null)?.test === true;
  lines.push(down.ok && !intact ? { ...line('download', down), ok: false, reason: 'unexpectedContent' } : line('download', down));
  return result(lines);
}

/** Step 4: the same reads with NO sign-in at all. Only possible with an API key, and the app has none. */
export async function readWithoutSignIn(c: DriveCaller, folderId: string, apiKey: string | null = PUBLIC_API_KEY): Promise<StepResult> {
  if (!apiKey) return skipped('needsApiKey');
  if (!isDriveId(folderId)) return skipped('noFolder');
  const r = await c.call({ method: 'GET', url: `${DRIVE_API}/files/${enc(folderId)}?fields=${enc('id,name')}&key=${enc(apiKey)}`, auth: false });
  return result([line('get', r)]);
}

/** Step 5, first account: change the link's permission to editor. */
export async function makeEditable(c: DriveCaller, folderId: string, permissionId: string): Promise<StepResult> {
  if (!isDriveId(folderId) || !isDriveId(permissionId)) return skipped('noFolder');
  const r = await c.call({ method: 'PATCH', url: `${DRIVE_API}/files/${enc(folderId)}/permissions/${enc(permissionId)}?fields=${enc('id,role')}`, json: { role: 'writer' } });
  const role = (r.json as { role?: unknown } | null)?.role;
  return result([line('permission', r)], { folderId, permissionId, ...(typeof role === 'string' ? { role } : {}) });
}

/** Step 5, second account: put `journal/<userId>.jsonl` into the shared folder. */
export async function writeAsOtherAccount(c: DriveCaller, folderId: string, userId: string): Promise<StepResult> {
  if (!isDriveId(folderId)) return skipped('noFolder');
  const lines: Line[] = [];
  const find = await c.call({ method: 'GET', url: children(folderId, ` and name = 'journal' and mimeType = '${FOLDER_MIME}'`) });
  lines.push(line('findJournal', find));
  if (!find.ok) return result(lines);
  const journal = (find.json as { files?: { id?: unknown }[] } | null)?.files?.find((f) => typeof f.id === 'string');
  if (!journal) return failed(lines, 'noJournalFolder');
  const safe = userId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'user';
  const up = multipart({ name: `${safe}.jsonl`, parents: [journal.id as string] }, '{"test":true}\n', 'application/x-ndjson');
  lines.push(line('write', await c.call({ method: 'POST', url: `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, upload: up })));
  return result(lines);
}

/** Step 6: take the link permission away and move the test folder to the Drive bin (first account). */
export async function cleanUp(c: DriveCaller, folderId: string, permissionId?: string): Promise<StepResult> {
  if (!isDriveId(folderId)) return skipped('noFolder');
  const lines: Line[] = [];
  if (permissionId && isDriveId(permissionId)) lines.push(line('unshare', await c.call({ method: 'DELETE', url: `${DRIVE_API}/files/${enc(folderId)}/permissions/${enc(permissionId)}` })));
  lines.push(line('trash', await c.call({ method: 'PATCH', url: `${DRIVE_API}/files/${enc(folderId)}?fields=id`, json: { trashed: true } })));
  return result(lines);
}
