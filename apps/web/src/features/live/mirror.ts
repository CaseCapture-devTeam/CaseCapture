import { LIVE_MIRROR_ASSEMBLE_MS, LIVE_MIRROR_MAX_BOX_CHARS, LIVE_MIRROR_MAX_CHUNKS, TEAM_BOX_CHARS, liveMirrorSchema, type LiveMirror } from '@casecapture/shared';
import { isSample } from '@/features/sample/flag';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { MIRROR_CONFIRM_GRACE_MS, demoteUnconfirmed, noteMirrorSent } from '@/features/drive/mirrorBook';
import type { MirrorResult } from '@/features/drive/restore';
import { caseBackupFile, parseCaseBackup, type CaseBackupFile } from '@/features/drive/serialize';
import { decryptBytes, encryptBytes, fromBase64Url, importKey, toBase64Url } from '@/features/share/crypto';
import { db as appDb, type CaseCaptureDB } from '@/storage/db';
import { photosOfCase } from '@/storage/photoSync';
import { setEditorSaveListener } from './afterSave';

/**
 * THE INSTANT MIRROR, device side (the contract and the promise are in packages/shared/src/live.ts; the relay is the account object, apps/api/src/live/accountLine.ts).
 *
 * WHAT IT IS. Right after the dentist's own edit of a case is saved on this device, the other devices of the account can have it a moment later through the live line,
 * instead of after Google Drive's round trip. What goes out is the case file exactly as `serialize.ts` would write it to Drive (`caseBackupFile`: the case and the DETAILS
 * of its pictures, never a picture), compressed, and LOCKED here with the account's key. The server relays the locked text to this account's other open lines and can
 * neither read nor keep it. Google Drive stays the store: this device uploads the same version as always.
 *
 * THE LOCK. A fresh random key (32 bytes) locks the text with AES-GCM (the app's own "CCS1" frame, `share/crypto.ts`); that key is locked for the account with
 * `boxOf` (RSA-OAEP with the account's public key, `team/accountBox.ts`), and only a device that holds the account's private half (`openBoxText`) can open it. The text sent is
 * `<342 characters: the locked key><the locked case file>`, base64url, split into at most four messages when it is long. A device without the account key sends nothing
 * and ignores what it gets. A wrong key (another lock, a damaged text) opens nothing.
 *
 * LINEAGE. The locked file carries one more number than a Drive case file: `mirrorBase`, the newest Drive version the sending device had matched when it saved (its
 * `driveSyncedAt`: the versions it has SEEN). A device that holds a version newer than that, which the sender did not itself send, has something the sender had not seen:
 * the copy is then a concurrent edit and is merged in, never a plain replacement (see `mirrorDecision` in drive/restore.ts), so an edit made on another device a moment
 * earlier is not lost to a copy that never knew it. The sender also remembers which version it sent (`noteMirrorSent`): if it later merges another device's work into that very
 * version in place, the merge becomes a new version, so a device that holds the mirrored one is never left with an old copy of the same age.
 *
 * SENDING. Only after a save made by the dentist's own editor action (`afterSave.ts`: the editor's `flush`), never after a save made by a restore from Drive, by the
 * mirror itself or by a service: so what this device RECEIVED is never sent on, and two devices cannot echo each other. At most one mirror per case per 400 ms (always the
 * latest state), nothing is queued when the line is closed (Drive carries it), and a case that does not fit four messages is not mirrored.
 *
 * RECEIVING. A message from another device is put together (chunks, 10 s), opened, and read with the SAME tolerant parser as a Drive case file (`parseCaseBackup`). It is
 * handed to the engine (`applyMirror` -> `runMirrorRestore`), which judges and merges it with the code that handles a case file read from Drive, with the same open-case
 * rules. It never carries or touches pictures: a copy that lists other pictures than this device has is not applied and Drive is asked to bring the case.
 *
 * PRIVACY. Nothing here writes anything readable to the server: the frames hold the locked text, the anonymous case code, a time and a random device id. Nothing is logged.
 * Every function that the line or the editor calls is guarded and never throws.
 */

/** At most one mirror per case this often. */
export const MIRROR_GAP_MS = 400;
/** A device sends at most this many mirror messages a minute (the server's own cap is higher; this keeps a busy session well inside it). */
export const MIRROR_SEND_PER_MINUTE = 90;
export const MIRROR_SEND_BURST = 15;
/** Partial sets of chunks kept at the same time. */
const MAX_PARTIAL_SETS = 8;
/** After the line first opens, versions that came in earlier and were never confirmed are looked at after this long (the first look at Drive has run by then). */
export const MIRROR_DEMOTE_AFTER_START_MS = 60_000;
/** A copy that needs Drive's pictures asks for the look this long after it arrived (the sending device has usually put its files into Drive by then). */
export const MIRROR_DRIVE_LOOK_DELAY_MS = 3_000;
/** ...and asks again for the same case no sooner than this (a sender that keeps editing a case whose pictures this device lacks must not make a look every few seconds). */
export const MIRROR_DRIVE_LOOK_COOLDOWN_MS = 30_000;

/* ------------------------------ what the screens show ------------------------------ */

/**
 * 'yes' = this device holds the private half of the account's CURRENT lock (the one the server shows); 'no' = it holds no account key at all; 'old' = it holds a key, but the
 * account's lock has been changed since (a changed password makes a new lock), so it cannot open what the other devices lock; 'unknown' = not checked yet, or the server could not be asked.
 */
export type MirrorKeyState = 'unknown' | 'yes' | 'no' | 'old';

/** Why a mirrored change was NOT written (or not sent). */
export type MirrorSkip = 'cannotOpen' | 'noKey' | 'alreadyHad' | 'notHere' | 'noDrive' | 'tooBig' | 'rateCap' | 'keptForEditor' | 'needsDrive' | 'unusable';
export const MIRROR_SKIPS: readonly MirrorSkip[] = ['cannotOpen', 'noKey', 'alreadyHad', 'notHere', 'noDrive', 'tooBig', 'rateCap', 'keptForEditor', 'needsDrive', 'unusable'];

/** Counters since the app opened. Counts, reasons and times only: never a case, a code or a name. */
export interface MirrorStats {
  sent: { count: number; lastAt: number | null };
  received: number;
  written: { count: number; lastAt: number | null; lastDelayMs: number | null };
  skipped: Record<MirrorSkip, number>;
}
export const initialStats = (): MirrorStats => ({
  sent: { count: 0, lastAt: null },
  received: 0,
  written: { count: 0, lastAt: null, lastDelayMs: null },
  skipped: { cannotOpen: 0, noKey: 0, alreadyHad: 0, notHere: 0, noDrive: 0, tooBig: 0, rateCap: 0, keptForEditor: 0, needsDrive: 0, unusable: 0 },
});

export interface MirrorStore {
  /** Does this device hold the account's CURRENT key (read when the line opens, and after a change could not be opened)? */
  key: MirrorKeyState;
  /** What happened to mirrored changes since the app opened. */
  stats: MirrorStats;
  /** The last mirrored change that came in and was written here: how long after it was saved on the other device (about; the two clocks may differ), and when. */
  lastArrival: { afterMs: number; at: number } | null;
  /** The live line is open. */
  lineOpen: boolean;
  /** The server's hello said it relays the mirror (an older server does not: nothing is sent to it). */
  serverMirror: boolean;
  /** Google Drive is connected on this device (the store the mirror leans on). */
  driveReady: boolean;
}
export const initialMirror = (): MirrorStore => ({ key: 'unknown', stats: initialStats(), lastArrival: null, lineOpen: false, serverMirror: false, driveReady: false });
export type MirrorStoreHook = UseBoundStore<StoreApi<MirrorStore>>;
export const createMirrorStore = (): MirrorStoreHook => create<MirrorStore>(() => initialMirror());
export const useMirror: MirrorStoreHook = createMirrorStore();

/** The state line of "Sync details": on, or why it is off. */
export type MirrorState = 'on' | 'noKey' | 'keyOld' | 'keyUnknown' | 'lineClosed' | 'oldServer' | 'noDrive';
export function mirrorStateOf(lineState: string, m: Pick<MirrorStore, 'key' | 'serverMirror' | 'driveReady'>): MirrorState {
  if (lineState !== 'open') return 'lineClosed';
  if (!m.serverMirror) return 'oldServer';
  if (m.key === 'no') return 'noKey';
  if (m.key === 'old') return 'keyOld';
  if (!m.driveReady) return 'noDrive';
  // (Not "on" until the server has said this device's key is the account's current one: a key that cannot be compared is not a working mirror.)
  if (m.key === 'unknown') return 'keyUnknown';
  return 'on';
}

/* ------------------------------ bytes ------------------------------ */

const hasStreams = (): boolean => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
const enc = new TextEncoder();
const dec = new TextDecoder();
const PLAIN = 0;
const GZIP = 1;

async function runThrough(stream: CompressionStream | DecompressionStream, bytes: Uint8Array): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const written = writer.write(bytes as BufferSource).then(() => writer.close());
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as Uint8Array);
    size += (value as Uint8Array).length;
  }
  await written;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The text as bytes with a one-byte mark in front: 1 = gzip (when the browser can), 0 = plain. */
async function pack(text: string): Promise<Uint8Array> {
  const raw = enc.encode(text);
  let body: Uint8Array = raw;
  let mark = PLAIN;
  if (hasStreams()) {
    try {
      const zipped = await runThrough(new CompressionStream('gzip'), raw);
      if (zipped.length < raw.length) {
        body = zipped;
        mark = GZIP;
      }
    } catch {
      /* sent plain */
    }
  }
  const out = new Uint8Array(body.length + 1);
  out[0] = mark;
  out.set(body, 1);
  return out;
}

async function unpack(bytes: Uint8Array): Promise<string> {
  const mark = bytes[0];
  const body = bytes.subarray(1);
  if (mark === PLAIN) return dec.decode(body);
  if (mark === GZIP && hasStreams()) return dec.decode(await runThrough(new DecompressionStream('gzip'), body));
  throw new Error('mirror_format');
}

export const randomText = (bytes: number): string => toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));

/**
 * Lock a text the way the mirror does (and change notes after it): a fresh random key locks the (compressed) text, the key is locked for the account. The text sent is
 * `<342 characters: the locked key><the locked text>`, base64url. Null when this device has no account key.
 */
export async function lockWith(lock: (keyText: string) => Promise<string | null>, text: string): Promise<string | null> {
  const keyText = randomText(32);
  const frame = await encryptBytes(await pack(text), await importKey(keyText));
  const rsa = await lock(keyText);
  if (!rsa || rsa.length !== TEAM_BOX_CHARS) return null;
  return rsa + toBase64Url(frame);
}

/** The text a locked box holds, or a reason it cannot be opened ('unusable' = not a box; 'cannotOpen' = a key this device does not hold; 'noKey' = no account key here). */
export async function openWith(unlock: (box: string) => Promise<string | null>, hasKey: () => Promise<boolean>, box: string): Promise<{ text: string } | { failed: 'cannotOpen' | 'noKey' | 'unusable' }> {
  if (box.length <= TEAM_BOX_CHARS + 40) return { failed: 'unusable' };
  const keyText = await unlock(box.slice(0, TEAM_BOX_CHARS));
  if (!keyText) return { failed: (await hasKey()) ? 'cannotOpen' : 'noKey' };
  const bytes = await decryptBytes(fromBase64Url(box.slice(TEAM_BOX_CHARS)), await importKey(keyText));
  return { text: await unpack(bytes) };
}

/* ------------------------------ the mirror of one device ------------------------------ */

export interface MirrorDeps {
  /** The device's database (the open one). */
  getDb(): CaseCaptureDB;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
  /** This device's random id (the Drive notice's `from`); null when it cannot be read. */
  deviceId(): Promise<string | null>;
  /** Lock a key text (43 characters) for the account: the 342-character box, or null when this device has no account key. */
  lock(keyText: string): Promise<string | null>;
  /** The key text a box holds, or null (no account key here, a box for another lock, damaged). */
  unlock(box: string): Promise<string | null>;
  /** Does this device hold an account key? */
  hasKey(): Promise<boolean>;
  /** Is this device's account key the account's CURRENT lock (asked of the server)? 'unreachable' = could not be asked. */
  keyMatch?(): Promise<'same' | 'different' | 'unreachable'>;
  /** Put a text frame on the open line; false when there is no open line. */
  sendFrame(frame: string): boolean;
  /** Hand a received copy to the Drive engine (null when Drive is not connected here). */
  apply: ((file: CaseBackupFile, concurrent: boolean) => Promise<{ result: MirrorResult; savedAt: number | null }>) | null;
  /** Ask for a look at Drive for these cases (the engine's targeted look). */
  askDrive(cases: { code: string; at: number }[]): void;
  /**
   * Hand back to the upload the mirrored versions Drive never showed (see drive/mirrorBook.ts). Called a few minutes after a mirrored copy was written, and once a minute
   * after the line first opens (a session that started with such a version waiting). Optional: without it nothing is handed back.
   */
  demote?(): Promise<unknown>;
  /** Characters of the locked text per message (tests make it small). */
  chunkChars?: number;
  store?: MirrorStoreHook;
}

interface PartialSet {
  total: number;
  code: string;
  at: number;
  parts: (string | undefined)[];
  got: number;
  timer: unknown;
}

export interface Mirror {
  /** The dentist's own editor saved this case. */
  afterSave(caseId: string): void;
  /** A mirror message from another device. */
  receive(msg: LiveMirror): Promise<void>;
  /** The line opened (`serverMirror`: the hello said the server relays it) or closed. */
  setLine(open: boolean, serverMirror: boolean): void;
  /** Re-read whether this device holds the account's current key (`force`: ask the server again even if it was asked since the line opened). */
  refreshKey(force?: boolean): Promise<void>;
  /** Everything in flight is dropped (sign-out, tests). */
  reset(): void;
  /** Resolves when no send is being built and no received copy is being handled (tests wait on this). */
  idle(): Promise<void>;
}

export function createMirror(deps: MirrorDeps): Mirror {
  const store = deps.store ?? useMirror;
  const chunkChars = Math.max(1, Math.min(LIVE_MIRROR_MAX_BOX_CHARS, deps.chunkChars ?? LIVE_MIRROR_MAX_BOX_CHARS));
  let lineOpen = false;
  let serverMirror = false;
  let epoch = 0;
  const lastSentAt = new Map<string, number>();
  const planned = new Map<string, unknown>();
  /** Per case: the version this device last applied from a mirror, and which device sent it (its edit is not a surprise to that device). */
  const applied = new Map<string, { from: string; at: number }>();
  const building = new Set<string>();
  const again = new Set<string>();
  const partials = new Map<string, PartialSet>();
  const askLater = new Map<string, { at: number; timer: unknown }>();
  const askedAt = new Map<string, number>();
  let tokens = MIRROR_SEND_BURST;
  let tokensAt = deps.now();
  let chain: Promise<void> = Promise.resolve();
  const working = new Set<Promise<void>>();
  let demoteTimer: unknown = null;
  let demoteArmedForSession = false;

  const publish = (patch: Partial<MirrorStore>): void => store.setState(patch);
  /** One counter goes up (counts only; see MirrorStats). */
  const skip = (why: MirrorSkip): void => {
    const stats = store.getState().stats;
    publish({ stats: { ...stats, skipped: { ...stats.skipped, [why]: stats.skipped[why] + 1 } } });
  };
  const count = (patch: (s: MirrorStats) => MirrorStats): void => publish({ stats: patch(store.getState().stats) });
  /** The server was asked about this device's key since the line opened (it is asked at most once per opening, and again after a change could not be opened). */
  let keyAsked = false;
  let keyAskedAt = Number.NEGATIVE_INFINITY;
  let keyInFlight: Promise<void> | null = null;

  function takeToken(): boolean {
    const now = deps.now();
    tokens = Math.min(MIRROR_SEND_BURST, tokens + (Math.max(0, now - tokensAt) * MIRROR_SEND_PER_MINUTE) / 60_000);
    tokensAt = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  }

  /* ---- sending ---- */

  const lockText = (text: string): Promise<string | null> => lockWith(deps.lock, text);

  async function sendNow(caseId: string): Promise<void> {
    const mine = epoch;
    lastSentAt.set(caseId, deps.now());
    building.add(caseId);
    try {
      if (!lineOpen || !serverMirror || !deps.apply) return;
      const database = deps.getDb();
      const row = await database.cases.get(caseId);
      // The made-up sample case stays on this device: it is never put on the live line (features/sample).
      if (!row?.syncId || isSample(row)) return;
      const from = await deps.deviceId();
      if (!from) return;
      const photos = await photosOfCase(database, caseId);
      // The very file Drive gets (no picture bytes: only the pictures' details), as one text.
      const json = JSON.stringify({ ...caseBackupFile(row, photos, deps.now()), mirrorBase: row.driveSyncedAt ?? 0 });
      const box = await lockText(json);
      if (!box) {
        skip('noKey');
        publish({ key: 'no' });
        return;
      }
      const total = Math.ceil(box.length / chunkChars);
      if (total > LIVE_MIRROR_MAX_CHUNKS) {
        skip('tooBig'); // too big: Drive carries it
        return;
      }
      if (mine !== epoch || !lineOpen) return;
      const id = total > 1 ? randomText(9) : undefined;
      for (let i = 0; i < total; i++) {
        const message = { type: 'mirror', box: box.slice(i * chunkChars, (i + 1) * chunkChars), code: row.syncId, at: row.updatedAt, from, ...(id ? { n: [i, total], id } : {}) };
        if (!liveMirrorSchema.safeParse(message).success) return;
        if (!takeToken()) {
          skip('rateCap'); // over our own cap: dropped (Drive carries it)
          return;
        }
        if (!deps.sendFrame(JSON.stringify(message))) return;
      }
      // This version is out there now (see LINEAGE above).
      count((st) => ({ ...st, sent: { count: st.sent.count + 1, lastAt: deps.now() } }));
      await noteMirrorSent(database, caseId, row.updatedAt);
    } catch {
      /* the mirror is a convenience: Drive carries the change anyway */
    } finally {
      building.delete(caseId);
      if (again.delete(caseId)) plan(caseId);
    }
  }

  function plan(caseId: string): void {
    if (planned.has(caseId)) return; // the send that is planned reads the latest state when it runs
    if (building.has(caseId)) {
      again.add(caseId);
      return;
    }
    const wait = Math.max(0, (lastSentAt.get(caseId) ?? Number.NEGATIVE_INFINITY) + MIRROR_GAP_MS - deps.now());
    planned.set(
      caseId,
      deps.setTimer(() => {
        planned.delete(caseId);
        const run = sendNow(caseId);
        working.add(run);
        void run.finally(() => working.delete(run));
      }, wait),
    );
  }

  function afterSave(caseId: string): void {
    try {
      // No open line (or an older server, or no Drive here): nothing is queued. Drive carries the change.
      if (!lineOpen || !serverMirror || !deps.apply) return;
      plan(caseId);
    } catch {
      /* never in the way of a save */
    }
  }

  /* ---- receiving ---- */

  /** The locked text of a message, or null while parts are missing (or the message does not hold together). */
  function collect(msg: LiveMirror): string | null {
    if (!msg.n || !msg.id) return msg.box;
    const [index, total] = msg.n;
    const key = `${msg.from}:${msg.id}`;
    let set = partials.get(key);
    if (!set) {
      if (partials.size >= MAX_PARTIAL_SETS) {
        const oldest = partials.keys().next().value;
        if (oldest !== undefined) dropPartial(oldest);
      }
      set = {
        total,
        code: msg.code,
        at: msg.at,
        parts: new Array<string | undefined>(total).fill(undefined),
        got: 0,
        timer: deps.setTimer(() => dropPartial(key), LIVE_MIRROR_ASSEMBLE_MS),
      };
      partials.set(key, set);
    }
    // Parts that do not belong together (another total, case or version, a part twice with other text) end the set: nothing from it is used.
    if (set.total !== total || set.code !== msg.code || set.at !== msg.at || (set.parts[index] !== undefined && set.parts[index] !== msg.box)) {
      dropPartial(key);
      return null;
    }
    if (set.parts[index] === undefined) {
      set.parts[index] = msg.box;
      set.got++;
    }
    if (set.got < set.total) return null;
    dropPartial(key);
    return set.parts.join('');
  }

  function dropPartial(key: string): void {
    const set = partials.get(key);
    if (!set) return;
    deps.clearTimer(set.timer);
    partials.delete(key);
  }

  /** (Re)arm the check of versions Drive never confirmed: once, `ms` from now. */
  function scheduleDemote(ms: number): void {
    if (!deps.demote) return;
    if (demoteTimer !== null) deps.clearTimer(demoteTimer);
    demoteTimer = deps.setTimer(() => {
      demoteTimer = null;
      void Promise.resolve(deps.demote?.()).catch(() => undefined);
    }, ms);
  }

  /** Ask Drive for this case a little later (once, with the newest version asked for). */
  function askDriveSoon(code: string, at: number): void {
    const have = askLater.get(code);
    if (have) {
      have.at = Math.max(have.at, at);
      return;
    }
    // (Asked a moment ago: the Drive notice of the sending device brings the rest.)
    const last = askedAt.get(code);
    if (last !== undefined && deps.now() - last < MIRROR_DRIVE_LOOK_COOLDOWN_MS) return;
    const entry = {
      at,
      timer: deps.setTimer(() => {
        askLater.delete(code);
        askedAt.set(code, deps.now());
        try {
          deps.askDrive([{ code, at: entry.at }]);
        } catch {
          /* the next look at Drive finds it */
        }
      }, MIRROR_DRIVE_LOOK_DELAY_MS),
    };
    askLater.set(code, entry);
  }

  async function open(box: string): Promise<{ file: CaseBackupFile; base: number } | { failed: 'cannotOpen' | 'noKey' | 'unusable' }> {
    if (box.length <= TEAM_BOX_CHARS + 40) return { failed: 'unusable' };
    const keyText = await deps.unlock(box.slice(0, TEAM_BOX_CHARS));
    if (!keyText) return { failed: (await deps.hasKey()) ? 'cannotOpen' : 'noKey' };
    const bytes = await decryptBytes(fromBase64Url(box.slice(TEAM_BOX_CHARS)), await importKey(keyText));
    const raw = JSON.parse(await unpack(bytes)) as Record<string, unknown>;
    // The one number that is not in a Drive case file (read, then taken off, so what is handed on is a plain case file). Missing or damaged: 0 = "the sender had seen
    // nothing", which makes any version held here a concurrent edit (the careful side).
    const base = typeof raw.mirrorBase === 'number' && Number.isFinite(raw.mirrorBase) && raw.mirrorBase >= 0 ? raw.mirrorBase : 0;
    delete raw.mirrorBase;
    const parsed = parseCaseBackup(raw);
    return parsed.ok ? { file: parsed.file, base } : { failed: 'unusable' };
  }

  async function handle(msg: LiveMirror, box: string): Promise<void> {
    const apply = deps.apply;
    if (!apply) {
      skip('noDrive'); // Drive is not connected here: the copy would have nothing to stand on
      return;
    }
    // Cheap first: a case this device does not have, or already has in this version or a newer one, needs no opening at all.
    const local = await deps.getDb().cases.where('syncId').equals(msg.code).first();
    if (!local) {
      skip('notHere');
      return;
    }
    if (local.updatedAt >= msg.at) {
      skip('alreadyHad');
      return;
    }
    let opened: Awaited<ReturnType<typeof open>>;
    try {
      opened = await open(box);
    } catch {
      opened = { failed: 'unusable' };
    }
    if ('failed' in opened) {
      skip(opened.failed);
      // A change that cannot be opened is the moment to ask whether this device's key is still the account's (once; the answer is on the screen).
      if (opened.failed === 'cannotOpen') void refreshKey(true);
      return;
    }
    const { file, base } = opened;
    // What was opened must be the case and the version the plain envelope named.
    if (file.case.syncId !== msg.code || file.case.updatedAt !== msg.at) {
      skip('unusable');
      return;
    }
    // Concurrent: this device holds a version the sender had not seen (newer than the Drive version it matched) and did not itself send.
    const mine = applied.get(local.id);
    const concurrent = local.updatedAt > base && !(mine && mine.from === msg.from && mine.at === local.updatedAt);
    const { result } = await apply(file, concurrent);
    if (result === 'applied') {
      if ((await deps.getDb().cases.get(local.id))?.updatedAt === msg.at) applied.set(local.id, { from: msg.from, at: msg.at });
      const at = deps.now();
      const afterMs = Math.max(0, at - msg.at);
      count((st) => ({ ...st, written: { count: st.written.count + 1, lastAt: at, lastDelayMs: afterMs } }));
      publish({ lastArrival: { afterMs, at } });
      // Drive is trusted to show this version soon (the sending device uploads it); if it never does, it is handed back to this device's own upload.
      scheduleDemote(MIRROR_CONFIRM_GRACE_MS + 5_000);
    } else if (result === 'needs_drive') {
      skip('needsDrive');
      askDriveSoon(msg.code, msg.at);
    } else if (result === 'held') skip('keptForEditor');
    else skip('noDrive');
  }

  function receive(msg: LiveMirror): Promise<void> {
    try {
      const box = collect(msg);
      if (box === null) return Promise.resolve();
      count((st) => ({ ...st, received: st.received + 1 }));
      // One at a time, in the order they arrived: two copies of the same case never run over each other.
      const next = chain.then(() => handle(msg, box)).catch(() => undefined);
      chain = next;
      return next;
    } catch {
      return Promise.resolve();
    }
  }

  async function refreshKey(force = false): Promise<void> {
    try {
      if (!(await deps.hasKey())) {
        publish({ key: 'no' });
        return;
      }
      // Holding SOME account key is not enough: a change opens only with the private half of the lock its sender used, which is the account's CURRENT lock. That is asked of the
      // server (what the account's public key is now) at most once per opening of the line, and again after a change could not be opened (not more often than every 30 s).
      if (keyInFlight) return keyInFlight;
      if (keyAsked && !force) return;
      if (force && deps.now() - keyAskedAt < 30_000) return;
      keyAsked = true;
      keyAskedAt = deps.now();
      keyInFlight = (async () => {
        const answer = await (deps.keyMatch?.() ?? Promise.resolve('same' as const)).catch((): 'unreachable' => 'unreachable');
        publish({ key: answer === 'same' ? 'yes' : answer === 'different' ? 'old' : 'unknown' });
        // (Could not ask: the next opening of the line, or the next change that cannot be opened, asks again.)
        if (answer === 'unreachable') keyAsked = false;
      })().finally(() => {
        keyInFlight = null;
      });
      return keyInFlight;
    } catch {
      /* stays as it was */
    }
  }

  return {
    afterSave,
    receive,
    setLine(open, server) {
      lineOpen = open;
      serverMirror = open && server;
      publish({ lineOpen: open, serverMirror });
      if (open) keyAsked = false;
      if (!open) {
        epoch++;
        for (const timer of planned.values()) deps.clearTimer(timer);
        planned.clear();
        again.clear();
      } else {
        void refreshKey();
        if (!demoteArmedForSession) {
          demoteArmedForSession = true;
          scheduleDemote(MIRROR_DEMOTE_AFTER_START_MS);
        }
      }
    },
    refreshKey,
    async idle() {
      for (let i = 0; i < 20; i++) {
        const before = [...working];
        await Promise.all([...before, chain]);
        if (working.size === 0) return;
      }
    },
    reset() {
      epoch++;
      lineOpen = serverMirror = false;
      for (const timer of planned.values()) deps.clearTimer(timer);
      planned.clear();
      again.clear();
      building.clear();
      lastSentAt.clear();
      applied.clear();
      askedAt.clear();
      for (const key of [...partials.keys()]) dropPartial(key);
      for (const { timer } of askLater.values()) deps.clearTimer(timer);
      askLater.clear();
      if (demoteTimer !== null) deps.clearTimer(demoteTimer);
      demoteTimer = null;
      demoteArmedForSession = false;
      chain = Promise.resolve();
      // (Whether Drive is connected is the engine's to say; it is not cleared here.)
      keyAsked = false;
      keyAskedAt = Number.NEGATIVE_INFINITY;
      keyInFlight = null;
      store.setState({ key: 'unknown', stats: initialStats(), lastArrival: null, lineOpen: false, serverMirror: false });
    },
  };
}

/* ------------------------------ the app's own mirror ------------------------------ */

type Applier = NonNullable<MirrorDeps['apply']>;
let applier: Applier | null = null;
let app: Mirror | null = null;

function appMirror(): Mirror {
  return (app ??= createMirror({
    getDb: () => appDb,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    deviceId: async () => (await import('@/features/drive/beat')).ensureDeviceId(),
    lock: async (keyText) => (await import('@/features/team/accountBox')).boxOf(keyText),
    unlock: async (box) => (await import('@/features/team/accountBox')).openBoxText(box),
    hasKey: async () => !!(await (await import('@/features/team/accountLock')).accountPublicKey()),
    keyMatch: async () => {
      const state = await (await import('@/features/team/accountLock')).accountState();
      // 'open' = this device holds the private half of the lock the server shows. 'password' / 'none' = it holds a key, but not that lock (a changed password makes a new one).
      return state === 'open' ? 'same' : state === 'unknown' ? 'unreachable' : 'different';
    },
    sendFrame: (frame) => sender?.(frame) ?? false,
    get apply() {
      return applier ? (file: CaseBackupFile, concurrent: boolean) => applier!(file, concurrent) : null;
    },
    demote: () => demoteUnconfirmed(appDb, Date.now()),
    askDrive: (cases) => void import('@/features/drive/beat').then((beat) => beat.lookAtDriveNow({ targets: { cases, library: false } })).catch(() => undefined),
  }));
}

let sender: ((frame: string) => boolean) | null = null;

/** The Drive engine (when Drive is connected on this device) offers its way to take a mirrored copy here; null when it stops. */
export function setMirrorApplier(fn: Applier | null): void {
  applier = fn;
  useMirror.setState({ driveReady: fn !== null });
}

/** The live line opened and its hello said whether the server relays the mirror; `send` puts a text on that line. */
export function attachMirrorLine(send: (frame: string) => boolean, serverMirror: boolean): void {
  try {
    sender = send;
    appMirror().setLine(true, serverMirror);
  } catch {
    /* the line works without it */
  }
}

/** The live line is down (closed, hidden, stopped). */
export function detachMirrorLine(): void {
  try {
    sender = null;
    app?.setLine(false, false);
  } catch {
    /* nothing to undo */
  }
}

/** A `mirror` message arrived on the live line. Never throws. */
export function receiveMirror(msg: LiveMirror): Promise<void> {
  try {
    return appMirror().receive(msg);
  } catch {
    return Promise.resolve();
  }
}

/** The line was stopped (sign-out, account switch): everything in flight is dropped and the screens' state is cleared. (The Drive engine's applier is the engine's to set and clear.) */
export function resetMirror(): void {
  try {
    sender = null;
    app?.reset();
    useMirror.setState({ key: 'unknown', stats: initialStats(), lastArrival: null, lineOpen: false, serverMirror: false });
  } catch {
    /* nothing to undo */
  }
}

/** The dentist typed the password to open the account lock (see the Sync details screen): the key is looked at again at once. */
export function recheckMirrorKey(): void {
  try {
    void appMirror().refreshKey(true);
  } catch {
    /* nothing to undo */
  }
}

// The editor tells the mirror when the dentist's own edit was saved (see afterSave.ts).
setEditorSaveListener((caseId) => {
  try {
    appMirror().afterSave(caseId);
  } catch {
    /* never in the way of a save */
  }
});
