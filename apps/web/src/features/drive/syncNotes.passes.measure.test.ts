import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CaseCaptureDB, closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { markKey, putMark, writeJourney, deriveJourney } from '@/features/cases/journey';
import { buildSampleCase } from '@/features/sample/build';
import { loadRecipe } from '@/features/sample/recipes';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { ALIVE_MS } from './driveCore';
import { HttpDrive } from './driveHttpFake';
import { makePhoto, pic } from './fakeDrive';
import { createDriveEngine, type DriveEngine } from './engine';
import type { PassReport } from './passReport';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.setConfig({ testTimeout: 300_000, hookTimeout: 60_000 });

/**
 * MEASUREMENT ONLY (docs/change-notes-sync-plan.md). Skipped unless CC_MEASURE=1:
 *   CC_MEASURE=1 CC_MEASURE_OUT=<file.json> npx vitest run src/features/drive/syncNotes.passes.measure.test.ts
 *
 * Two devices (two databases) run the REAL Drive engine and the REAL Google provider against the request-level fake Drive. For one tick of one step it records, request by request,
 * what the sending device uploads and what the receiving device downloads, and, with a made-up delay per request, where the time of a pass goes (the engine's own pass report).
 * The delays are assumptions (the fake has no network): they show the SHAPE, they are not measurements of a dentist's connection.
 */

const ON = process.env.CC_MEASURE === '1';

interface Req {
  method: string;
  path: string;
  up: number;
  down: number;
}
let seq = 0;
let drive: HttpDrive;
let clock = 10_000_000;
let reqs: Req[] = [];
let dbs: CaseCaptureDB[] = [];
let userIds: string[] = [];

const bodyBytes = (b: unknown): number => {
  if (b == null) return 0;
  if (typeof b === 'string') return Buffer.byteLength(b);
  const o = b as { size?: number; byteLength?: number };
  return o.size ?? o.byteLength ?? 0;
};
const meter = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
  const url = String(input);
  const res = await drive.fetch(input, init);
  let down = 0;
  try {
    down = (await res.clone().arrayBuffer()).byteLength;
  } catch {
    /* streamed */
  }
  reqs.push({ method: (init.method ?? 'GET').toUpperCase(), path: new URL(url).pathname.replace(/\/files\/[^/?]+/, '/files/<id>') + (new URL(url).searchParams.get('q') ? ' ?q' : '') + (new URL(url).searchParams.get('alt') === 'media' ? ' ?alt=media' : ''), up: bodyBytes(init.body), down });
  return res;
};

interface Device {
  db: CaseCaptureDB;
  engine: DriveEngine;
  reports(): PassReport[];
}

/** `own`: the device is the signed-in one (the app's global database, which the library step reads); the other device has a database of its own. */
async function device(name: string, own: boolean): Promise<Device> {
  let db: CaseCaptureDB;
  if (own) {
    userIds.push(`passes-measure-${name}-${++seq}-${Date.now()}`);
    db = await openUserDb(userIds[userIds.length - 1]!);
  } else {
    db = new CaseCaptureDB(`passes-measure-${name}-${++seq}-${Date.now()}`);
    await db.open();
    dbs.push(db);
  }
  const holder: { engine?: DriveEngine } = {};
  const provider = new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: meter as typeof fetch, sleep: async () => undefined, now: () => clock, onRequest: (n) => holder.engine?.noteRequest(n) });
  const engine = createDriveEngine({
    db,
    provider,
    refreshAuth: async () => undefined,
    now: () => clock,
    isOnline: () => true,
    onStatus: () => undefined,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    random: () => 1,
    restore: { isOpen: () => false, mayReplaceOpen: () => true, labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }), placeholder: () => pic(1, 'image/png'), onDone: () => undefined },
  });
  holder.engine = engine;
  engine.start();
  return { db, engine, reports: () => engine.reports() };
}

const tick = async (d: Device, id: string): Promise<void> => {
  const row = (await d.db.cases.get(id))!;
  const c = structuredClone(row);
  const view = deriveJourney(c, BUILT_IN_SPECIALTIES[c.specialty]!);
  const step = view.stages.flatMap((s) => s.steps.map((x) => ({ stageId: s.id, text: x.text }))).find((s) => !c.journey?.marks?.[markKey(s.stageId, s.text)]);
  if (step) writeJourney(c, putMark(c.journey, markKey(step.stageId, step.text), { s: 'done', at: clock }, clock));
  else c.patient = { ...c.patient, cc: `${c.patient.cc}.` };
  clock += 1;
  await d.db.cases.put({ ...c, updatedAt: clock });
};

const sum = (xs: Req[]) => ({ requests: xs.length, up: xs.reduce((n, r) => n + r.up, 0), down: xs.reduce((n, r) => n + r.down, 0) });
const mark = () => reqs.length;
const since = (i: number) => reqs.slice(i);
const tidy = (xs: Req[]) => xs.map((r) => `${r.method} ${r.path} up ${r.up} down ${r.down}`);

async function sample(photos: number, big: boolean): Promise<{ c: CaseRecord; photos: ReturnType<typeof makePhoto>[] }> {
  const recipe = (await loadRecipe(big ? 'fullrehab' : 'ortho'))!;
  const c = await buildSampleCase(recipe, { lang: 'en', now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` });
  delete c.sample;
  c.id = 'c1';
  c.syncId = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
  c.updatedAt = 5000;
  c.createdAt = 1;
  c.countedAt = null;
  return { c, photos: Array.from({ length: photos }, (_, i) => makePhoto('c1', i + 1)) };
}

beforeEach(() => {
  drive = new HttpDrive();
  clock = 10_000_000;
  reqs = [];
});
afterEach(async () => {
  closeUserDb();
  for (const u of userIds) await deleteUserDb(u);
  userIds = [];
  for (const d of dbs) {
    d.close();
    await d.delete();
  }
  dbs = [];
});

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!ON)('MEASURE: Drive requests, bytes and time for one tick', () => {
  it('measures', async () => {
    const result: Record<string, unknown> = {};
    for (const [label, big, nPhotos] of [['typical case (ortho sample, 13 photos)', false, 13], ['large case (fullrehab sample, 60 photos)', true, 60]] as const) {
      drive = new HttpDrive();
      clock = 10_000_000;
      reqs = [];
      const A = await device('A', true);
      const B = await device('B', false);
      const { c, photos } = await sample(nPhotos, big);
      await A.db.cases.put(c);
      await A.db.photos.bulkPut(photos);
      const rows: Record<string, unknown> = {};

      // A: the first pass sends everything
      let m = mark();
      await A.engine.runPass();
      rows['A first pass (case + all pictures go up)'] = sum(since(m));

      // B: the first pass brings everything
      m = mark();
      await B.engine.restoreNow();
      rows['B first pass (case + pictures come down)'] = { ...sum(since(m)), listsCase: !!(await B.db.cases.get('c1')) };

      // A: one tick, 20 s later (the usual quiet pass)
      await tick(A, 'c1');
      clock += 20_000;
      m = mark();
      await A.engine.runPass();
      rows['A sends one tick (steady state)'] = { ...sum(since(m)), calls: tidy(since(m)) };
      const caseBytes = since(m).find((r) => r.method === 'PATCH')?.up ?? 0;

      // B: the targeted look (the beat named the case)
      const aRow = (await A.db.cases.get('c1'))!;
      m = mark();
      B.engine.lookNow({ targets: { cases: [{ code: c.syncId!, at: aRow.updatedAt }], library: false } });
      await vi.waitFor(async () => {
        if ((await B.db.cases.get('c1'))!.updatedAt !== aRow.updatedAt) throw new Error('not yet');
      }, { timeout: 20_000 });
      await settle();
      rows['B hears "case changed" and looks at just that case (targeted)'] = { ...sum(since(m)), calls: tidy(since(m)) };

      // A: another tick, but 3+ minutes after the last real check (the folders are asked about again)
      await tick(A, 'c1');
      clock += ALIVE_MS + 1_000;
      m = mark();
      await A.engine.runPass();
      rows['A sends one tick after 3 minutes (folders asked again)'] = { ...sum(since(m)), calls: tidy(since(m)) };

      // B: the ordinary look (no names: Drive is listed, the changed case is fetched)
      const aRow2 = (await A.db.cases.get('c1'))!;
      m = mark();
      B.engine.lookNow({});
      await vi.waitFor(async () => {
        if ((await B.db.cases.get('c1'))!.updatedAt !== aRow2.updatedAt) throw new Error('not yet');
      }, { timeout: 20_000 });
      await settle();
      rows['B ordinary look (the regular look, nothing named)'] = { ...sum(since(m)), calls: tidy(since(m)) };

      // A: "Sync now" after a tick (the dentist pressed it)
      await tick(A, 'c1');
      clock += 5_000;
      m = mark();
      await A.engine.runNow();
      rows['A "Sync now" after one tick'] = { ...sum(since(m)), calls: tidy(since(m)) };

      // where the time goes, with an assumed delay per request
      const timing: Record<string, unknown> = {};
      for (const latency of [0, 120, 400, 900]) {
        drive.latency = latency;
        // sender
        await tick(A, 'c1');
        clock += 20_000;
        const t0 = performance.now();
        await A.engine.runPass();
        const wallA = performance.now() - t0;
        const repA = A.reports()[0]!;
        // receiver (targeted)
        const target = (await A.db.cases.get('c1'))!;
        const t1 = performance.now();
        B.engine.lookNow({ targets: { cases: [{ code: c.syncId!, at: target.updatedAt }], library: false } });
        await vi.waitFor(async () => {
          if ((await B.db.cases.get('c1'))!.updatedAt !== target.updatedAt) throw new Error('not yet');
        }, { timeout: 60_000 });
        const wallB = performance.now() - t1;
        await settle(100);
        const repB = B.reports()[0]!;
        timing[`${latency} ms per request`] = {
          senderWallMs: Math.round(wallA),
          senderStages: repA.stages.map((s) => `${s.stage} ${Math.round(s.ms)} ms (${s.requests} req)`),
          senderRequests: repA.requests,
          receiverWallMs: Math.round(wallB),
          receiverStages: repB.stages.map((s) => `${s.stage} ${Math.round(s.ms)} ms (${s.requests} req)`),
          receiverRequests: repB.requests,
        };
      }
      drive.latency = 0;
      rows['time (fake network delay per request; the work on the device is real)'] = timing;

      const file = drive.live('case')[0];
      rows['the case file in Drive'] = { bytes: file?.content.length ?? 0, gzip: file ? gzipSync(file.content).length : 0, patchBodyBytes: caseBytes };
      result[label] = rows;
      A.engine.stop();
      B.engine.stop();
    }
    const out = JSON.stringify(result, null, 2);
    if (process.env.CC_MEASURE_OUT) writeFileSync(process.env.CC_MEASURE_OUT, out);
    console.log(out);
  });
});
