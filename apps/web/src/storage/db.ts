import Dexie, { type EntityTable } from 'dexie';
import type { SyncEventType } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord, Snapshot, Tombstone } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { NextSlots, Sections } from '@/features/templates/types';
import type { SubmissionFields } from '@/features/billing/logic';
import { installStorageTiming } from '@/features/drive/diag/storageTiming';
import { dirtyOf, installDirtyMarks, repairDirtyMarks } from './dirty';
import { forgetGlance } from './glance';
import { installCaseWriteNotes } from './caseWrites';
import type { Batch } from '@/features/syncnotes/model';

/** One learned value for a field ("ortho|plan.appliance", "ortho|findings", …). */
export interface LearnedItem {
  /** `${field}::${value.toLowerCase()}` */
  id: string;
  field: string;
  value: string;
  count: number;
  lastUsed: number;
  /** User-added (not in the built-in presets). */
  custom: boolean;
  pinned: boolean;
  hidden: boolean;
}

/** How often two values were used in the same case (co-occurrence). */
export interface PairItem {
  id: string; // `${a}||${b}` with a < b (field-qualified values)
  a: string;
  b: string;
  count: number;
}

/** A photo the user re-categorised — used to correct the classifier next time. */
export interface PhotoCorrection {
  id?: number;
  specialty: string;
  features: number[];
  nameHint: string;
  from: string;
  to: string;
  at: number;
  /** The kind (face / intra / opg / ceph / rad / during / final) of the category the photo was put in: lets what was learned in one specialty help in another. Missing on rows from older versions. */
  kind?: string;
  /** The photo's fingerprint (64 numbers in text form, see features/photos/sorter/embed.ts): how the picture looks, never the picture. Missing on rows from older versions. */
  embed?: string;
}

export interface KV {
  key: string;
  value: unknown;
}

/**
 * One anonymous usage event waiting to be sent to the server. `data` has already been checked against the shared
 * event schema (ids, numbers and fixed words only — never patient text) before it is written here.
 */
export interface OutboxRow {
  /** UUID; the server uses it to ignore repeats, so a resend can never double count. */
  id: string;
  type: SyncEventType;
  /** ms epoch when it happened on this device. */
  at: number;
  data: unknown;
  attempts: number;
  lastError?: string | null;
}

/**
 * What this device knows about one photo's copy in Google Drive (`id` = the photo's id): the file, what was sent, and the photo stamp that was copied. It lives in a table of its own so that
 * stamping a sent photo never rewrites the photo row with its picture files (on some tablets every stored Blob is a separate file and rewriting rows is slow). When a photo has a row here
 * it is the truth; a photo without one still carries the values it was created with in its own row (a photo restored from Drive); see `storage/photoSync.ts`. Device-only: never in a backup, in Drive or in a mirror.
 */
export interface PhotoSyncRow {
  id: string;
  driveFileId: string | null;
  driveSyncedAt: number | null;
  driveSig: string | null;
}

/**
 * A payment request the dentist filled in while offline. The receipt file is kept here (on this device only) and
 * everything is sent as soon as the internet is back. `failed` = the server refused it for good (see `error`).
 */
export interface PendingRequestRow {
  id: string;
  createdAt: number;
  fields: SubmissionFields;
  receipt: Blob;
  fileName: string;
  attempts: number;
  failed?: boolean;
  error?: string | null;
}

/**
 * A dentist's own version of a standard specialty (`id` = the specialty's id, so cases already using it pick it up).
 * Everything after `updatedAt` is optional: rows from before "My specialty templates" (and old backups) do not have it.
 */
export interface CustomTemplate extends Specialty {
  baseId: string;
  updatedAt: number;
  /** The standard it was made from: the published content version (0 = the built-in content). */
  baseVersion?: number;
  /** What the standard looked like then (only the editable sections), so a later owner update can be shown as "what changed". */
  baseSnapshot?: Sections;
  /** The next unused slot of the problem-list columns and treatment phases (see features/templates/identity.ts). */
  nextSlot?: NextSlots;
  /** When the clinical section was last changed on purpose (a reset counts: the section is then absent but this stays). A row without it never touched the section. */
  clinicalAt?: number;
}

/**
 * Team cases (end-to-end encrypted sharing, see features/team): what THIS device keeps about a case it opened. The three tables below are
 * device-only: they are not in a `.ccbackup` or the Google Drive backup, and a case that disappears from a successful server list is wiped here.
 * The shapes are deliberately loose (every field but the keys is optional): the team feature fills them in and may tighten them.
 *
 * `teamCases`: one row per team case the device opened (as a member or as the lead), with the DECRYPTED parts the screens need.
 */
export interface TeamCaseRow {
  /** The team case id (16 characters, the server's id). */
  id: string;
  /** The decrypted shared body (the lead's sanitised case copy), as the tolerant parser left it. */
  body?: unknown;
  /** The roster as the server listed it. */
  roster?: unknown;
  /** The decrypted journal entries received so far. */
  entries?: unknown;
  /** The highest entry `seq` received, and the body revision the cached `body` belongs to. */
  lastSeq?: number;
  bodyRev?: number;
  /** The last list-card summary and the caller's role. */
  summary?: unknown;
  role?: 'lead' | 'contributor' | 'viewer';
  /** The member's export charge for this case (so a re-export inside the free window costs nothing). */
  exportCharge?: unknown;
  /** ms epoch of the last successful refresh. */
  fetchedAt?: number;
  /** ms epoch the person last opened the case (what "unread" counts from). */
  seenAt?: number;
  /** The server's last answer about the case itself (its dates, whether colleagues may export), so a case opens offline. */
  dto?: unknown;
}

/** `teamPhotos`: one row per DECRYPTED full-size picture of a team case (`id` = the photo's manifest id), indexed by case so a case can be wiped at once. */
export interface TeamPhotoRow {
  id: string;
  teamCaseId: string;
  blob?: Blob;
  /** ms epoch it was downloaded. */
  at?: number;
}

/** `teamOutbox`: one row per SEALED (already encrypted) journal entry waiting for the network (`id` = the entry's own id, so a resend is deduplicated). */
export interface TeamOutboxRow {
  id: string;
  teamCaseId: string;
  kind?: string;
  /** The base64url ciphertext to send as the entry's `data`. */
  data?: string;
  /** ms epoch the entry was written on this device. */
  at?: number;
  attempts?: number;
  lastError?: string | null;
  /** Round 7: the account ids a comment mentions (plain ids, no words) and the stage it belongs to, sent beside the sealed data so the server can write the bell notices. */
  mentions?: string[];
  stageId?: string;
}

/**
 * The display copy of one photo's thumbnail (`id` = the photo's id): a few KB of plain bytes, device-only (never exported, uploaded, hashed or shared).
 * Chrome keeps every stored Blob as a separate file and on some tablets reading those files gets stuck; a plain-bytes row in its own table stays in the
 * main database, so the screens can still draw the thumbnail. It lives apart from `photos` so no scan of the photos has to read it. `of` is
 * what it was made from (`thumbKey` in features/photos/tiny.ts); a copy of another thumbnail is never shown. Filled by features/photos/tinyFill.ts.
 */
export interface PhotoTinyRow {
  id: string;
  bytes: ArrayBuffer;
  type: string;
  of: string;
}

/**
 * The dentist's own hello for a case's video (`caseId`): the clip as the phone made it and which part of it the film uses. Device-only on purpose: it is not part of the case,
 * never backed up, never synced, never uploaded, never in an export; it is read only when the video is made, on this device. See features/caseVideo/hello.
 */
export interface VideoHelloRow {
  caseId: string;
  blob: Blob;
  /** The whole clip's length in seconds, and the part of it that is used (at most ten seconds). */
  duration: number;
  start: number;
  end: number;
  hasAudio: boolean;
  w: number;
  h: number;
  /** When it was kept (ms). */
  at: number;
}

/**
 * CHANGE NOTES, the clock table: for one point of one case, the newest note this device has seen (see features/syncnotes/table.ts). `id` = case code + the point's address; `c` = the case's anonymous
 * code (`syncId`). Device-only: never in a backup, in Drive or in a mirror. Rows older than the retention window are removed.
 */
export interface NoteClockRow {
  id: string;
  c: string;
  t: [number, number];
  d: string;
  dead: 0 | 1;
  p: string[];
  v?: unknown;
}

/**
 * CHANGE NOTES, this device's own notes (`first` = the number of the first note of the batch). Kept until they are in the saved case, were sent on the live line and are in a Google Drive segment (then they are
 * removed after a day). `folded` = the case saved on this device holds them (a case that was closed in the middle of a save is put right from the clock table, see runtime.ts).
 */
export interface NoteLogRow {
  first: number;
  last: number;
  c: string;
  at: number;
  batch: Batch;
  sent: 0 | 1;
  inDrive: 0 | 1;
  folded: 0 | 1;
}

export class CaseCaptureDB extends Dexie {
  cases!: EntityTable<CaseRecord, 'id'>;
  photos!: EntityTable<PhotoRecord, 'id'>;
  snapshots!: EntityTable<Snapshot, 'id'>;
  learned!: EntityTable<LearnedItem, 'id'>;
  pairs!: EntityTable<PairItem, 'id'>;
  corrections!: EntityTable<PhotoCorrection, 'id'>;
  kv!: EntityTable<KV, 'key'>;
  templates!: EntityTable<CustomTemplate, 'id'>;
  outbox!: EntityTable<OutboxRow, 'id'>;
  pendingRequests!: EntityTable<PendingRequestRow, 'id'>;
  tombstones!: EntityTable<Tombstone, 'id'>;
  teamCases!: EntityTable<TeamCaseRow, 'id'>;
  teamPhotos!: EntityTable<TeamPhotoRow, 'id'>;
  teamOutbox!: EntityTable<TeamOutboxRow, 'id'>;
  photoTiny!: EntityTable<PhotoTinyRow, 'id'>;
  photoSync!: EntityTable<PhotoSyncRow, 'id'>;
  videoHello!: EntityTable<VideoHelloRow, 'caseId'>;
  noteClocks!: EntityTable<NoteClockRow, 'id'>;
  noteLog!: EntityTable<NoteLogRow, 'first'>;

  constructor(name = 'casecapture', opts?: { autoOpen?: boolean }) {
    super(name, opts);
    // Every request to this database is timed at one doorway, for the "Sync details" screen (kinds and times only; see features/drive/diag/storageTiming.ts).
    installStorageTiming(this);
    this.version(1).stores({
      cases: 'id, specialty, status, updatedAt, createdAt, deletedAt, *tags',
      photos: 'id, caseId, [caseId+order]',
      snapshots: 'id, caseId, at',
      learned: 'id, field, lastUsed',
      pairs: 'id, a, b',
      corrections: '++id, specialty',
      kv: 'key',
      syncQueue: '++id, caseId, nextAt',
      templates: 'id, baseId',
    });
    // v2: the sync outbox, plus two new case fields (syncId, countedAt) for every case that already exists.
    this.version(2)
      .stores({ outbox: 'id, type, at' })
      .upgrade((tx) =>
        tx
          .table<CaseRecord, string>('cases')
          .toCollection()
          .modify((c) => {
            c.syncId ??= crypto.randomUUID();
            c.countedAt ??= null;
          }),
      );
    // v3: payment requests saved while offline, sent when the internet is back.
    this.version(3).stores({ pendingRequests: 'id, createdAt' });
    // v4: an index on when a photo was added, so the monthly summary can count photos without loading the pictures.
    this.version(4).stores({ photos: 'id, caseId, [caseId+order], createdAt' });
    // v5: groundwork for the Google Drive backup. Every photo remembers when it last changed (`updatedAt`, filled from
    // `createdAt` for the ones that already exist), a `tombstones` table remembers what was deleted for good, and the
    // never-used `syncQueue` table is removed. Nothing else about existing cases, photos or settings changes.
    this.version(5)
      .stores({ tombstones: 'id, kind, caseId, at', syncQueue: null })
      .upgrade((tx) =>
        tx
          .table<PhotoRecord, string>('photos')
          .toCollection()
          .modify((p) => {
            p.updatedAt ??= p.createdAt;
          }),
      );
    // v6: team cases. Three new device-only tables (the decrypted cases and their rosters, the decrypted pictures, and the sealed entries waiting
    // for the network); nothing that already exists changes, so there is no upgrade step.
    this.version(6).stores({ teamCases: 'id', teamPhotos: 'id, teamCaseId', teamOutbox: 'id, teamCaseId' });
    // v7: the display copy of each photo's thumbnail, in a table of its own (see PhotoTinyRow). Nothing that exists changes, so there is no upgrade step; it fills itself in the background.
    this.version(7).stores({ photoTiny: 'id' });
    // v8: the dentist's own hello for a case video (see VideoHelloRow). A new device-only table; nothing that exists changes, so there is no upgrade step.
    this.version(8).stores({ videoHello: 'caseId' });
    // v9: the backup finds what is waiting WITHOUT reading everything. Every case gets a "dirty" mark (1 while it is newer than its last backup; kept by the hooks in ./dirty.ts) with an
    // index, and "syncId" is indexed (the instant mirror and the targeted looks find a case by it). The upgrade fills the mark for the cases that exist.
    // Photos get an index on `updatedAt` (the backup reads every photo's stamp from the index, never the rows) and what a photo remembers about Drive moves to the new `photoSync` table
    // (see PhotoSyncRow): the upgrade copies the three values of every photo across (the photo rows themselves are not rewritten).
    this.version(9)
      .stores({
        cases: 'id, specialty, status, updatedAt, createdAt, deletedAt, dirty, syncId, *tags',
        photos: 'id, caseId, [caseId+order], createdAt, updatedAt',
        photoSync: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table<CaseRecord, string>('cases')
          .toCollection()
          .modify((c) => {
            c.dirty = dirtyOf(c);
          });
        let batch: PhotoSyncRow[] = [];
        const sync = tx.table<PhotoSyncRow, string>('photoSync');
        await tx
          .table<PhotoRecord, string>('photos')
          .toCollection()
          .each((p) => {
            batch.push({ id: p.id, driveFileId: p.driveFileId ?? null, driveSyncedAt: p.driveSyncedAt ?? null, driveSig: p.driveSig ?? null });
          });
        while (batch.length) {
          await sync.bulkPut(batch.slice(0, 500));
          batch = batch.slice(500);
        }
      });
    // v10: the dirty rule is now exact about cases that are never sent (the made-up sample is never "waiting"). One-time repair: the mark of EVERY case is worked out again with the
    // rule (idempotent: running it twice changes nothing). No store changes.
    this.version(10)
      .stores({})
      .upgrade(async (tx) => {
        await repairDirtyMarks(tx.table<CaseRecord, string>('cases'));
      });
    // v11: change notes. Two new device-only tables (the clock table of every case, and this device's own notes); nothing that exists changes, so there is no upgrade step.
    this.version(11).stores({ noteClocks: 'id, c', noteLog: 'first, c' });
    // The dirty mark of every case ("waiting for backup") is kept by two hooks, so every write door keeps it right (see ./dirty.ts). (After the versions: a table exists only once its schema is declared.)
    installDirtyMarks(this.cases);
    // ...and every write of a case is announced (features/pages keeps a patient page and a shared case in step by itself).
    installCaseWriteNotes(this.cases);
  }
}

/** Name of the pre-accounts database (one shared space). Only read now, when the first account claims it. */
export const LEGACY_DB_NAME = 'casecapture';
export const userDbName = (userId: string) => `casecapture_${userId}`;

/**
 * The open database of the signed-in dentist. It is re-assigned by `openUserDb` when someone signs in or the
 * account switches. ES-module live bindings make every `import { db }` see the new instance, so always import it
 * like that and never copy it into a module-level constant. (Dexie opens lazily, so this placeholder never
 * touches storage unless something reads it before a user is signed in.)
 */
// The signed-out placeholder never opens (autoOpen: false): any stray read/write fails loudly instead of
// silently creating an unowned 'casecapture_pending' database or saving a case into it.
const placeholder = () => new CaseCaptureDB('casecapture_pending', { autoOpen: false });
export let db: CaseCaptureDB = placeholder();
let currentUserId: string | null = null;

/** Close the previous user's database and open `casecapture_<userId>`. Resolves once it is ready to use. */
export async function openUserDb(userId: string): Promise<CaseCaptureDB> {
  if (currentUserId === userId && db.isOpen()) return db;
  // Two callers asking for the same account at the same moment (the app's own sign-in and a link page that needs the database) share ONE opening: two openings would leave one of them open and forgotten.
  if (opening?.userId === userId) return opening.promise;
  const promise: Promise<CaseCaptureDB> = (async () => {
    db.close();
    const next = new CaseCaptureDB(userDbName(userId));
    await next.open();
    db = next;
    currentUserId = userId;
    await trackTestDbCleanup(next.name);
    return db;
  })().finally(() => {
    if (opening?.promise === promise) opening = null;
  });
  opening = { userId, promise };
  return promise;
}
let opening: { userId: string; promise: Promise<CaseCaptureDB> } | null = null;

/**
 * Opens one database by its name (`casecapture_<account id>` or the old `casecapture`) as the active one, whoever it belongs to. Only the move away from a test address uses it,
 * to make a backup file of work that could not be sent (app/moveSend.ts); no one is signed in through it.
 */
export async function openNamedDb(name: string): Promise<CaseCaptureDB> {
  db.close();
  const next = new CaseCaptureDB(name);
  await next.open();
  db = next;
  currentUserId = null;
  await trackTestDbCleanup(name);
  return db;
}

/** Close the active user database (sign-out). The data stays on the device. */
export function closeUserDb() {
  db.close();
  db = placeholder();
  currentUserId = null;
}

/** Permanently delete one user's on-device database (used by tests and cleanup; log out never calls it). */
export async function deleteUserDb(userId: string) {
  if (currentUserId === userId) closeUserDb();
  await Dexie.delete(userDbName(userId));
  // The last known case list kept for the Home screen goes with the database it describes.
  forgetGlance(userDbName(userId));
}

/**
 * In tests, schedule the just-opened database to be closed and deleted when the current test finishes.
 * This is a no-op in production and a no-op when called outside a test (e.g. in `beforeAll`), where the
 * caller remains responsible for cleanup.
 */
async function trackTestDbCleanup(name: string) {
  if (typeof process === 'undefined' || process.env?.NODE_ENV !== 'test') return;
  try {
    const { onTestFinished } = await import('vitest');
    onTestFinished(async () => {
      if (db.name === name) {
        db.close();
        db = placeholder();
        currentUserId = null;
      }
      await Dexie.delete(name);
      forgetGlance(name);
    });
  } catch {
    // Not inside a test (beforeAll, etc.). The caller must clean up manually.
  }
}

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const row = await db.kv.get(key);
  return row ? (row.value as T) : fallback;
}
export async function kvSet(key: string, value: unknown) {
  await db.kv.put({ key, value });
}
export async function kvDelete(key: string) {
  await db.kv.delete(key);
}
