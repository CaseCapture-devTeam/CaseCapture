// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { LIVE_MIRROR_MAX_CHUNKS, liveMessageSchema, liveMirrorSchema, type LiveMirror } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import type { MirrorResult } from '@/features/drive/restore';
import { parseCaseBackup, type CaseBackupFile } from '@/features/drive/serialize';
import { CaseCaptureDB } from '@/storage/db';
import { MIRROR_DRIVE_LOOK_COOLDOWN_MS, MIRROR_GAP_MS, createMirror, createMirrorStore, type Mirror, type MirrorDeps } from './mirror';
import { NO_KEY, makeAccountKey, makeClock, makeLine, type KeyDeps } from './mirrorRig';

vi.setConfig({ testTimeout: 60000 });

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
let n = 0;
let dbs: CaseCaptureDB[] = [];

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const d of dbs) {
    d.close();
    await d.delete();
  }
  dbs = [];
});

async function newDb(): Promise<CaseCaptureDB> {
  const d = new CaseCaptureDB(`mirror-test-${++n}`);
  await d.open();
  dbs.push(d);
  return d;
}

interface Dev {
  id: string;
  db: CaseCaptureDB;
  mirror: Mirror;
  store: ReturnType<typeof createMirrorStore>;
  applied: CaseBackupFile[];
  asked: { code: string; at: number }[][];
  result: { value: MirrorResult };
}

/** One device: its own database, a mirror wired to the fake line and the clock. */
async function device(id: string, key: KeyDeps, clock: ReturnType<typeof makeClock>, line: ReturnType<typeof makeLine>, over: Partial<MirrorDeps> = {}): Promise<Dev> {
  const db = await newDb();
  const store = createMirrorStore();
  const applied: CaseBackupFile[] = [];
  const asked: { code: string; at: number }[][] = [];
  const result = { value: 'applied' as MirrorResult };
  const mirror = createMirror({
    getDb: () => db,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    deviceId: async () => id,
    ...key,
    sendFrame: (frame) => line.send(id, frame),
    apply: async (file) => {
      applied.push(file);
      return { result: result.value, savedAt: file.case.updatedAt };
    },
    askDrive: (cases) => void asked.push(cases),
    store,
    ...over,
  });
  line.join({ id, receive: (msg) => mirror.receive(msg), idle: () => mirror.idle() });
  mirror.setLine(true, true);
  return { id, db, mirror, store, applied, asked, result };
}

/** The case on the sending device at `at`, and an older version (1000) of it on the others. */
const seed = async (from: Dev, others: Dev[], over: Partial<CaseRecord> = {}, at = 2_000): Promise<CaseRecord> => {
  const c = makeCase('c1', at, { syncId: CODE, ...over });
  await from.db.cases.put(c);
  for (const d of others) await d.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
  return c;
};

describe('the instant mirror: what goes out', () => {
  it('is the case file Drive would get, without any picture bytes, and nothing readable outside the fixed envelope', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed(a, [b], { patient: { ...makeCase('x').patient, name: 'MARKER-PATIENT-NAME' }, notes: { ...makeCase('x').notes, general: 'MARKER-NOTE' } as CaseRecord['notes'] });
    // A picture whose bytes carry a marker: only its details may travel.
    const photo = makePhoto('c1', 0);
    (photo.blob as unknown as { bytes: string }).bytes = 'MARKER-PHOTO-BYTES';
    (photo.thumb as unknown as { bytes: string }).bytes = 'MARKER-THUMB-BYTES';
    await a.db.photos.put(photo);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();

    expect(b.applied).toHaveLength(1);
    const text = JSON.stringify(b.applied[0]);
    expect(text).toContain('MARKER-PATIENT-NAME'); // (the receiver opened it: the case is in there)
    expect(text).not.toContain('MARKER-PHOTO-BYTES');
    expect(text).not.toContain('MARKER-THUMB-BYTES');
    expect(text).not.toContain('data:');
    expect(b.applied[0]!.photos).toHaveLength(1);
    expect(b.applied[0]!.photos[0]).not.toHaveProperty('blob');
    expect(b.applied[0]!.photos[0]).not.toHaveProperty('thumb');
    expect(b.applied[0]!.photos[0]).not.toHaveProperty('orig');
    expect(b.applied[0]!.case).not.toHaveProperty('driveSyncedAt');

    // PRIVACY: every frame the client sent and every frame the line relayed holds only the fixed envelope; no marker, no structure of the case.
    expect(line.frames.length).toBeGreaterThan(0);
    for (const frame of [...line.frames, ...line.relayed]) {
      for (const marker of ['MARKER', 'patient', 'findings', 'notes', 'general', 'steps', 'specialty', 'endo', '"case"', 'photos']) expect(frame, marker).not.toContain(marker);
      const parsed = JSON.parse(frame) as Record<string, unknown>;
      expect(Object.keys(parsed).every((k) => ['type', 'box', 'code', 'at', 'from', 'n', 'id'].includes(k))).toBe(true);
      expect(parsed.code).toBe(CODE);
      expect(typeof parsed.box).toBe('string');
      expect(/^[A-Za-z0-9_-]+$/.test(parsed.box as string)).toBe(true);
      expect(liveMirrorSchema.safeParse(parsed).success).toBe(true);
    }
  });

  it('PRIVACY: a marker patient name, note and tooth finding appear in no frame, whole or split in parts', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line, { chunkChars: 700 });
    const b = await device('devB0000001', key, clock, line);
    const base = makeCase('x');
    await seed(a, [b], {
      patient: { ...base.patient, name: 'ZZ-Marker-Patient' },
      notes: { ...base.notes, general: 'ZZ-Marker-Note' } as CaseRecord['notes'],
      findings: [{ id: 'f1', tooth: 16, text: 'ZZ-Marker-Finding' } as unknown as CaseRecord['findings'][number]],
    });
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(b.applied).toHaveLength(1);
    expect(line.frames.length).toBeGreaterThan(1); // (split in several messages)
    const everything = [...line.frames, ...line.relayed].join('\n');
    expect(everything).not.toContain('ZZ-Marker');
    expect(everything).not.toMatch(/Marker|Patient|Finding/i);
    // The parts joined together are still unreadable text (a locked box), not JSON.
    const parts = line.frames.map((f) => (JSON.parse(f) as LiveMirror).box).join('');
    expect(() => JSON.parse(parts)).toThrow();
    expect(JSON.stringify(b.applied[0])).toContain('ZZ-Marker-Finding');
  });

  it('round trip: locked, split into parts, put together in ANY order, opened, and read by the Drive parser', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line, { chunkChars: 900 });
    const b = await device('devB0000001', key, clock, line);
    const c = await seed(a, [b], { doctor: 'Dr Mirror' });
    line.held = [];
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await a.mirror.idle();
    expect(line.held!.length).toBeGreaterThan(1);
    expect(line.held!.length).toBeLessThanOrEqual(LIVE_MIRROR_MAX_CHUNKS);
    await line.release((i) => -i); // reversed
    expect(b.applied).toHaveLength(1);
    expect(b.applied[0]!.case.doctor).toBe('Dr Mirror');
    expect(b.applied[0]!.case.updatedAt).toBe(c.updatedAt);
    // It reads as a Drive case file does (the same tolerant parser).
    expect(parseCaseBackup(JSON.parse(JSON.stringify(b.applied[0]))).ok).toBe(true);
    expect(a.applied).toHaveLength(0); // never back to the sender
  });

  it('a case that needs more than four parts is not mirrored (Drive carries it)', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line, { chunkChars: 100 });
    const b = await device('devB0000001', key, clock, line);
    await seed(a, [b]);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(line.frames).toHaveLength(0);
    expect(b.applied).toHaveLength(0);
  });

  it('coalesces: at most one mirror per case per 400 ms, always the latest state', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed(a, [b], { doctor: 'one' }, 2_000);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(b.applied.map((f) => f.case.doctor)).toEqual(['one']);
    // Three more saves inside the gap: they become ONE message, sent when the gap is over, with the newest state.
    for (const [i, name] of ['two', 'three', 'four'].entries()) {
      await a.db.cases.update('c1', { doctor: name, updatedAt: 2_100 + i });
      a.mirror.afterSave('c1');
      await clock.advance(50);
    }
    await line.idle();
    expect(b.applied).toHaveLength(1); // (nothing yet: the gap is not over)
    await clock.advance(MIRROR_GAP_MS);
    await line.idle();
    expect(b.applied.map((f) => f.case.doctor)).toEqual(['one', 'four']);
    expect(line.frames).toHaveLength(2);
  });

  it('nothing is queued while the line is closed, and nothing is sent to a server that did not say it relays the mirror', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed(a, [b]);
    a.mirror.setLine(false, false);
    a.mirror.afterSave('c1');
    expect(clock.pending()).toBe(0);
    await clock.advance(1000);
    expect(line.frames).toHaveLength(0);
    a.mirror.setLine(true, false); // an older server: its hello had no `mirror: true`
    a.mirror.afterSave('c1');
    expect(clock.pending()).toBe(0);
    expect(line.frames).toHaveLength(0);
    // The line comes back later: it does not send what happened meanwhile (Drive carried it); the next save is mirrored.
    a.mirror.setLine(true, true);
    await clock.advance(1000);
    expect(line.frames).toHaveLength(0);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await a.mirror.idle();
    expect(line.frames).toHaveLength(1);
  });

  it('a device without the account key sends nothing and says so', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', NO_KEY, clock, line);
    const b = await device('devB0000001', await makeAccountKey(), clock, line);
    await seed(a, [b]);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(line.frames).toHaveLength(0);
    expect(a.store.getState().key).toBe('no');
  });

  it('a case without an anonymous code, or one that is not on the device, is not mirrored', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    await device('devB0000001', key, clock, line);
    await a.db.cases.put(makeCase('c1', 2_000, { syncId: undefined }));
    a.mirror.afterSave('c1');
    a.mirror.afterSave('gone');
    await clock.advance(0);
    expect(line.frames).toHaveLength(0);
  });

  it('stays inside its own cap: a burst beyond 15 messages is dropped, not queued', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    await device('devB0000001', key, clock, line);
    for (let i = 0; i < 30; i++) await a.db.cases.put(makeCase(`k${i}`, 2_000, { syncId: `3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c${String(i).padStart(4, '0')}` }));
    for (let i = 0; i < 30; i++) a.mirror.afterSave(`k${i}`);
    await clock.advance(0);
    await line.idle();
    expect(line.frames).toHaveLength(15);
  });
});

describe('the instant mirror: what comes in', () => {
  async function pair(chunkChars?: number) {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line, chunkChars ? { chunkChars } : {});
    const b = await device('devB0000001', key, clock, line);
    await a.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    return { clock, line, key, a, b };
  }
  const edit = async (a: Dev, patch: Partial<CaseRecord>, at: number) => a.db.cases.update('c1', { ...patch, updatedAt: at });

  it('a wrong key opens nothing: a device with another lock (or none) applies nothing', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', await makeAccountKey(0), clock, line);
    const other = await device('devB0000001', await makeAccountKey(1), clock, line); // another account lock
    const none = await device('devC0000001', NO_KEY, clock, line);
    for (const d of [a, other, none]) await d.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, { doctor: 'secret' }, 2_000);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(other.applied).toHaveLength(0);
    expect(none.applied).toHaveLength(0);
  });

  it('ignores its own message (the same device id), an unknown case, and a version that is not newer, without opening them', async () => {
    const { clock, line, a, b } = await pair();
    const unlock = vi.fn(async () => null);
    const c = await device('devC0000001', await makeAccountKey(), clock, line, { unlock });
    await c.db.cases.put(makeCase('other', 1_000, { syncId: 'a1b2c3d4-0000-4000-8000-000000000001' }));
    await edit(a, { doctor: 'one' }, 2_000);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(b.applied).toHaveLength(1);
    expect(unlock).not.toHaveBeenCalled(); // device C has no such case: nothing was opened
    // The same message again (a duplicate) and an older one: b already has this version.
    await b.db.cases.update('c1', { updatedAt: 2_000 });
    const frame = JSON.parse(line.frames[0]!) as LiveMirror;
    await b.mirror.receive(liveMessageSchema.parse(frame) as LiveMirror);
    await b.mirror.receive(liveMessageSchema.parse({ ...frame, at: 1_500 }) as LiveMirror);
    expect(b.applied).toHaveLength(1);
    // Its own message coming back from a line that should not have sent it.
    await a.mirror.receive(liveMessageSchema.parse(frame) as LiveMirror);
    expect(a.applied).toHaveLength(0);
  });

  it('drops a message whose opened content is not the case and version the envelope named', async () => {
    const { clock, line, a, b } = await pair();
    await edit(a, { doctor: 'one' }, 2_000);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(b.applied).toHaveLength(1);
    const frame = JSON.parse(line.frames[0]!) as LiveMirror;
    b.applied.length = 0;
    await b.db.cases.update('c1', { updatedAt: 1_000 });
    // The envelope says a newer time than the locked content holds.
    await b.mirror.receive(liveMessageSchema.parse({ ...frame, at: 9_999 }) as LiveMirror);
    expect(b.applied).toHaveLength(0);
  });

  it('puts parts together only within 10 seconds; late parts never complete anything', async () => {
    const { clock, line, a, b } = await pair(900);
    await edit(a, { doctor: 'late' }, 2_000);
    line.held = [];
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await a.mirror.idle();
    const held = line.held!.splice(0);
    expect(held.length).toBeGreaterThan(1);
    line.held = null;
    // The first part arrives, the others only after the time is over.
    await b.mirror.receive(held[0]!.msg);
    await clock.advance(10_001);
    for (const h of held.slice(1)) await b.mirror.receive(h.msg);
    await line.idle();
    expect(b.applied).toHaveLength(0);
    // Inside the time, in any order, it works.
    for (const h of [...held].reverse()) await b.mirror.receive(h.msg);
    await line.idle();
    expect(b.applied).toHaveLength(1);
  });

  it('parts that do not belong together (another case or version under the same id) end the set', async () => {
    const { clock, line, a, b } = await pair(900);
    await edit(a, { doctor: 'x' }, 2_000);
    line.held = [];
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await a.mirror.idle();
    const held = line.held!.splice(0);
    line.held = null;
    await b.mirror.receive(held[0]!.msg);
    await b.mirror.receive({ ...held[1]!.msg, at: held[1]!.msg.at + 1 }); // same id, another version
    for (const h of held.slice(2)) await b.mirror.receive(h.msg);
    await line.idle();
    expect(b.applied).toHaveLength(0);
  });

  it('keeps only a few unfinished sets (the oldest is let go)', async () => {
    const { clock, line, a, b } = await pair(900);
    await edit(a, { doctor: 'x' }, 2_000);
    line.held = [];
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await a.mirror.idle();
    const held = line.held!.splice(0);
    line.held = null;
    const first = held[0]!.msg;
    await b.mirror.receive(first);
    // Nine other sets start; the first one is pushed out.
    for (let i = 0; i < 9; i++) await b.mirror.receive({ ...first, id: `Other${i}-_abcd` });
    for (const h of held.slice(1)) await b.mirror.receive(h.msg);
    await line.idle();
    expect(b.applied).toHaveLength(0);
  });

  it('asks Drive for the case (once, a moment later) when the copy lists other pictures; applies nothing itself', async () => {
    const { clock, line, a, b } = await pair();
    b.result.value = 'needs_drive';
    await edit(a, { doctor: 'photo added' }, 2_000);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(b.asked).toHaveLength(0);
    await edit(a, { doctor: 'photo added 2' }, 2_100);
    a.mirror.afterSave('c1');
    await clock.advance(MIRROR_GAP_MS);
    await line.idle();
    await clock.advance(3_100);
    expect(b.asked).toEqual([[{ code: CODE, at: 2_100 }]]);
  });

  it('does not ask Drive for the same case again within half a minute (the sender keeps editing a case whose pictures this device lacks)', async () => {
    const { clock, line, a, b } = await pair();
    b.result.value = 'needs_drive';
    for (const [i, at] of [2_000, 2_500, 3_000].entries()) {
      await edit(a, { doctor: `photo ${i}` }, at);
      a.mirror.afterSave('c1');
      await clock.advance(MIRROR_GAP_MS);
      await line.idle();
      await clock.advance(3_100);
    }
    expect(b.asked).toHaveLength(1);
    await clock.advance(MIRROR_DRIVE_LOOK_COOLDOWN_MS);
    await edit(a, { doctor: 'photo again' }, 4_000);
    a.mirror.afterSave('c1');
    await clock.advance(MIRROR_GAP_MS);
    await line.idle();
    await clock.advance(3_100);
    expect(b.asked).toHaveLength(2);
    expect(b.asked[1]).toEqual([{ code: CODE, at: 4_000 }]);
  });

  it('a device whose Drive is not connected (no way to apply) ignores the message without opening it', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const unlock = vi.fn(async () => null);
    const b = await device('devB0000001', key, clock, line, { apply: null, unlock });
    await a.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, { doctor: 'x' }, 2_000);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(unlock).not.toHaveBeenCalled();
  });

  it('shows how long the last change took to arrive', async () => {
    const { clock, line, a, b } = await pair();
    await edit(a, { doctor: 'timed' }, clock.now() - 1_500);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(b.store.getState().lastArrival?.afterMs).toBeGreaterThanOrEqual(1_500);
    expect(b.store.getState().key).toBe('yes');
  });
});
