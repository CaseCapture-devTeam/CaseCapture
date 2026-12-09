// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import type { LiveNotes } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { FakeDrive, makeCase } from '@/features/drive/fakeDrive';
import { MIRROR_BOOK_KEY } from '@/features/drive/mirrorBook';
import { NO_KEY, makeAccountKey, makeClock, makeLine, type KeyDeps } from '@/features/live/mirrorRig';
import { CaseCaptureDB } from '@/storage/db';
import { takeSaveStamp, type EditorAccess } from './bridge';
import { GAP_RETRY_MS, META_KEY, NOTES_GAP_MS, createNotes, type Notes, type SegmentPort } from './runtime';
import { SEGMENT_MERGE_AFTER_MS, SEGMENT_MERGE_MIN } from './runtime';
import { SEGMENT_WRITE_AFTER_MS } from './segments';
import { createNotesStore } from './store';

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
  takeSaveStamp('c1');
});

async function newDb(): Promise<CaseCaptureDB> {
  const d = new CaseCaptureDB(`notes-test-${++n}`);
  await d.open();
  dbs.push(d);
  return d;
}

interface Dev {
  id: string;
  db: CaseCaptureDB;
  notes: Notes;
  store: ReturnType<typeof createNotesStore>;
  asked: { code: string; at: number }[][];
  on: { value: boolean };
  /** The case open in the editor of this device (null: none). */
  open: { doc: CaseRecord | null; history: unknown[] };
  keyProblems: { count: number };
}

function device(id: string, key: KeyDeps, clock: ReturnType<typeof makeClock>, line: ReturnType<typeof makeLine>, port: SegmentPort | null = null, over: { typing?: () => boolean } = {}): Promise<Dev> {
  return (async () => {
    const db = await newDb();
    const store = createNotesStore();
    const asked: { code: string; at: number }[][] = [];
    const on = { value: true };
    const open: Dev['open'] = { doc: null, history: [] };
    const keyProblems = { count: 0 };
    const editor: EditorAccess = {
      openId: () => open.doc?.id ?? null,
      current: () => open.doc,
      replaceOpen: (cid, doc) => {
        if (open.doc?.id !== cid) return false;
        open.doc = doc;
        return true;
      },
    };
    const notes = createNotes({
      getDb: () => db,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      deviceId: async () => id,
      ...key,
      sendFrame: (frame) => line.send(id, frame),
      enabled: () => on.value,
      editor: () => editor,
      askDrive: (cases) => void asked.push(cases),
      segments: () => port,
      keyProblem: () => void keyProblems.count++,
      ...over,
      store,
    });
    line.join({ id, receive: (msg) => notes.receive(msg as unknown as LiveNotes), idle: () => notes.idle() });
    notes.setLine(true, true);
    return { id, db, notes, store, asked, on, open, keyProblems };
  })();
}

/** The case on every device at the start: matched with Drive (clean). */
async function seed(devs: Dev[], over: Partial<CaseRecord> = {}): Promise<void> {
  const one = makeCase('c1', 1_000, { syncId: CODE, driveSyncedAt: 1_000, journey: { v: 1 }, ...over });
  for (const d of devs) await d.db.cases.put(structuredClone(one));
}

/** The dentist's action on a device: the notes are made, and the save follows (as the editor does 0.6 s later). */
async function edit(d: Dev, clock: ReturnType<typeof makeClock>, change: (c: CaseRecord) => void): Promise<CaseRecord> {
  const row = (await d.db.cases.get('c1'))!;
  const before = structuredClone(d.open.doc ?? row);
  const after = structuredClone(before);
  change(after);
  if (d.open.doc) d.open.doc = after;
  d.notes.changed(before, after);
  const mark = d.notes.flushStart('c1');
  const stamp = takeSaveStamp('c1');
  after.updatedAt = stamp ?? clock.now();
  await d.db.cases.put({ ...after, driveFolderId: row.driveFolderId ?? null, driveSyncedAt: row.driveSyncedAt ?? null });
  d.notes.flushed('c1', mark);
  // (the notes are written down, and the send and segment timers are set)
  await d.notes.idle();
  return after;
}

const tickStep = (c: CaseRecord, key = 'p:0|scaling', at = 5_000): void => {
  c.journey = { v: 1, ...(c.journey ?? {}), marks: { ...(c.journey?.marks ?? {}), [key]: { s: 'done', at } } };
};

async function settleAll(clock: ReturnType<typeof makeClock>, line: ReturnType<typeof makeLine>, ms = NOTES_GAP_MS): Promise<void> {
  await clock.advance(ms);
  await line.idle();
}

describe('change notes: one tick from one device to the other', () => {
  it('travels as a few small locked notes, the other device holds it at once, stamped like a mirrored copy (nothing to download later)', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    const sent = await edit(a, clock, (c) => tickStep(c));
    await settleAll(clock, line);
    await a.notes.idle();

    const got = (await b.db.cases.get('c1'))!;
    expect(got.journey?.marks?.['p:0|scaling']).toEqual({ s: 'done', at: 5_000 });
    // The version Google Drive will show for the edit is the very one the other device holds: nothing to download.
    expect(got.updatedAt).toBe(sent.updatedAt);
    expect(got.driveSyncedAt).toBe(sent.updatedAt);
    expect(got.dirty).toBe(0);
    expect(((await b.db.kv.get(MIRROR_BOOK_KEY))?.value as Record<string, { at: number }>).c1.at).toBe(sent.updatedAt);
    // The sender: the edit is saved and waits for Drive as always.
    expect((await a.db.cases.get('c1'))!.dirty).toBe(1);
    // One small message.
    expect(line.frames).toHaveLength(1);
    expect(line.frames[0]!.length).toBeLessThan(1000);
    expect(b.store.getState().stats).toMatchObject({ received: 1, applied: 1, checked: 1, mismatches: 0 });
    expect(b.store.getState().arrivals[0]).toMatchObject({ how: 'note' });
    expect(a.store.getState().stats).toMatchObject({ made: 1, sent: 1 });
  });

  it('the editor skips the whole-case copy for a save that notes carried, and only for that', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    await device('devB0000001', key, clock, line);
    await seed([a]);
    await edit(a, clock, (c) => tickStep(c));
    expect(a.notes.coversSave('c1')).toBe(true);
    expect(a.notes.coversSave('c1')).toBe(false); // (answers once)
    // a change notes cannot carry (the trash, a charge, sharing...) also needs the whole-case copy
    await edit(a, clock, (c) => {
      tickStep(c, 'p:0|polish');
      c.teamCharge = { at: 1 } as unknown as CaseRecord['teamCharge'];
    });
    expect(a.notes.coversSave('c1')).toBe(false);
    await edit(a, clock, (c) => void (c.exportedAt = 7));
    expect(a.notes.coversSave('c1')).toBe(false);
    // nothing changed in a way notes carry: the whole case, as before
    expect(a.notes.coversSave('c1')).toBe(false);
  });

  it('PRIVACY: a marker name and note appear in no frame; the envelope is fixed', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    await edit(a, clock, (c) => {
      c.patient = { ...c.patient, name: 'ZZ-Marker-Patient', cc: 'ZZ-Marker-Complaint' };
      tickStep(c);
    });
    await settleAll(clock, line);
    expect((await b.db.cases.get('c1'))!.patient.name).toBe('ZZ-Marker-Patient');
    // Privacy is about the unencrypted envelope; the locked box is random-looking base64url and may contain any substring by chance.
    const envelope = [...line.frames, ...line.relayed]
      .map((f) => { const { box, ...rest } = JSON.parse(f) as Record<string, unknown>; return JSON.stringify(rest); })
      .join('\n');
    expect(envelope).not.toMatch(/Marker|patient|journey|marks|scaling/i);
    for (const frame of line.frames) {
      const parsed = JSON.parse(frame) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual(['box', 'code', 'first', 'from', 'last', 'type']);
      expect(parsed.code).toBe(CODE);
      expect(/^[A-Za-z0-9_-]+$/.test(parsed.box as string)).toBe(true);
    }
  });

  it('several quick edits go out as ONE message, numbered without a gap', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    for (let i = 0; i < 5; i++) await edit(a, clock, (c) => tickStep(c, `p:0|step${i}`, 5_000 + i));
    await settleAll(clock, line);
    expect(line.frames).toHaveLength(1);
    expect(JSON.parse(line.frames[0]!)).toMatchObject({ first: 1, last: 5 });
    expect(Object.keys((await b.db.cases.get('c1'))!.journey!.marks!)).toHaveLength(5);
    expect(b.store.getState().stats.checked).toBe(1);
  });

  it('a device without the account key sends nothing and says why', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', NO_KEY, clock, line);
    const b = await device('devB0000001', await makeAccountKey(), clock, line);
    await seed([a, b]);
    await edit(a, clock, (c) => tickStep(c));
    await settleAll(clock, line);
    await a.notes.idle();
    expect(line.frames).toHaveLength(0);
    expect(a.store.getState().stats.skipped.noKey).toBeGreaterThan(0);
    expect(a.store.getState().state).toBe('noKey');
    expect((await b.db.cases.get('c1'))!.journey?.marks).toBeUndefined();
  });
});

describe('what the receiving device does with the case', () => {
  it('a case that is open in the editor gets the notes in the open copy, without a bar, and in the stored copy', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    b.open.doc = structuredClone((await b.db.cases.get('c1'))!);
    await edit(a, clock, (c) => tickStep(c));
    await settleAll(clock, line);
    expect(b.open.doc!.journey?.marks?.['p:0|scaling']).toBeDefined();
    expect((await b.db.cases.get('c1'))!.journey?.marks?.['p:0|scaling']).toBeDefined();
    expect(b.store.getState().stats).toMatchObject({ applied: 1, mismatches: 0 });
  });

  it('while the dentist is typing, a note waits for a calm moment (a word is never replaced as it is typed)', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const typing = { now: true };
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line, null, { typing: () => typing.now });
    await seed([a, b]);
    b.open.doc = structuredClone((await b.db.cases.get('c1'))!);
    await edit(a, clock, (c) => tickStep(c));
    await clock.advance(NOTES_GAP_MS + 10);
    await clock.advance(500);
    expect(b.open.doc!.journey?.marks).toBeUndefined();
    typing.now = false;
    // the calm moment arrives on its own timers: keep time moving until the note is in (a loaded machine needs a few rounds)
    await vi.waitFor(
      async () => {
        await clock.advance(1_000);
        await b.notes.idle();
        expect(b.open.doc!.journey?.marks?.['p:0|scaling']).toBeDefined();
      },
      { timeout: 10_000, interval: 25 },
    );
  });

  it('a case with unsent work of its own stays waiting and becomes newer than the sender\'s version (so the merged copy is what Drive ends with)', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    // B has its own unsent edit
    await b.db.cases.update('c1', { updatedAt: 3_000, doctor: 'mine' });
    clock.set(clock.now() + 10_000);
    const sent = await edit(a, clock, (c) => tickStep(c));
    await settleAll(clock, line);
    const got = (await b.db.cases.get('c1'))!;
    expect(got.doctor).toBe('mine');
    expect(got.journey?.marks?.['p:0|scaling']).toBeDefined();
    expect(got.updatedAt).toBeGreaterThan(sent.updatedAt); // (a new version of its own: one past both, never the sender's number for different content)
    expect(got.driveSyncedAt).toBe(1_000);
    expect(got.dirty).toBe(1);
    expect(await b.db.kv.get(MIRROR_BOOK_KEY)).toBeUndefined();
  });

  it('a case this device does not hold is skipped, the number still counts, and nothing is created', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a]);
    await edit(a, clock, (c) => tickStep(c));
    await settleAll(clock, line);
    expect(await b.db.cases.count()).toBe(0);
    expect(b.store.getState().stats.unknownCase).toBe(1);
    expect((await b.db.kv.get(META_KEY))!.value).toMatchObject({ vv: { devA0000001: 1 } });
  });

  it('the fingerprint check: a case that is not what the sender holds is asked for from Google Drive', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    // B's copy was changed behind the notes' back (something the notes do not know about)
    await b.db.cases.update('c1', { doctor: 'changed elsewhere', patient: { ...makeCase('x').patient, cc: 'not what A has' } });
    const sent = await edit(a, clock, (c) => tickStep(c));
    await settleAll(clock, line);
    expect(b.store.getState().stats).toMatchObject({ mismatches: 1, fallbacks: 1 });
    expect(b.asked).toEqual([[{ code: CODE, at: sent.updatedAt }]]);
  });

  it('a switch that is off: nothing is made, nothing is skipped on the save, nothing is applied', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    a.on.value = false;
    await edit(a, clock, (c) => tickStep(c));
    expect(a.notes.coversSave('c1')).toBe(false);
    expect(takeSaveStamp('c1')).toBeNull();
    await settleAll(clock, line);
    expect(line.frames).toHaveLength(0);
    // and a device that has it off ignores what it gets
    a.on.value = true;
    b.on.value = false;
    await edit(a, clock, (c) => tickStep(c, 'p:0|polish'));
    await settleAll(clock, line);
    await b.notes.idle();
    expect((await b.db.cases.get('c1'))!.journey?.marks).toBeUndefined();
  });
});

describe('devices that missed notes catch up from Google Drive', () => {
  const portOf = (drive: FakeDrive): SegmentPort => ({
    put: (seg, json) => drive.putNoteSegment(seg, json),
    list: () => drive.listNoteSegments(),
    get: (id) => drive.getNoteSegment(id),
    remove: (ids) => drive.deleteNoteSegments(ids),
  });

  it('a lost message shows as a gap at the next one; the missing notes are read from the segment', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const drive = new FakeDrive();
    drive.noteClock = clock.now;
    const a = await device('devA0000001', key, clock, line, portOf(drive));
    const b = await device('devB0000001', key, clock, line, portOf(drive));
    await seed([a, b]);
    // B hears the first message so that it knows A
    await edit(a, clock, (c) => tickStep(c, 'p:0|one', 1));
    await settleAll(clock, line);
    // the second message is lost on the way
    line.lose = true;
    await edit(a, clock, (c) => tickStep(c, 'p:0|two', 2));
    await settleAll(clock, line);
    line.lose = false;
    await edit(a, clock, (c) => tickStep(c, 'p:0|three', 3));
    await settleAll(clock, line);
    await b.notes.idle();
    const marks = () => Object.keys((b.db.cases.get('c1') as unknown as { journey?: { marks?: object } }).journey?.marks ?? {});
    void marks;
    let got = (await b.db.cases.get('c1'))!;
    expect(Object.keys(got.journey!.marks!).sort()).toEqual(['p:0|one', 'p:0|three']);
    expect(b.store.getState().stats.gaps).toBe(1);
    // the segment is written a few seconds after the notes were made; B looks after the gap
    await clock.advance(SEGMENT_WRITE_AFTER_MS);
    await a.notes.idle();
    expect(drive.noteSegments.size).toBeGreaterThan(0);
    // (the first look after the gap found nothing yet: the next one comes 20 s later)
    await clock.advance(GAP_RETRY_MS[0] + 1_000);
    await line.idle();
    await b.notes.idle();
    got = (await b.db.cases.get('c1'))!;
    expect(Object.keys(got.journey!.marks!).sort()).toEqual(['p:0|one', 'p:0|three', 'p:0|two']);
    expect(b.store.getState().stats.fromDrive).toBeGreaterThan(0);
    expect(b.store.getState().lastCatchUp?.changes).toBeGreaterThan(0);
    // every note is also in the dentist's own Drive: readable there, like a case file
    const file = JSON.stringify([...drive.noteSegments.values()].map((v) => v.json));
    expect(file).toContain('journey');
  });

  it('a device that was off a whole day gets every change from the segments, in one look', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const drive = new FakeDrive();
    drive.noteClock = clock.now;
    const a = await device('devA0000001', key, clock, line, portOf(drive));
    const b = await device('devB0000001', key, clock, line, portOf(drive));
    await seed([a, b]);
    await edit(a, clock, (c) => tickStep(c, 'p:0|first', 1));
    await settleAll(clock, line);
    // B goes off
    b.notes.setLine(false, false);
    line.setOpen('devB0000001', false);
    for (let i = 0; i < 6; i++) {
      await edit(a, clock, (c) => {
        tickStep(c, `p:0|off${i}`, 10 + i);
        c.patient = { ...c.patient, cc: `typed ${i}` };
      });
      await clock.advance(NOTES_GAP_MS);
    }
    await clock.advance(86_400_000);
    await a.notes.idle();
    expect(drive.noteSegments.size).toBeGreaterThan(0);
    const requestsBefore = drive.calls.length;
    // B is back
    line.setOpen('devB0000001', true);
    b.notes.setLine(true, true);
    await clock.advance(2_000);
    await b.notes.idle();
    const got = (await b.db.cases.get('c1'))!;
    expect(Object.keys(got.journey!.marks!)).toHaveLength(7);
    expect(got.patient.cc).toBe('typed 5');
    // one listing and the segments it lacks; no case file was downloaded
    expect(drive.calls.slice(requestsBefore).filter((c) => c.startsWith('getCase'))).toHaveLength(0);
    expect(drive.calls.slice(requestsBefore).filter((c) => c === 'listNoteSegments').length).toBeGreaterThanOrEqual(1);
  });

  it('many small old segments are merged into fewer files; a device that was off reads the merged ones and ends equal', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const drive = new FakeDrive();
    drive.noteClock = clock.now;
    const a = await device('devA0000001', key, clock, line, portOf(drive));
    const b = await device('devB0000001', key, clock, line, portOf(drive));
    await seed([a, b]);
    await edit(a, clock, (c) => tickStep(c, 'p:0|first', 1));
    await settleAll(clock, line);
    b.notes.setLine(false, false);
    line.setOpen('devB0000001', false);
    for (let i = 0; i < SEGMENT_MERGE_MIN + 3; i++) {
      await edit(a, clock, (c) => tickStep(c, `p:0|off${i}`, 10 + i));
      await clock.advance(SEGMENT_WRITE_AFTER_MS + 1_000);
    }
    await a.notes.idle();
    const before = drive.noteSegments.size;
    expect(before).toBeGreaterThanOrEqual(SEGMENT_MERGE_MIN);
    expect(await a.notes.compact()).toBe(0); // (too young to be merged)
    await clock.advance(SEGMENT_MERGE_AFTER_MS + 60_000);
    const merged = await a.notes.compact();
    expect(merged).toBeGreaterThanOrEqual(SEGMENT_MERGE_MIN);
    expect(drive.noteSegments.size).toBeLessThan(before / 2);
    // B comes back and reads the few merged files
    line.setOpen('devB0000001', true);
    b.notes.setLine(true, true);
    await clock.advance(2_000);
    await b.notes.idle();
    expect(Object.keys((await b.db.cases.get('c1'))!.journey!.marks!)).toHaveLength(SEGMENT_MERGE_MIN + 3 + 1);
    expect(b.store.getState().stats.segmentsRead).toBeLessThanOrEqual(drive.noteSegments.size);
  });

  it('what was made while the line was down is sent when it opens again', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    await edit(a, clock, (c) => tickStep(c, 'p:0|one', 1));
    await settleAll(clock, line);
    a.notes.setLine(false, false);
    line.setOpen('devA0000001', false);
    await edit(a, clock, (c) => tickStep(c, 'p:0|two', 2));
    await clock.advance(1_000);
    await a.notes.idle();
    expect((await b.db.cases.get('c1'))!.journey!.marks!['p:0|two']).toBeUndefined();
    line.setOpen('devA0000001', true);
    a.notes.setLine(true, true);
    await clock.advance(1_000);
    await line.idle();
    await b.notes.idle();
    expect((await b.db.cases.get('c1'))!.journey!.marks!['p:0|two']).toBeDefined();
  });
});

describe('a device that is closed in the middle of a save', () => {
  it('the notes are written down before they are sent; the case is put right from them when the app starts again', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    // the edit is noted and sent, but the app is closed before the case was saved
    const row = (await a.db.cases.get('c1'))!;
    const after = structuredClone(row);
    tickStep(after);
    a.notes.changed(row, after);
    await a.notes.idle();
    await settleAll(clock, line);
    expect((await a.db.cases.get('c1'))!.journey?.marks).toBeUndefined();
    expect((await b.db.cases.get('c1'))!.journey?.marks?.['p:0|scaling']).toBeDefined();
    expect(await a.db.noteLog.count()).toBe(1);
    // "restart": a new runtime over the same database
    a.notes.reset();
    const again = createNotes({
      getDb: () => a.db,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      deviceId: async () => 'devA0000001',
      ...key,
      sendFrame: () => false,
      enabled: () => true,
      askDrive: () => undefined,
      store: createNotesStore(),
    });
    expect(await again.recover()).toBe(1);
    expect((await a.db.cases.get('c1'))!.journey?.marks?.['p:0|scaling']).toBeDefined();
    expect(await again.recover()).toBe(0);
    // and it does not reuse a number
    const next = (await a.db.cases.get('c1'))!;
    const edited = structuredClone(next);
    tickStep(edited, 'p:0|polish', 6);
    again.changed(next, edited);
    await again.idle();
    expect((await a.db.noteLog.toArray()).map((r) => [r.first, r.last])).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('notes that could not be written down are not sent, and the whole-case copy carries the change', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await seed([a, b]);
    // warm up so that the device is ready, then make the write fail
    await edit(a, clock, (c) => tickStep(c, 'p:0|one', 1));
    await settleAll(clock, line);
    const spy = vi.spyOn(a.db.noteLog, 'bulkPut').mockRejectedValueOnce(new Error('disk full'));
    await edit(a, clock, (c) => tickStep(c, 'p:0|two', 2));
    await a.notes.idle();
    await settleAll(clock, line);
    spy.mockRestore();
    expect(a.notes.coversSave('c1')).toBe(false);
    expect(a.store.getState().stats.skipped.failed).toBe(1);
    expect(line.frames).toHaveLength(1); // (only the first)
  });
});
