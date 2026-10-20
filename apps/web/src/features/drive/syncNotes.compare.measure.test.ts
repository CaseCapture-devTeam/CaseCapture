import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { LiveMirror, LiveNotes } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { deriveJourney, markKey, putMark, writeJourney } from '@/features/cases/journey';
import { MIRROR_GAP_MS, createMirror, createMirrorStore } from '@/features/live/mirror';
import { makeAccountKey, makeClock, makeLine } from '@/features/live/mirrorRig';
import { buildSampleCase } from '@/features/sample/build';
import { loadRecipe } from '@/features/sample/recipes';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { takeSaveStamp } from '@/features/syncnotes/bridge';
import { NOTES_GAP_MS, createNotes, type Notes } from '@/features/syncnotes/runtime';
import { SEGMENT_WRITE_AFTER_MS } from '@/features/syncnotes/segments';
import { createNotesStore } from '@/features/syncnotes/store';
import { CaseCaptureDB, closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine } from './engine';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { HttpDrive } from './driveHttpFake';
import { makePhoto, pic } from './fakeDrive';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.setConfig({ testTimeout: 1_800_000, hookTimeout: 120_000 });

/**
 * MEASUREMENT ONLY (docs/sync-notes-stress-report.md). Skipped unless CC_MEASURE=1:
 *   CC_MEASURE=1 CC_MEASURE_OUT=<file.json> npx vitest run src/features/drive/syncNotes.compare.measure.test.ts
 *
 * The OLD way (the whole case through the instant mirror, then through Google Drive) and the NOTES way (a few small locked notes through the live line, the same upload to Drive, plus the
 * catch-up segments) run the SAME scripted sessions of one dentist on two devices: the REAL mirror or the REAL notes runtime, the REAL Drive engine and Google provider on the
 * request-level fake Drive, real account-key locking (RSA + AES + gzip), real IndexedDB code on an in-memory database.
 *
 *   - bytes on the live line per tick (characters of every message the device put on the line)
 *   - Drive requests and bytes per tick: what the sender uploads, what the receiver downloads (and the catch-up segments the notes way adds)
 *   - the catch-up after one hour offline (requests, bytes, files)
 *   - the work on the receiving device to apply one change (median / p95 of the milliseconds from the message arriving to the case written)
 *
 * What it can NOT measure: the real internet, Cloudflare's relay time, Google's latency, a tablet's slow database. The timers of the two ways are the constants of the code.
 */

const ON = process.env.CC_MEASURE === '1';

interface Req {
  method: string;
  path: string;
  up: number;
  down: number;
  /** A catch-up segment (written, read or listed). */
  seg: boolean;
}
let seq = 0;
let drive: HttpDrive;
let reqs: Req[] = [];
let dbs: CaseCaptureDB[] = [];
let userIds: string[] = [];
let fc: ReturnType<typeof makeClock>;

const bodyBytes = (b: unknown): number => {
  if (b == null) return 0;
  if (typeof b === 'string') return Buffer.byteLength(b);
  const o = b as { size?: number; byteLength?: number };
  return o.size ?? o.byteLength ?? 0;
};
const meter = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
  const url = String(input);
  let seg = false;
  try {
    const b = init.body as Blob | string | undefined;
    const text = typeof b === 'string' ? b : b && typeof (b as Blob).text === 'function' ? await (b as Blob).text() : '';
    seg = text.includes('"cc":"notes"') || text.includes('.ccn');
  } catch {
    /* not text */
  }
  const res = await drive.fetch(input, init);
  let down = 0;
  try {
    down = (await res.clone().arrayBuffer()).byteLength;
  } catch {
    /* streamed */
  }
  reqs.push({ method: (init.method ?? 'GET').toUpperCase(), path: new URL(url).pathname.replace(/\/files\/[^/?]+/, '/files/<id>') + (new URL(url).searchParams.get('q') ? ' ?q' : '') + (new URL(url).searchParams.get('alt') === 'media' ? ' ?alt=media' : ''), up: bodyBytes(init.body), down, seg });
  return res;
};
const sum = (xs: Req[]) => ({ requests: xs.length, up: xs.reduce((n, r) => n + r.up, 0), down: xs.reduce((n, r) => n + r.down, 0) });

interface Dev {
  id: string;
  db: CaseCaptureDB;
  engine: DriveEngine;
  provider: GoogleDriveProvider;
  mirror?: ReturnType<typeof createMirror>;
  notes?: Notes;
}

type Mode = 'old' | 'notes';

const CODE = (n: number) => `3b1f2c4e-5d6a-4b7c-8d9e-${String(n).padStart(12, '0')}`;

async function makeDevice(name: string, own: boolean, mode: Mode, line: ReturnType<typeof makeLine>, key: Awaited<ReturnType<typeof makeAccountKey>>): Promise<Dev> {
  let db: CaseCaptureDB;
  if (own) {
    userIds.push(`compare-${name}-${++seq}-${Date.now()}`);
    db = await openUserDb(userIds[userIds.length - 1]!);
  } else {
    db = new CaseCaptureDB(`compare-${name}-${++seq}-${Date.now()}`);
    await db.open();
    dbs.push(db);
  }
  const holder: { engine?: DriveEngine } = {};
  const provider = new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: meter as typeof fetch, sleep: async () => undefined, now: () => fc.now(), onRequest: (n) => holder.engine?.noteRequest(n) });
  const engine = createDriveEngine({
    db,
    provider,
    refreshAuth: async () => undefined,
    now: () => fc.now(),
    isOnline: () => true,
    onStatus: () => undefined,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    random: () => 1,
    restore: {
      isOpen: () => false,
      mayReplaceOpen: () => true,
      skipKnownVersion: () => mode === 'notes',
      labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }),
      placeholder: () => pic(1, 'image/png'),
      onDone: () => undefined,
    },
  });
  holder.engine = engine;
  engine.start();
  const dev: Dev = { id: `dev${name}0000001`, db, engine, provider };
  if (mode === 'old') {
    dev.mirror = createMirror({
      getDb: () => db,
      now: fc.now,
      setTimer: fc.setTimer,
      clearTimer: fc.clearTimer,
      deviceId: async () => dev.id,
      ...key,
      sendFrame: (frame) => line.send(dev.id, frame),
      apply: (file, concurrent) => engine.applyMirror(file, concurrent),
      askDrive: () => undefined,
      store: createMirrorStore(),
    });
    line.join({ id: dev.id, receive: (msg) => dev.mirror!.receive(msg as LiveMirror), idle: () => dev.mirror!.idle() });
    dev.mirror.setLine(true, true);
  } else {
    dev.notes = createNotes({
      getDb: () => db,
      now: fc.now,
      setTimer: fc.setTimer,
      clearTimer: fc.clearTimer,
      deviceId: async () => dev.id,
      ...key,
      sendFrame: (frame) => line.send(dev.id, frame),
      enabled: () => true,
      askDrive: () => undefined,
      segments: () => ({
        put: (seg, json) => provider.putNoteSegment(seg, json),
        list: () => provider.listNoteSegments(),
        get: (id) => provider.getNoteSegment(id),
        remove: (ids) => provider.deleteNoteSegments(ids),
      }),
      store: createNotesStore(),
    });
    line.join({ id: dev.id, receive: (msg) => dev.notes!.receive(msg as unknown as LiveNotes), idle: () => dev.notes!.idle() });
    dev.notes.setLine(true, true);
  }
  return dev;
}

async function sampleCase(n: number, photos: number, big: boolean): Promise<{ c: CaseRecord; photos: ReturnType<typeof makePhoto>[] }> {
  const recipe = (await loadRecipe(big ? 'fullrehab' : 'ortho'))!;
  const c = await buildSampleCase(recipe, { lang: 'en', now: Date.UTC(2026, 9, 14), untitled: (k) => `Stage ${k}` });
  delete c.sample;
  c.id = `c${n}`;
  c.syncId = CODE(n);
  c.updatedAt = 5000;
  c.createdAt = 1;
  c.countedAt = null;
  return { c, photos: Array.from({ length: photos }, (_, i) => makePhoto(c.id, i + 1)) };
}

/** The scripted edit number `i` of the dentist: seven in ten are a tick, two in ten a typed word, one in ten a new step. */
function scripted(c: CaseRecord, i: number, at: number): void {
  const k = i % 10;
  if (k < 7) {
    const view = deriveJourney(c, BUILT_IN_SPECIALTIES[c.specialty]!);
    const step = view.stages.flatMap((s) => s.steps.map((x) => ({ stageId: s.id, text: x.text }))).find((s) => !c.journey?.marks?.[markKey(s.stageId, s.text)]);
    if (step) {
      writeJourney(c, putMark(c.journey, markKey(step.stageId, step.text), { s: 'done', at }, at));
      return;
    }
  }
  if (k < 9) c.patient = { ...c.patient, cc: `${c.patient.cc} w${i}` };
  else {
    const slot = Object.keys(c.steps)[0]!;
    c.steps = { ...c.steps, [slot]: [...(c.steps[slot] ?? []), { text: `Extra step ${i}`, hl: false }] };
  }
}

/** The dentist's edit on device `d`, the way each way sees it. The case is saved 0.6 s later. */
async function dentistEdits(d: Dev, mode: Mode, caseId: string, i: number): Promise<void> {
  const row = (await d.db.cases.get(caseId))!;
  const before = structuredClone(row);
  const after = structuredClone(row);
  scripted(after, i, fc.now());
  if (mode === 'notes') d.notes!.changed(before, after);
  await fc.advance(600);
  const stamp = takeSaveStamp(caseId);
  after.updatedAt = stamp ?? fc.now();
  await d.db.cases.put({ ...after, driveFolderId: row.driveFolderId ?? null, driveSyncedAt: row.driveSyncedAt ?? null });
  if (mode === 'old') d.mirror!.afterSave(caseId);
}

const quiet = async (): Promise<void> => {
  // the requests of the fake Drive have all been answered
  let last = -1;
  for (let i = 0; i < 40 && reqs.length !== last; i++) {
    last = reqs.length;
    await new Promise((r) => setTimeout(r, 25));
  }
};

const quantile = (xs: number[], q: number): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  drive = new HttpDrive();
  reqs = [];
  fc = makeClock(10_000_000);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  closeUserDb();
  for (const u of userIds) await deleteUserDb(u);
  userIds = [];
  for (const d of dbs) {
    d.close();
    await d.delete();
  }
  dbs = [];
});

describe.skipIf(!ON)('MEASURE: the old way against change notes, on the same scripted sessions', () => {
  it('measures', async () => {
    const key = await makeAccountKey();
    const result: Record<string, unknown> = {};
    for (const [label, big, nPhotos] of [['typical case (ortho sample, 13 photos)', false, 13], ['large case (full-rehab sample, 60 photos)', true, 60]] as const) {
      const perMode: Record<string, unknown> = {};
      for (const mode of ['old', 'notes'] as const) {
        drive = new HttpDrive();
        reqs = [];
        fc = makeClock(10_000_000);
        const line = makeLine();
        const A = await makeDevice('A', true, mode, line, key);
        const B = await makeDevice('B', false, mode, line, key);
        const { c, photos } = await sampleCase(1, nPhotos, big);
        await A.db.cases.put(c);
        await A.db.photos.bulkPut(photos);
        await A.engine.runPass();
        await B.engine.restoreNow();
        fc.set(fc.now() + 60_000);
        const TICKS = 60;
        const live: number[] = [];
        const applyMs: number[] = [];
        const aDrive: Req[] = [];
        const bDrive: Req[] = [];
        // one session: every edit is followed by the upload to Drive and the other device's look (what the Drive notice makes it do)
        for (let i = 0; i < TICKS; i++) {
          const frames0 = line.frames.length;
          const t0 = performance.now();
          await dentistEdits(A, mode, 'c1', i);
          // the message(s) go out after the gap; the receiver's work is timed from the moment it arrives
          await fc.advance(mode === 'old' ? MIRROR_GAP_MS + 50 : NOTES_GAP_MS + 50);
          await line.idle();
          applyMs.push(performance.now() - t0 - 0); // (includes the sender's work; the receiver's is below)
          const sent = line.frames.slice(frames0);
          live.push(sent.reduce((n, f) => n + f.length, 0));
          // the sending device uploads (quiet period of 1.5 s first)
          await fc.advance(1_500);
          let m = reqs.length;
          await A.engine.runPass();
          aDrive.push(...reqs.slice(m));
          // the other device is told "case changed" and looks at just that case
          const aRow = (await A.db.cases.get('c1'))!;
          m = reqs.length;
          B.engine.lookNow({ targets: { cases: [{ code: c.syncId!, at: aRow.updatedAt }], library: false } });
          await quiet();
          bDrive.push(...reqs.slice(m));
          // notes go into a Drive segment a few seconds after (here: every ten edits, as a busy minute would)
          if (mode === 'notes' && i % 10 === 9) {
            await fc.advance(SEGMENT_WRITE_AFTER_MS);
            await A.notes!.idle();
          }
          fc.set(fc.now() + 20_000);
        }
        // the work to apply ONE change on the receiving device (timed apart from the rest): five more single edits, each timed from the message arriving
        const work: number[] = [];
        for (let i = 0; i < 40; i++) {
          await dentistEdits(A, mode, 'c1', TICKS + i);
          let t1 = 0;
          const orig = line.send.bind(line);
          line.send = (from: string, frame: string): boolean => {
            t1 = performance.now();
            return orig(from, frame);
          };
          await fc.advance(mode === 'old' ? MIRROR_GAP_MS + 50 : NOTES_GAP_MS + 50);
          await line.idle();
          line.send = orig;
          if (t1) work.push(performance.now() - t1);
          await fc.advance(1_500);
          await A.engine.runPass();
          fc.set(fc.now() + 20_000);
        }
        perMode[mode] = {
          ticks: TICKS,
          liveCharsPerTickMedian: quantile(live, 0.5),
          liveCharsPerTickP95: quantile(live, 0.95),
          liveCharsTotal: live.reduce((n, x) => n + x, 0),
          senderDrivePerTick: { requests: aDrive.length / TICKS, up: Math.round(sum(aDrive).up / TICKS), down: Math.round(sum(aDrive).down / TICKS) },
          receiverDrivePerTick: { requests: bDrive.length / TICKS, up: Math.round(sum(bDrive).up / TICKS), down: Math.round(sum(bDrive).down / TICKS) },
          segmentsPerTick: { requests: reqs.filter((r) => r.seg).length / (TICKS + 40), up: Math.round(sum(reqs.filter((r) => r.seg)).up / (TICKS + 40)), down: Math.round(sum(reqs.filter((r) => r.seg)).down / (TICKS + 40)), note: 'segment requests recognised by their tags; ticks counted: 100' },
          applyWorkMsMedian: Math.round(quantile(work, 0.5) * 10) / 10,
          applyWorkMsP95: Math.round(quantile(work, 0.95) * 10) / 10,
          note: 'apply work = from the sender putting the message on the line to the other device having written the case (both devices run in one process, locking and opening included, in-memory database)',
        };
        A.engine.stop();
        B.engine.stop();
        for (const dev of [A, B]) {
          dev.mirror?.reset();
          dev.notes?.reset();
        }
        closeUserDb();
        for (const u of userIds) await deleteUserDb(u);
        userIds = [];
        for (const d of dbs) {
          d.close();
          await d.delete();
        }
        dbs = [];
      }
      result[label] = perMode;
    }

    // ---- the catch-up after one hour offline: five cases, 8 edits each, the second device is off the whole time ----
    const catchUp: Record<string, unknown> = {};
    for (const mode of ['old', 'notes'] as const) {
      drive = new HttpDrive();
      reqs = [];
      fc = makeClock(10_000_000);
      const line = makeLine();
      const A = await makeDevice('A', true, mode, line, key);
      const B = await makeDevice('B', false, mode, line, key);
      for (let n = 1; n <= 5; n++) {
        const { c, photos } = await sampleCase(n, 13, false);
        await A.db.cases.put(c);
        await A.db.photos.bulkPut(photos);
      }
      await A.engine.runPass();
      await B.engine.restoreNow();
      // B has been connected once (so it knows A)
      await dentistEdits(A, mode, 'c1', 0);
      await fc.advance(600);
      await line.idle();
      await A.engine.runPass();
      await B.engine.lookNow({});
      await quiet();
      // B is off
      line.setOpen(B.id, false);
      B.mirror?.setLine(false, false);
      B.notes?.setLine(false, false);
      for (let round = 0; round < 8; round++) {
        for (let n = 1; n <= 5; n++) {
          await dentistEdits(A, mode, `c${n}`, round + 1);
          await fc.advance(2_000);
          await A.engine.runPass();
          fc.set(fc.now() + 400_000);
        }
      }
      await A.notes?.writeSegments();
      fc.set(fc.now() + 60_000);
      await A.notes?.compact(); // (what the device does in the background once its old files are many)
      // B is back
      line.setOpen(B.id, true);
      B.mirror?.setLine(true, true);
      const m = reqs.length;
      B.notes?.setLine(true, true);
      await fc.advance(2_000);
      await B.notes?.idle();
      B.engine.lookNow({});
      await quiet();
      await fc.advance(1_000);
      await quiet();
      const bRows = await B.db.cases.toArray();
      const aRows = await A.db.cases.toArray();
      const same = aRows.every((a) => bRows.find((b) => b.id === a.id)?.updatedAt === a.updatedAt);
      catchUp[mode] = { ...sum(reqs.slice(m)), casesEqualAfterwards: same, calls: reqs.slice(m).map((r) => `${r.method} ${r.path} up ${r.up} down ${r.down}`) };
      A.engine.stop();
      B.engine.stop();
      closeUserDb();
      for (const u of userIds) await deleteUserDb(u);
      userIds = [];
      for (const d of dbs) {
        d.close();
        await d.delete();
      }
      dbs = [];
    }
    result['catch-up after one hour offline (5 cases, 8 edits each)'] = catchUp;

    const out = JSON.stringify(result, null, 2);
    if (process.env.CC_MEASURE_OUT) writeFileSync(process.env.CC_MEASURE_OUT, out);
    console.log(out);
  });
});
