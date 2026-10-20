import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { liveMessageSchema, type LiveMirror } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PhotoRecord, Tag } from '@/domain/types';
import { deleteCaseForever, saveCase, trashCase } from '@/features/cases/repo';
import { tombstoneId } from '@/domain/types';
import { noteChipChanges } from '@/features/cases/chipLog';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import { upgradeRows } from '@/features/cases/cycle/upgradeRows';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { addStage, cycleMark, deriveJourney, pruneMarks, removeStage, setAddedSteps, writeJourney } from '@/features/cases/journey';
import { CaseCaptureDB, closeUserDb, db, deleteUserDb, openUserDb, userDbName } from '@/storage/db';
import { createMirror, createMirrorStore, type Mirror } from '@/features/live/mirror';
import { createNotes, type Notes } from '@/features/syncnotes/runtime';
import { createNotesStore } from '@/features/syncnotes/store';
import { applyEntries } from '@/features/team/lead/apply';
import type { JournalEntry } from '@/features/team/journal';
import type { StampedRow } from '@/features/team/pull';
import { chipKey } from '@/lib/chipAlias';
import { NO_KEY, makeAccountKey, makeLine, type KeyDeps } from '@/features/live/mirrorRig';
import { createDriveEngine, type DriveEngine } from './engine';
import { demoteUnconfirmed } from './mirrorBook';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { ensureFullPhotos, setFullPhotoSource } from './fullPhotos';
import { ServerError } from './provider';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The owner's rule, with three devices of one dentist and one Drive: "every action of one account must be the same on all its devices". When two devices
 * both change the same case before they have looked at each other, nothing either of them did is lost: ticks, added steps, photos, the patient link, the
 * team sharing. Each device is its own database; a "pass" is a fresh engine run on that device (restore first, then upload), like the real app.
 */

/**
 * Every scenario below runs twice:
 *  - 'whole look each time': a device's pass is a fresh engine that lists Drive and brings in everything new (the original way);
 *  - 'quick look from notices': each device keeps ONE engine for the whole test, as the app does. Its pass looks at Drive only at its start (and every half hour);
 *    what the other devices did reaches it the way it does for real: the sender says which cases it put into Drive and the others fetch just those (the targeted
 *    look, with the notice delivered to every other device right after the sender's pass). Both ways must end in the same state;
 *  - 'quick look from notices, with the instant mirror': the same, and every edit of the dentist is ALSO carried at once through a fake live line (locked with the account's
 *    key, relayed to the other devices) and applied by the real restore code before any pass runs. The scenarios (written for Drive alone) must end in the same state too;
 *    the ones that look at what a device holds BEFORE the other's pass say what the mirror changes there (`MIRROR ? … : …`).
 */
describe.each([
  ['whole look each time', false, false, false],
  ['quick look from notices', true, false, false],
  ['quick look from notices, with the instant mirror', true, true, false],
  ['quick look from notices, with change notes', true, false, true],
] as const)('three devices, %s', (_label, QUICK, MIRROR, NOTES) => {
/** The instant paths: a change reaches the other devices before any Drive pass (the mirror, or change notes). */
const INSTANT = MIRROR || NOTES;
type Dev = 'A' | 'B' | 'C';
const DEVICES: Dev[] = ['A', 'B', 'C'];
const HOUR = 3_600_000;
/** Device C's clock runs an hour ahead. */
const SKEW: Record<Dev, number> = { A: 0, B: 0, C: HOUR };

let drive: FakeDrive;
let tag: string;
let n = 0;
let tick: number;
let current: Dev = 'A';
let skewOn = false;
/** Cases open in the editor of each device, and the ones the dentist said "Update now" for. */
let openOn: Record<Dev, Set<string>>;
let forced: Set<string>;
let reloaded: string[];
/** The quick way: one engine per device, on a database handle of its own, kept for the whole test. */
let rigs: Partial<Record<Dev, { database: CaseCaptureDB; engine: DriveEngine }>>;
type Notice = { cases: { code: string; at: number }[]; general: boolean; library: boolean };
const noNotice = (): Notice => ({ cases: [], general: false, library: false });
/** What each device has put into Drive since its notice was last delivered. */
let notices: Record<Dev, Notice>;
/** Notices that are NOT delivered (a lost notice): the other devices only find out at their next full look. (With the mirror: its messages are lost too.) */
let lose: boolean;
/** The instant mirror: one per device (made with its rig), the fake line between them, the account's key and who holds it. */
let mirrors: Partial<Record<Dev, Mirror>>;
/** Change notes: one runtime per device (made with its rig), on the same fake line. */
let notesOf: Partial<Record<Dev, Notes>>;
let line: ReturnType<typeof makeLine>;
let accountKey: KeyDeps;
let keyOf: Record<Dev, KeyDeps>;
let looks: Promise<unknown>[];
/** Devices that are gone for the moment (switched off): nothing is delivered to them and they do nothing. */
let offline: Set<Dev>;

const dbName = (d: Dev) => `${tag}-${d}`;
const later = (seconds = 60) => void (tick += seconds * 1000);

async function on(d: Dev) {
  current = d;
  return openUserDb(dbName(d));
}

const restoreHooks = (d: Dev) => ({
  isOpen: (id: string) => openOn[d].has(id),
  mayReplaceOpen: (id: string) => forced.has(id),
  onOpenReplaced: (id: string) => void reloaded.push(`${d}:${id}`),
  labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
  placeholder: () => pic(1, 'image/png'),
});

/** The quick way's engine of one device (made the first time the device is used). */
async function rigOf(d: Dev) {
  const have = rigs[d];
  if (have) return have;
  const database = new CaseCaptureDB(userDbName(dbName(d)));
  await database.open();
  const engine = createDriveEngine({
    db: database,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: { ...restoreHooks(d), ...(NOTES ? { skipKnownVersion: () => true } : {}) },
    onSent: () => void (notices[d].general = true),
    onSentCase: (n) => void notices[d].cases.push(n),
    onSentLibrary: () => void (notices[d].library = true),
  });
  engine.start();
  if (MIRROR) {
    const mirror = createMirror({
      getDb: () => database,
      now: () => Date.now(),
      // (the sending is done by hand right after each edit: no waiting here)
      setTimer: (fn) => {
        queueMicrotask(fn);
        return 0;
      },
      clearTimer: () => undefined,
      deviceId: async () => `device${d}00001`,
      lock: (k) => keyOf[d].lock(k),
      unlock: (b) => keyOf[d].unlock(b),
      hasKey: () => keyOf[d].hasKey(),
      sendFrame: (frame) => line.send(d, frame),
      apply: (file, concurrent) => engine.applyMirror(file, concurrent),
      // A copy that lists other pictures: Drive is asked for the case (as the app does a moment later).
      // (A pass this starts may put files into Drive: its notices go out like those of any pass.)
      askDrive: (cases) => {
        if (engine.lookNow({ targets: { cases, library: false } })) {
          notices[d] = noNotice();
          looks.push(engine.runPass().then(() => deliver(d)));
        }
      },
      store: createMirrorStore(),
    });
    mirrors[d] = mirror;
    line.join({ id: d, receive: (m) => mirror.receive(m), idle: () => mirror.idle() });
    mirror.setLine(true, true);
  }
  if (NOTES) {
    drive.noteClock = () => Date.now();
    const notes = createNotes({
      getDb: () => database,
      now: () => Date.now(),
      // (the sending is done by hand right after each edit: no waiting here)
      setTimer: (fn) => {
        queueMicrotask(fn);
        return 0;
      },
      clearTimer: () => undefined,
      deviceId: async () => `device${d}00001`,
      lock: (k) => keyOf[d].lock(k),
      unlock: (b) => keyOf[d].unlock(b),
      hasKey: () => keyOf[d].hasKey(),
      sendFrame: (frame) => line.send(d, frame),
      enabled: () => !offline.has(d),
      editor: () => ({
        openId: () => [...openOn[d]][0] ?? null,
        current: () => null,
        replaceOpen: () => false,
      }),
      askDrive: (cases) => {
        if (engine.lookNow({ targets: { cases, library: false } })) {
          notices[d] = noNotice();
          looks.push(engine.runPass().then(() => deliver(d)));
        }
      },
      segments: () => ({ put: (seg, json) => drive.putNoteSegment(seg, json), list: () => drive.listNoteSegments(), get: (id) => drive.getNoteSegment(id), remove: (ids) => drive.deleteNoteSegments(ids) }),
      store: createNotesStore(),
    });
    notesOf[d] = notes;
    line.join({ id: d, receive: (m) => notes.receive(m as never), idle: () => notes.idle() });
    notes.setLine(true, true);
  }
  return (rigs[d] = { database, engine });
}

/** The dentist's save just happened on device `d`: the instant mirror carries it (and the other devices apply it) before anything else runs. */
async function mirrorOut(d: Dev, id: string): Promise<void> {
  if (!MIRROR) return;
  await rigOf(d);
  line.lose = lose;
  mirrors[d]!.afterSave(id);
  await new Promise<void>((r) => setTimeout(r, 0));
  await line.idle();
  await Promise.all(looks.splice(0));
}

/** The dentist's save just happened on device `d`: change notes carry it (and the other devices apply it) before anything else runs. */
async function notesOut(d: Dev): Promise<void> {
  if (!NOTES) return;
  await rigOf(d);
  line.lose = lose;
  await notesOf[d]!.idle();
  await new Promise<void>((r) => setTimeout(r, 0));
  await line.idle();
  await Promise.all(looks.splice(0));
}

/** The quick way: the sender's notice reaches every other device (a device that has never run has nothing to tell: its first look is a full one). */
async function deliver(from: Dev, depth = 0) {
  const { cases, general, library } = notices[from];
  notices[from] = noNotice();
  if (lose || depth > 6 || (!general && cases.length === 0 && !library)) return;
  for (const to of DEVICES) {
    const rig = rigs[to];
    if (to === from || !rig || offline.has(to)) continue;
    const targets = !general && cases.length > 0 ? { cases, library } : undefined;
    if (rig.engine.lookNow(targets ? { targets } : undefined)) await rig.engine.runPass(); // (joins the pass the notice started)
    // A device that merged what it heard may have put its merged copy into Drive in that pass: it tells the others too.
    await deliver(to, depth + 1);
  }
}

async function pass(d: Dev, opts: { confirmed?: boolean } = {}) {
  if (offline.has(d)) return; // (switched off: it runs nothing)
  const database = await on(d);
  if (QUICK) {
    const rig = await rigOf(d);
    notices[d] = noNotice();
    if (opts.confirmed) await rig.engine.restoreNow();
    else if (forced.size > 0) await rig.engine.checkRestore(); // ("Update now" asks for a look, as the app does)
    else await rig.engine.runPass();
    await deliver(d);
    return;
  }
  const engine = createDriveEngine({
    db: database,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: restoreHooks(d),
  });
  engine.start();
  try {
    if (opts.confirmed) await engine.restoreNow();
    else await engine.runPass();
  } finally {
    engine.stop();
  }
}
async function settle(rounds = 3) {
  for (let r = 0; r < rounds; r++)
    for (const d of DEVICES) {
      later();
      await pass(d);
    }
}

const caseOn = async (d: Dev, id = 'c1'): Promise<CaseRecord> => (await (await on(d)).cases.get(id))!;
const photosOn = async (d: Dev): Promise<PhotoRecord[]> => (await on(d)).photos.where('caseId').equals('c1').toArray();
const sp = getSpecialty('endo');
const view = (c: CaseRecord) => deriveJourney(c, sp);
const chips = (names: string[]): Tag[] => names.map((text) => ({ text, hl: false }));

/** The dentist's edit on one device: the case as it is there, changed, saved (like the editor's autosave). */
async function edit(d: Dev, change: (c: CaseRecord) => void, id = 'c1', opts: { automatic?: boolean } = {}): Promise<void> {
  await on(d);
  const before = (await caseOn(d, id))!;
  const c = structuredClone(before);
  change(c);
  // (Change notes are made from the case before and after, the moment the dentist acts; the save follows.)
  if (NOTES && !opts.automatic && !offline.has(d)) {
    await rigOf(d);
    notesOf[d]!.changed(before, c);
    tick += 600; // (the editor's autosave follows the tap 0.6 s later)
  }
  await saveCase(c);
  // (A save made by a service is not the dentist's own action: the mirror is not told, as in the app.)
  if (!opts.automatic) {
    if (NOTES && !offline.has(d) && notesOf[d]!.coversSave(id)) await notesOut(d);
    else {
      if (NOTES) await notesOut(d);
      await mirrorOut(d, id);
    }
  }
}
const tickStep = (c: CaseRecord, slot: string, text: string) => writeJourney(c, cycleMark(c.journey, `p:${slot}`, text, Date.now()));

const BASE_STEPS = { '0': chips(['s01', 's02', 's03', 's04', 's05']), '1': chips(['s06', 's07', 's08', 's09', 's10']), '2': chips(['s11', 's12', 's13']) };

beforeEach(async () => {
  tag = `merge-dev-${++n}`;
  tick = 1_900_000_000_000;
  skewOn = false;
  openOn = { A: new Set(), B: new Set(), C: new Set() };
  forced = new Set();
  reloaded = [];
  rigs = {};
  notices = { A: noNotice(), B: noNotice(), C: noNotice() };
  lose = false;
  vi.stubGlobal('crypto', webcrypto);
  mirrors = {};
  notesOf = {};
  line = makeLine();
  looks = [];
  offline = new Set();
  accountKey = await makeAccountKey();
  keyOf = { A: accountKey, B: accountKey, C: accountKey };
  drive = new FakeDrive();
  vi.spyOn(Date, 'now').mockImplementation(() => tick + (skewOn ? SKEW[current] : 0));
  await on('A');
  await db.cases.put(makeCase('c1', tick - 10_000, { steps: BASE_STEPS }));
  await db.photos.put(makePhoto('c1', 0));
  await pass('A');
  later();
  await pass('B', { confirmed: true });
  later();
  await pass('C', { confirmed: true });
  later();
  for (const d of DEVICES) expect(view(await caseOn(d)).stepsTotal).toBe(13);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const rig of Object.values(rigs)) {
    rig.engine.stop();
    rig.database.close();
  }
  for (const d of DEVICES) await deleteUserDb(dbName(d));
  closeUserDb();
});

const FIRST_TO_ACT = [
  ['the device that saved last is A', 'B', 'A'],
  ['the device that saved last is B', 'A', 'B'],
] as const;

describe.each(FIRST_TO_ACT)('the owner\'s case (%s)', (_name, firstOne, lastOne) => {
  it('A ticks 2 steps and adds 2 while B makes the patient page: all three devices show 15 steps, 2 ticked and ONE link', async () => {
    const tablet = async () =>
      edit('A', (c) => {
        tickStep(c, '0', 's01');
        tickStep(c, '0', 's02');
        c.steps['2'] = [...(c.steps['2'] ?? []), ...chips(['s14', 's15'])];
      });
    const phone = async () =>
      edit('B', (c) => {
        c.patientPage = { id: 'PAGEPHONE0000001', key: 'k'.repeat(43), lang: 'en', photoIds: [], showName: true, say: {}, createdAt: Date.now(), updatedAt: Date.now(), hash: 'h1' };
      });
    for (const who of [firstOne, lastOne]) {
      later();
      await (who === 'A' ? tablet() : phone());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);

    for (const d of DEVICES) {
      const c = await caseOn(d);
      const v = view(c);
      expect(v.stepsTotal, `steps on ${d}`).toBe(15);
      expect(v.stepsDone, `ticked on ${d}`).toBe(2);
      expect(c.patientPage?.id, `link on ${d}`).toBe('PAGEPHONE0000001');
    }
    // Drive holds the same, and the devices stay quiet from here on.
    const file = JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord };
    expect(view(file.case).stepsTotal).toBe(15);
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });
});

describe('both devices tick (and un-tick) steps', () => {
  it('both tick different steps: both ticks are everywhere (A ticks first, B last)', async () => {
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    later();
    await edit('B', (c) => tickStep(c, '1', 's07'));
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(Object.keys(c.journey?.marks ?? {}).sort(), `on ${d}`).toEqual(['p:0|s01', 'p:1|s07']);
    }
  });

  it('the other order: B ticks first, A last', async () => {
    later();
    await edit('B', (c) => tickStep(c, '0', 's02'));
    later();
    await edit('A', (c) => tickStep(c, '1', 's06'));
    later();
    await pass('B');
    later();
    await pass('A');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsDone, `on ${d}`).toBe(2);
      expect(Object.keys(c.journey?.marks ?? {}).sort()).toEqual(['p:0|s02', 'p:1|s06']);
    }
  });

  it.each(FIRST_TO_ACT)('one ticks, then the other un-ticks the same step later (%s): it is un-ticked everywhere', async (_n, _first, last) => {
    await edit('A', (c) => tickStep(c, '0', 's01'));
    await settle(3);
    for (const d of DEVICES) expect(view(await caseOn(d)).stepsDone).toBe(1);

    // B un-ticks; A (which has not looked) edits some text. Either one may be the newest save.
    const unTick = async () => edit('B', (c) => tickStep(c, '0', 's01'));
    const typing = async () => edit('A', (c) => void (c.doctor = 'Dr Typed on A'));
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'B' ? unTick() : typing());
    }
    later();
    await pass('B');
    later();
    await pass('A');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsDone, `ticked on ${d}`).toBe(0);
      // typed words follow the newer save, as they always did
      // (With the instant mirror B had A's typing before it un-ticked, so its newer save carries it.)
      expect(c.doctor, `typing on ${d}`).toBe(INSTANT || last === 'A' ? 'Dr Typed on A' : '');
    }
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });

  it.each(FIRST_TO_ACT)("a colleague's un-tick absorbed on A while B still holds the tick (%s): the step is un-ticked on every device and stays so", async (_n, _first, last) => {
    await edit('A', (c) => tickStep(c, '0', 's01'));
    await settle(3);
    for (const d of DEVICES) expect(view(await caseOn(d)).stepsDone).toBe(1);

    // The colleague (who owns stage p:0) un-ticked the step; device A absorbs the entry into the real case (a service save, not the dentist's own tap).
    const lead = { userId: 'lead', name: 'Dr. Lead' };
    const col = { userId: 'col', name: 'Dr. Col' };
    const absorb = async () => {
      await on('A');
      const at = Date.now();
      await edit(
        'A',
        (c) => {
          const events: JournalEntry[] = [{ id: 'mj-col', at: 1, by: lead, type: 'member_joined', member: { ...col, role: 'contributor', joinedAt: 2, stageIds: ['p:0'] } }];
          const rows: StampedRow[] = [{ seq: 1, authorId: col.userId, kind: 'step', entry: { id: 'e00000000001', at, by: col, type: 'step_status', stageId: 'p:0', stepKey: chipKey('s01'), status: 'planned' } }];
          const r = applyEntries(c, sp, rows, 0, { have: new Set(), tombstones: new Set(), lead: { ...lead, role: 'lead', joinedAt: 0 }, now: at }, events);
          expect(r.changed).toBe(true);
          Object.assign(c, r.c);
        },
        'c1',
        { automatic: true },
      );
    };
    // B has not looked: it still holds the tick and saves something else (either save may be the newest).
    const typing = async () => edit('B', (c) => void (c.doctor = 'Dr B'));
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? absorb() : typing());
    }
    later();
    await pass('B');
    later();
    await pass('A');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsDone, `ticked on ${d}`).toBe(0);
      expect(c.journey?.marks?.['p:0|s01'], `mark on ${d}`).toBeUndefined();
    }
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });

  it('ticked again after the un-tick: the newer tick wins', async () => {
    await edit('A', (c) => tickStep(c, '0', 's01'));
    await settle(3);
    later();
    await edit('B', (c) => tickStep(c, '0', 's01')); // un-tick
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    later(120);
    await edit('B', (c) => tickStep(c, '0', 's01')); // tick again, later than the un-tick
    await settle(4);
    for (const d of DEVICES) expect(view(await caseOn(d)).stepsDone, `on ${d}`).toBe(1);
  });
});

describe('a photo added on one device while another edits text', () => {
  it.each(FIRST_TO_ACT)('the photo exists on every device and in Drive afterwards (%s)', async (_n, _first, last) => {
    const addPhoto = async () => {
      await on('A');
      await db.photos.put(makePhoto('c1', 1, { updatedAt: Date.now(), createdAt: Date.now() }));
      await edit('A', (c) => void (c.heroId = null)); // adding a picture touches the case
    };
    const typing = async () => edit('B', (c) => void (c.doctor = 'Dr B'));
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? addPhoto() : typing());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(4);

    for (const d of DEVICES) {
      expect((await photosOn(d)).map((p) => p.id).sort(), `photos on ${d}`).toEqual(['c1-p0', 'c1-p1']);
      // (With the instant mirror A had B's typing before it added the picture, so its newer save carries it.)
      expect((await caseOn(d)).doctor, `typing on ${d}`).toBe(INSTANT || last === 'B' ? 'Dr B' : '');
    }
    expect(drive.fulls.has('c1/c1-p1')).toBe(true);
    const file = JSON.parse(drive.cases.get('c1')!.json) as { photos: { id: string }[] };
    expect(file.photos.map((p) => p.id).sort()).toEqual(['c1-p0', 'c1-p1']);
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });
});

describe('where a photo sits in the treatment (start, visit, final) travels between the devices', () => {
  it.each(FIRST_TO_ACT)('A moves one photo into a visit it made and B puts another at the final records, both before looking at each other: every device shows both and the visit (%s)', async (_n, _first, last) => {
    // a second photo, known to every device first
    await on('A');
    await db.photos.put(makePhoto('c1', 1, { updatedAt: Date.now(), createdAt: Date.now() }));
    await edit('A', (c) => void (c.heroId = null));
    later();
    await settle(4);
    /** The dentist moves a photo on device `d` (the photo is written with a new stamp), and the case moves with it, as the editor does. */
    const move = async (d: Dev, id: string, fields: Partial<PhotoRecord>, change: (c: CaseRecord) => void) => {
      const h = await on(d);
      const row = (await h.photos.get(id))!;
      await h.photos.put({ ...row, ...fields, updatedAt: Date.now() });
      await edit(d, change);
    };
    const actA = () => move('A', 'c1-p0', { phase: 'd', visit: 'v:x', takenAt: 5 }, (c) => void (c.visits = [{ id: 'v:x', label: 'Bonding', date: 1000 }]));
    const actB = () => move('B', 'c1-p1', { phase: 'f' }, (c) => void (c.doctor = 'Dr B'));
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? actA() : actB());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(4);
    for (const d of DEVICES) {
      const rows = Object.fromEntries((await photosOn(d)).map((p) => [p.id, p]));
      expect([rows['c1-p0']!.phase, rows['c1-p0']!.visit, rows['c1-p0']!.takenAt], `first photo on ${d}`).toEqual(['d', 'v:x', 5]);
      expect(rows['c1-p1']!.phase, `second photo on ${d}`).toBe('f');
      expect(rows['c1-p1']!.visit, `second photo's visit on ${d}`).toBeUndefined();
      expect((await caseOn(d)).visits, `visits on ${d}`).toEqual([{ id: 'v:x', label: 'Bonding', date: 1000 }]);
    }
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });

  it('a photo moved on B and moved again later on A ends where A put it, everywhere', async () => {
    const move = async (d: Dev, id: string, fields: Partial<PhotoRecord>) => {
      const h = await on(d);
      await h.photos.put({ ...(await h.photos.get(id))!, ...fields, updatedAt: Date.now() });
      await edit(d, (c) => void (c.doctor = `${c.doctor}`));
    };
    later();
    await move('B', 'c1-p0', { phase: 'd', visit: 'v:b' });
    later();
    await move('A', 'c1-p0', { phase: 's', visit: undefined });
    later();
    await pass('B');
    later();
    await pass('A');
    await settle(4);
    for (const d of DEVICES) {
      const row = (await photosOn(d)).find((p) => p.id === 'c1-p0')!;
      expect([row.phase, row.visit], `on ${d}`).toEqual(['s', undefined]);
    }
  });
});

describe('a clock one hour ahead', () => {
  it('does not lose the other device\'s ticks', async () => {
    skewOn = true;
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    later();
    await edit('C', (c) => tickStep(c, '1', 's06')); // C's clock runs an hour ahead: its copy looks much newer
    later();
    await pass('A');
    later();
    await pass('C');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(Object.keys(c.journey?.marks ?? {}).sort(), `on ${d}`).toEqual(['p:0|s01', 'p:1|s06']);
    }
  });
});

describe('the team sharing and the memory of the charges are on every device', () => {
  it('A shares the case with a team and B edits text meanwhile: all devices hold the team, and it is quiet afterwards', async () => {
    later();
    await edit('A', (c) => {
      c.team = { id: 'TEAMCASE00000001', key: 'k'.repeat(43), showPatient: false, allowExport: false, sharedAt: Date.now(), publishedAt: Date.now(), hash: 'th', appliedSeq: 3 };
      c.teamCharge = { chargedAt: Date.now() };
      c.patientPageCharge = { chargedAt: Date.now() };
      c.videoCharge = { chargedAt: Date.now() };
    });
    later();
    await edit('B', (c) => void (c.doctor = 'Dr B'));
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(4);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.team?.id, `team on ${d}`).toBe('TEAMCASE00000001');
      expect(c.teamCharge?.chargedAt, `team charge on ${d}`).toBeDefined();
      expect(c.patientPageCharge?.chargedAt, `page charge on ${d}`).toBeDefined();
      expect(c.videoCharge?.chargedAt, `video charge on ${d}`).toBeDefined();
      expect(c.doctor).toBe('Dr B');
    }
    const ats = new Set<number>();
    for (const d of DEVICES) ats.add((await caseOn(d)).updatedAt);
    expect(ats.size, 'every device holds the same version').toBe(1);
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });
});

describe('no ping-pong', () => {
  it('after a three-way conflict the devices settle within two passes each and then upload nothing', async () => {
    later();
    await edit('A', (c) => {
      tickStep(c, '0', 's01');
      c.steps['0'] = [...(c.steps['0'] ?? []), ...chips(['from-A'])];
    });
    later();
    await edit('B', (c) => {
      tickStep(c, '1', 's06');
      c.steps['1'] = [...(c.steps['1'] ?? []), ...chips(['from-B'])];
    });
    later();
    await edit('C', (c) => {
      tickStep(c, '2', 's11');
      c.steps['2'] = [...(c.steps['2'] ?? []), ...chips(['from-C'])];
    });
    await settle(2);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(16);
      expect(view(c).stepsDone, `ticked on ${d}`).toBe(3);
    }
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(before);
    const ats = new Set<number>();
    for (const d of DEVICES) ats.add((await caseOn(d)).updatedAt);
    expect(ats.size).toBe(1);
  });

  it('a stage added on one device comes to the others together with its steps', async () => {
    later();
    await edit('A', (c) => writeJourney(c, setAddedSteps(addStage(c.journey, { id: 'ortho', name: 'Ortho' }, { newId: () => 'one' }), 'x:one', chips(['aligner 1', 'aligner 2']))));
    later();
    await edit('B', (c) => void (c.doctor = 'Dr B'));
    await settle(3);
    for (const d of DEVICES) expect(view(await caseOn(d)).stepsTotal, `on ${d}`).toBe(15);
  });
});

describe('rules that keep actions of the other device safe', () => {
  it('a picture deleted on this device stays deleted although the other copy still lists it', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    later();
    await pass('A');
    later();
    // B deletes the first picture (the note and the case's new version, like the app does), newer than A's save
    await on('B');
    const photo = (await photosOn('B'))[0]!;
    await db.photos.delete(photo.id);
    await db.tombstones.put({ id: tombstoneId('photo', photo.id), kind: 'photo', refId: photo.id, caseId: 'c1', at: Date.now() });
    await edit('B', (c) => void (c.heroId = null));
    later();
    await pass('B');
    expect((await photosOn('B')).map((p) => p.id)).toEqual([]);
    await settle(3);
    for (const d of DEVICES) expect((await photosOn(d)).map((p) => p.id), `photos on ${d}`).toEqual([]);
    expect(drive.fulls.has(`c1/${photo.id}`)).toBe(false);
  });

  it('a case that is open on the device that would keep its copy is held (nothing lost, nothing sent) until "Update now"; then the actions of both sides are in it', async () => {
    // (With the instant mirror A's tick reaches B at once, so the case is already open on B when it does: it is held there the same way.)
    if (INSTANT) openOn.B.add('c1');
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    later();
    await edit('B', (c) => void (c.steps['1'] = [...(c.steps['1'] ?? []), ...chips(['from-B'])]));
    openOn.B.add('c1');
    later();
    await pass('A');
    later();
    await pass('B');
    // held: B's copy is as it was, A's tick is not in it, and B did not send over A's version
    expect(Object.keys((await caseOn('B')).journey?.marks ?? {})).toEqual([]);
    expect(JSON.parse(drive.cases.get('c1')!.json).case.steps['1']).toHaveLength(INSTANT ? 6 : 5); // (with the instant mirror A already has B's new step, and sends it merged)
    expect(reloaded).toEqual([]);
    later();
    await pass('B');
    expect(reloaded).toEqual([]);

    forced.add('c1'); // the dentist said "Update now"
    later();
    await pass('B');
    forced.delete('c1');
    expect(reloaded).toEqual(['B:c1']);
    expect(Object.keys((await caseOn('B')).journey?.marks ?? {})).toEqual(['p:0|s01']);
    openOn.B.delete('c1');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(14);
      expect(view(c).stepsDone, `ticked on ${d}`).toBe(1);
    }
  });

  it('a pass that has nothing from the other copy to add changes nothing in the case but the saved version (no new version of the case, nothing re-sent)', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    later();
    await pass('A');
    later();
    await edit('B', (c) => void (c.doctor = 'Dr B')); // newer, nothing A did is a step, a tick or a link
    const sent = drive.count('putCase:c1');
    await pass('B');
    expect(drive.count('putCase:c1')).toBe(sent + 1); // B's own change goes up once
    const mine = await caseOn('B');
    await settle(3);
    expect((await caseOn('B')).updatedAt).toBe(mine.updatedAt); // not bumped by the merge
    for (const d of DEVICES) expect((await caseOn(d)).doctor).toBe('Dr B');
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });
});

/* ------------------------------ a step the dentist REMOVED is removed everywhere ------------------------------ */

/** The dentist's action in the editor: the same as `edit`, and the chip memory is written from the case before and after (as the editor store does for every action). */
async function editLogged(d: Dev, change: (c: CaseRecord) => void): Promise<void> {
  await on(d);
  const before = structuredClone((await caseOn(d))!);
  const c = structuredClone(before);
  change(c);
  const log = noteChipChanges(before, c, Date.now());
  if (log) c.chipLog = log;
  else delete c.chipLog;
  await saveCase(c);
  await mirrorOut(d, 'c1');
}
/** Remove a step the way the editor does: the chip goes, and so does its tick. */
const removeStep = (c: CaseRecord, slot: string, text: string) => {
  c.steps[slot] = (c.steps[slot] ?? []).filter((t) => t.text !== text);
  writeJourney(c, pruneMarks(c, sp));
};
const stepTexts = (c: CaseRecord): string[] => Object.values(c.steps).flatMap((list) => list.map((t) => t.text)).sort();

/** A whole stage the dentist added, and a whole plan row, removed on one device while the others work on the same case. */
const STAGE_STEPS = ['aligner 1', 'aligner 2'];
const addOrthoStage = (c: CaseRecord) => writeJourney(c, setAddedSteps(addStage(c.journey, { id: 'ortho', name: 'Ortho' }, { newId: () => 'one' }), 'x:one', chips(STAGE_STEPS)));
const dropOrthoStage = (c: CaseRecord) => {
  writeJourney(c, removeStage(c.journey, 'x:one'));
  writeJourney(c, pruneMarks(c, sp));
};
const planIds = (c: CaseRecord): string[] => c.plan.map((r) => r.id).sort();

describe('a whole stage or plan row removed on one device while the others work on the same case', () => {
  it.each(FIRST_TO_ACT)('A removes an added stage (with a tick in it), B ticks a step elsewhere (%s): the stage and its tick are gone everywhere, the other ticks are kept', async (_n, _first, last) => {
    await editLogged('A', addOrthoStage);
    await settle(3);
    await editLogged('A', (c) => {
      tickStep(c, '0', 's03'); // (a tick of a built-in step, to be kept)
      writeJourney(c, cycleMark(c.journey, 'x:one', 'aligner 1', Date.now()));
    });
    await settle(3);
    for (const d of DEVICES) {
      expect(view(await caseOn(d)).stepsTotal, `steps on ${d}`).toBe(15);
      expect(Object.keys((await caseOn(d)).journey?.marks ?? {}).sort(), `ticks on ${d}`).toEqual(['p:0|s03', 'x:one|aligner 1']);
    }
    const remove = async () => editLogged('A', dropOrthoStage);
    const tickOther = async () => editLogged('B', (c) => tickStep(c, '1', 's07'));
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? remove() : tickOther());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.journey?.added, `added stages on ${d}`).toBeUndefined();
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(13);
      expect(Object.keys(c.journey?.marks ?? {}).sort(), `ticks on ${d}`).toEqual(['p:0|s03', 'p:1|s07']);
      expect(JSON.stringify(c.journey), `nothing of the stage is left on ${d}`).not.toContain('x:one');
    }
    const file = JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord };
    expect(file.case.journey?.added).toBeUndefined();
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1'), 'quiet after settling').toBe(before);
  });

  it.each(FIRST_TO_ACT)('A removes a plan row, B (stale) only gets an automatic change (%s): the row stays removed everywhere', async (_n, _first, last) => {
    await editLogged('A', (c) => void (c.plan = [{ id: 'row1', label: 'Treatment', values: ['Crown'] }, { id: 'row2', label: 'Follow-up', values: ['Review'] }]));
    await settle(3);
    for (const d of DEVICES) expect(planIds(await caseOn(d)), `plan on ${d}`).toEqual(['row1', 'row2']);
    const removal = async () => editLogged('A', (c) => void (c.plan = c.plan.filter((r) => r.id !== 'row2')));
    const automatic = async () => edit('B', (c) => void (c.heroId = null), 'c1', { automatic: true });
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? removal() : automatic());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) expect(planIds(await caseOn(d)), `plan on ${d}`).toEqual(['row1']);
    const file = JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord };
    expect(planIds(file.case)).toEqual(['row1']);
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1'), 'three quiet rounds upload nothing').toBe(before);
  });

  it('removed on A, then put back on B later: the stage and the row are there everywhere', async () => {
    await editLogged('A', (c) => {
      addOrthoStage(c);
      c.plan = [{ id: 'row1', label: 'Treatment', values: ['Crown'] }];
    });
    await settle(3);
    later();
    await editLogged('A', (c) => {
      dropOrthoStage(c);
      c.plan = [];
    });
    later();
    await pass('A');
    later();
    await pass('B');
    for (const d of ['A', 'B'] as const) {
      expect((await caseOn(d)).journey?.added).toBeUndefined();
      expect(planIds(await caseOn(d))).toEqual([]);
    }
    later();
    await editLogged('B', (c) => {
      addOrthoStage(c);
      c.plan = [{ id: 'row1', label: 'Treatment', values: ['Crown'] }];
    });
    later();
    await editLogged('A', (c) => void (c.doctor = 'Dr A')); // A has not met B's change
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.journey?.added?.map((x) => x.id), `stage on ${d}`).toEqual(['x:one']);
      expect(planIds(c), `plan on ${d}`).toEqual(['row1']);
    }
  });

  it('three devices at once: one removes a stage and a row, one ticks and adds a row, one types: all show the same, and three more rounds upload nothing', async () => {
    await editLogged('A', (c) => {
      addOrthoStage(c);
      c.plan = [{ id: 'row1', label: 'Treatment', values: ['Crown'] }, { id: 'row2', label: 'Follow-up', values: ['Review'] }];
    });
    await settle(3);
    later();
    await editLogged('A', (c) => {
      dropOrthoStage(c);
      c.plan = c.plan.filter((r) => r.id !== 'row1');
    });
    later();
    await editLogged('B', (c) => {
      tickStep(c, '1', 's07');
      c.plan = [...c.plan, { id: 'row3', label: 'Referral', values: ['Perio'] }];
    });
    later();
    await edit('C', (c) => void (c.doctor = 'Dr C'));
    await settle(2);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.journey?.added, `stages on ${d}`).toBeUndefined();
      expect(planIds(c), `plan on ${d}`).toEqual(['row2', 'row3']);
      expect(Object.keys(c.journey?.marks ?? {}), `ticks on ${d}`).toEqual(['p:1|s07']);
    }
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(before);
    const ats = new Set<number>();
    for (const d of DEVICES) ats.add((await caseOn(d)).updatedAt);
    expect(ats.size).toBe(1);
  });
});

describe('a step removed on one device while the others work on the same case', () => {
  it.each(FIRST_TO_ACT)('A removes a step, B ticks another (%s): the step is gone everywhere, the tick is kept, nothing comes back', async (_n, _first, last) => {
    await edit('A', (c) => tickStep(c, '0', 's03'));
    await settle(3);
    const remove = async () => editLogged('A', (c) => removeStep(c, '0', 's02'));
    const tickOther = async () => editLogged('B', (c) => tickStep(c, '1', 's07'));
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? remove() : tickOther());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(stepTexts(c), `steps on ${d}`).not.toContain('s02');
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(12);
      expect(Object.keys(c.journey?.marks ?? {}).sort(), `ticks on ${d}`).toEqual(['p:0|s03', 'p:1|s07']);
    }
    const file = JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord };
    expect(stepTexts(file.case)).not.toContain('s02');
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1'), 'quiet after settling').toBe(before);
  });

  it.each(FIRST_TO_ACT)('A removes a step that was ticked, B ticks another (%s): the removed step has no tick left anywhere', async (_n, _first, last) => {
    await edit('A', (c) => tickStep(c, '0', 's01'));
    await settle(3);
    for (const d of DEVICES) expect(view(await caseOn(d)).stepsDone).toBe(1);
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? editLogged('A', (c) => removeStep(c, '0', 's01')) : editLogged('B', (c) => tickStep(c, '2', 's11')));
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(stepTexts(c), `steps on ${d}`).not.toContain('s01');
      expect(Object.keys(c.journey?.marks ?? {}), `ticks on ${d}`).toEqual(['p:2|s11']);
    }
  });

  it.each(FIRST_TO_ACT)('A removes a step, B (stale) only gets an automatic change (%s): the step stays removed everywhere', async (_n, _first, last) => {
    const removal = async () => editLogged('A', (c) => removeStep(c, '1', 's08'));
    const automatic = async () => edit('B', (c) => void (c.heroId = null), 'c1', { automatic: true }); // a save by a service: no chip changes, no memory written
    for (const who of last === 'A' ? ['B', 'A'] : ['A', 'B']) {
      later();
      await (who === 'A' ? removal() : automatic());
    }
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(stepTexts(c), `steps on ${d}`).not.toContain('s08');
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(12);
    }
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(before);
  });

  it('a removal as the ONLY change in a conflict still reaches the other devices (the copy that wins is the stale one)', async () => {
    later();
    await editLogged('A', (c) => removeStep(c, '2', 's12'));
    later();
    await pass('A'); // Drive now holds the version without the step
    later();
    await edit('B', (c) => void (c.heroId = null)); // newer than A's save, same chips
    later();
    await pass('B');
    // B merged the removal into its own newer copy and sent it
    expect(stepTexts(await caseOn('B'))).not.toContain('s12');
    const file = JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord };
    expect(stepTexts(file.case)).not.toContain('s12');
    await settle(3);
    for (const d of DEVICES) expect(stepTexts(await caseOn(d)), `steps on ${d}`).not.toContain('s12');
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(before);
  });

  it('three devices at once: one removes, one removes and adds, one ticks: every device shows the same steps and ticks, and three more rounds upload nothing', async () => {
    later();
    await editLogged('A', (c) => removeStep(c, '0', 's05'));
    later();
    await editLogged('B', (c) => {
      removeStep(c, '1', 's09');
      c.steps['1'] = [...(c.steps['1'] ?? []), ...chips(['from-B'])];
    });
    later();
    await editLogged('C', (c) => tickStep(c, '2', 's11'));
    await settle(2);
    const shown = async (d: Dev) => {
      const c = await caseOn(d);
      return { steps: stepTexts(c), ticks: Object.keys(c.journey?.marks ?? {}).sort() };
    };
    const first = await shown('A');
    expect(first.steps).not.toContain('s05');
    expect(first.steps).not.toContain('s09');
    expect(first.steps).toContain('from-B');
    expect(first.steps).toHaveLength(12);
    expect(first.ticks).toEqual(['p:2|s11']);
    for (const d of DEVICES) expect(await shown(d), `on ${d}`).toEqual(first);
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(before);
    const ats = new Set<number>();
    for (const d of DEVICES) ats.add((await caseOn(d)).updatedAt);
    expect(ats.size).toBe(1);
  });

  it('removed on A, then put back on B later: the step is there everywhere', async () => {
    later();
    await editLogged('A', (c) => removeStep(c, '0', 's04'));
    later();
    await pass('A');
    later();
    await pass('B');
    for (const d of ['A', 'B'] as const) expect(stepTexts(await caseOn(d))).not.toContain('s04');
    later();
    await editLogged('B', (c) => void (c.steps['0'] = [...(c.steps['0'] ?? []), ...chips(['s04'])]));
    later();
    await editLogged('A', (c) => void (c.doctor = 'Dr A')); // A has not met B's change
    await settle(3);
    for (const d of DEVICES) expect(stepTexts(await caseOn(d)), `steps on ${d}`).toContain('s04');
  });

  it('a finding, a problem chip and a plan value removed on A while B edits text: they stay removed on all devices', async () => {
    await edit('A', (c) => {
      c.findings = [{ text: 'Caries 16', flag: false }, { text: 'Cracked 21', flag: false }];
      c.problem = { '0': chips(['Pain', 'Swelling']) };
      c.plan = [{ id: 'r1', label: 'Treatment', values: ['Root canal', 'Crown'] }];
    });
    await settle(3);
    for (const d of DEVICES) expect((await caseOn(d)).findings).toHaveLength(2);
    later();
    await editLogged('A', (c) => {
      c.findings = c.findings.filter((f) => f.text !== 'Cracked 21');
      c.problem['0'] = chips(['Pain']);
      c.plan[0]!.values = ['Root canal'];
    });
    later();
    await edit('B', (c) => void (c.doctor = 'Dr B'));
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.findings.map((f) => f.text), `findings on ${d}`).toEqual(['Caries 16']);
      expect(c.problem['0']?.map((t) => t.text), `problems on ${d}`).toEqual(['Pain']);
      expect(c.plan[0]?.values, `plan on ${d}`).toEqual(['Root canal']);
      expect(c.doctor).toBe('Dr B');
    }
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(before);
  });
});

describe('the quick way and what is around it', () => {
  const puts = () => drive.count('putCase') + drive.count('putPhoto') + drive.count('putLibrary') + drive.count('markDeleted') + drive.count('deletePhoto');

  it.runIf(QUICK)('A edits text while B and C are idle: they have it after one targeted look each, with no listing and no library file read', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    later();
    const lists = drive.count('listCases');
    const libs = drive.count('getLibrary');
    const known = drive.count('getCaseKnown');
    await pass('A');
    for (const d of ['B', 'C'] as const) expect((await caseOn(d)).doctor, `on ${d}`).toBe('Dr A');
    // one read for each of the two other devices; with change notes they already hold that very version (the notes carried it), so nothing is downloaded
    expect(drive.count('getCaseKnown')).toBe(NOTES ? known : known + 2);
    expect(drive.count('listCases')).toBe(lists);
    expect(drive.count('getLibrary')).toBe(libs);
    // ...and the three devices are quiet from here on.
    const before = puts();
    await settle(3);
    expect(puts()).toBe(before);
  });

  it('A adds a photo and B looks between A\'s case file and A\'s full image: B shows the thumbnail now (the photo is pending), never takes the photo for deleted, and gets the full image on a later look', async () => {
    later();
    await on('A');
    await db.photos.put(makePhoto('c1', 1, { updatedAt: Date.now(), createdAt: Date.now() }));
    await edit('A', (c) => void (c.heroId = null)); // adding a picture touches the case
    // A's connection fails right when the big file is to go up: the thumbnail and the case file are in Drive, the full image is not.
    drive.fail('putPhoto:c1/c1-p1/full', () => new ServerError('boom', 500), 1);
    later();
    await pass('A');
    expect(drive.thumbs.has('c1/c1-p1')).toBe(true);
    expect(drive.fulls.has('c1/c1-p1')).toBe(false);
    expect((JSON.parse(drive.cases.get('c1')!.json) as { photos: { id: string }[] }).photos.map((p) => p.id).sort()).toEqual(['c1-p0', 'c1-p1']);

    later();
    await pass('B'); // (the quick way already heard A's notice; the other way looks now)
    for (let i = 0; i < 3; i++) {
      later();
      await pass('B');
      const rows = await photosOn('B');
      // (B restored this case from Drive when it was set up, so its first photo is a pending preview too.)
      expect(rows.map((p) => [p.id, !!p.pending]), `looks so far: ${i + 1}`).toEqual([
        ['c1-p0', true],
        ['c1-p1', true],
      ]);
    }
    const waiting = (await photosOn('B')).find((p) => p.id === 'c1-p1')!;
    expect(waiting.blob).toEqual(waiting.thumb); // the thumbnail stands in for the big picture

    // A's next pass finishes the job; B fetches the full image when it is asked for it.
    later();
    await pass('A');
    expect(drive.fulls.has('c1/c1-p1')).toBe(true);
    setFullPhotoSource({ provider: drive, db: await on('B'), isOnline: () => true });
    try {
      await ensureFullPhotos('c1');
    } finally {
      setFullPhotoSource(null);
    }
    const done = await photosOn('B');
    expect(done.map((p) => [p.id, !!p.pending])).toEqual([
      ['c1-p0', false],
      ['c1-p1', false],
    ]);
    await settle(3);
    for (const d of DEVICES) expect((await photosOn(d)).map((p) => p.id).sort(), `on ${d}`).toEqual(['c1-p0', 'c1-p1']);
  });

  it.runIf(QUICK)('a notice is lost: the other devices do not hear it, and the periodic full look (half an hour on) still brings the change', async () => {
    lose = true; // (the notice, and with the instant mirror the mirrored copy too)
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    later();
    await pass('A');
    lose = false;
    expect((await caseOn('B')).doctor).toBe('');
    // Minutes later nothing has happened: no notice, no look.
    later(5 * 60);
    await pass('B');
    expect((await caseOn('B')).doctor).toBe('');
    // The half hour is over: B's next pass is the full look it always makes.
    later(31 * 60);
    const lists = drive.count('listCases');
    await pass('B');
    expect(drive.count('listCases')).toBe(lists + 1);
    expect((await caseOn('B')).doctor).toBe('Dr A');
    await pass('C');
    expect((await caseOn('C')).doctor).toBe('Dr A');
  });

  it('two devices edit two different cases in the same second: both changes are on all three devices', async () => {
    // A second case, made on A and brought to the others.
    await on('A');
    await db.cases.put(makeCase('c2', tick - 5_000));
    await db.photos.put(makePhoto('c2', 0));
    await pass('A');
    later();
    await pass('B');
    later();
    await pass('C');
    later();
    expect(await (await on('B')).cases.get('c2')).toBeDefined();

    // The same moment on two devices.
    await edit('A', (c) => void (c.doctor = 'Dr on case 1'), 'c1');
    await edit('B', (c) => void (c.doctor = 'Dr on case 2'), 'c2');
    await pass('A');
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      expect((await caseOn(d, 'c1')).doctor, `case 1 on ${d}`).toBe('Dr on case 1');
      expect((await caseOn(d, 'c2')).doctor, `case 2 on ${d}`).toBe('Dr on case 2');
    }
    const before = puts();
    await settle(3);
    expect(puts()).toBe(before);
  });

  it('three quiet rounds after a change upload nothing at all', async () => {
    later();
    await edit('B', (c) => void (c.doctor = 'Dr B'));
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) expect((await caseOn(d)).doctor).toBe('Dr B');
    const before = puts();
    await settle(3);
    expect(puts()).toBe(before);
  });
});

/* ------------------------------ the instant mirror itself ------------------------------ */

describe.runIf(MIRROR)('the instant mirror between the devices', () => {
  const puts = () => drive.count('putCase') + drive.count('putPhoto') + drive.count('putLibrary') + drive.count('markDeleted') + drive.count('deletePhoto');
  const fileDoctor = () => (JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord }).case.doctor;
  const sameVersionEverywhere = async () => {
    const ats = new Set<number>();
    for (const d of DEVICES) ats.add((await caseOn(d)).updatedAt);
    return ats.size === 1;
  };
  const sender = (frame: string) => (JSON.parse(frame) as { from: string }).from;

  it('a text edit on A is on B and C before any Drive pass; then the passes are no-ops for B and C: three quiet rounds, nothing uploaded by the receivers', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    for (const d of ['B', 'C'] as const) {
      const c = await caseOn(d);
      expect(c.doctor, `on ${d}`).toBe('Dr A');
      expect(c.driveSyncedAt, `${d} counts it as matching Drive at that version`).toBe(c.updatedAt);
    }
    expect(fileDoctor(), 'Drive has nothing of it yet').toBe('');
    // Only A sent anything on the line: what B and C received is never sent on (no echo).
    expect(new Set(line.frames.map(sender))).toEqual(new Set(['deviceA00001']));

    const sent = drive.count('putCase:c1');
    later();
    await pass('A'); // A puts the same version into Drive, as always
    expect(drive.count('putCase:c1')).toBe(sent + 1);
    expect(fileDoctor()).toBe('Dr A');
    const before = puts();
    await settle(3);
    expect(puts(), 'three quiet rounds upload nothing').toBe(before);
    expect(drive.count('putCase:c1')).toBe(sent + 1);
    for (const d of DEVICES) expect((await caseOn(d)).doctor).toBe('Dr A');
    expect(await sameVersionEverywhere()).toBe(true);
    // Drive confirmed the version on B and C: nothing is left waiting to be confirmed.
    for (const d of ['B', 'C'] as const) expect(await (await on(d)).kv.get('drive.mirrorUnconfirmed'), `on ${d}`).toBeUndefined();
  });

  it('a chain of edits on A (ticks, steps, text) reaches B and C one after another, each time without a pass, and the end state is the same everywhere', async () => {
    for (let i = 0; i < 4; i++) {
      later(2);
      await edit('A', (c) => (i === 3 ? void (c.doctor = 'Dr A') : tickStep(c, String(i % 3), ['s01', 's06', 's11'][i % 3]!)));
    }
    for (const d of ['B', 'C'] as const) {
      const c = await caseOn(d);
      expect(view(c).stepsDone, `ticked on ${d}`).toBe(3);
      expect(c.doctor).toBe('Dr A');
    }
    expect(await sameVersionEverywhere()).toBe(true);
    const sent = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1'), 'A sends once; B and C send nothing').toBe(sent + 1);
  });

  describe.each([
    ['both mirrors arrive', false],
    ['both mirrors are lost', true],
  ] as const)('A and B edit different things at once, %s', (_n, lost) => {
    it('every device ends with both edits and the same version, and three more rounds upload nothing', async () => {
      line.held = []; // both edits are made before either mirror reaches the other device
      later();
      await edit('A', (c) => tickStep(c, '0', 's01'));
      later();
      await edit('B', (c) => void (c.steps['1'] = [...(c.steps['1'] ?? []), ...chips(['from-B'])]));
      if (lost) line.held = null;
      else await line.release();
      later();
      await pass('A');
      later();
      await pass('B');
      await settle(3);
      for (const d of DEVICES) {
        const c = await caseOn(d);
        expect(view(c).stepsTotal, `steps on ${d}`).toBe(14);
        expect(Object.keys(c.journey?.marks ?? {}), `ticks on ${d}`).toEqual(['p:0|s01']);
      }
      expect(await sameVersionEverywhere()).toBe(true);
      const before = puts();
      await settle(3);
      expect(puts()).toBe(before);
    });
  });

  it('a concurrent edit the sender had not seen is MERGED into the receiver, never a plain replacement: A\'s tick survives B\'s later save of the same case', async () => {
    // A ticks and puts the tick into Drive (so A counts it as synced); everything A sends is lost, so B never sees the tick. B edits twice; the second mirror reaches A.
    lose = true;
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    later();
    await pass('A');
    later();
    await edit('B', (c) => void (c.steps['2'] = [...(c.steps['2'] ?? []), ...chips(['from-B'])]));
    lose = false;
    expect(Object.keys((await caseOn('A')).journey?.marks ?? {}), 'A still has its own tick').toEqual(['p:0|s01']);
    later();
    await edit('B', (c) => void (c.doctor = 'Dr B')); // B's mirror now reaches A and C: it was made by a device that never saw A's tick
    expect(Object.keys((await caseOn('A')).journey?.marks ?? {}), 'A kept its tick although B\'s copy was newer').toEqual(['p:0|s01']);
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(Object.keys(c.journey?.marks ?? {}), `tick on ${d}`).toEqual(['p:0|s01']);
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(14);
    }
    expect(await sameVersionEverywhere()).toBe(true);
  });

  it('a mirror that arrives late, twice, or out of order changes nothing it should not: the newest version wins and nothing is applied twice', async () => {
    line.held = [];
    later();
    await edit('A', (c) => void (c.doctor = 'v1'));
    later();
    await edit('A', (c) => void (c.doctor = 'v2'));
    expect(line.held!.length).toBe(4); // two versions, each to two devices
    line.held.push(...line.held.slice()); // every message twice
    await line.release((i) => -i); // newest first
    for (const d of ['B', 'C'] as const) expect((await caseOn(d)).doctor, `on ${d}`).toBe('v2');
    // The same two once more after the case moved on: they are older now and are ignored.
    later();
    await edit('B', (c) => void (c.doctor = 'v3'));
    expect((await caseOn('A')).doctor).toBe('v3');
    const old = JSON.parse(line.relayed[0]!) as object;
    await mirrors.A!.receive(liveMessageSchema.parse(old) as LiveMirror);
    expect((await caseOn('A')).doctor, 'an old mirror does not bring the older words back').toBe('v3');
    await settle(3);
    for (const d of DEVICES) expect((await caseOn(d)).doctor).toBe('v3');
  });

  it('a mirror for a case this device has never seen is ignored: the case arrives through Drive, with its pictures', async () => {
    await on('A');
    await db.cases.put(makeCase('c2', tick - 5_000));
    await db.photos.put(makePhoto('c2', 0));
    await edit('A', (c) => void (c.doctor = 'new case'), 'c2'); // a mirror of a case B and C do not have
    for (const d of ['B', 'C'] as const) expect(await (await on(d)).cases.get('c2'), `on ${d}`).toBeUndefined();
    later();
    await pass('A');
    later();
    await pass('B');
    expect((await caseOn('B', 'c2')).doctor).toBe('new case');
    expect((await (await on('B')).photos.where('caseId').equals('c2').toArray()).map((p) => p.id)).toEqual(['c2-p0']);
  });

  it('a picture added on A: B does not apply the mirror (it never carries pictures), asks Drive, and ends with the picture; nothing is deleted on the way', async () => {
    later();
    await on('A');
    await db.photos.put(makePhoto('c1', 1, { updatedAt: Date.now(), createdAt: Date.now() }));
    await edit('A', (c) => void (c.doctor = 'with a picture'));
    // The mirror reached B and C but was not applied: their copies are as they were, and they still have every picture they had.
    for (const d of ['B', 'C'] as const) {
      expect((await caseOn(d)).doctor, `typed words on ${d}`).toBe('');
      expect((await photosOn(d)).map((p) => p.id), `pictures on ${d}`).toEqual(['c1-p0']);
    }
    // A's files reach Drive; the others are told and bring the case with the picture (the full image follows).
    later();
    await pass('A');
    for (const d of ['B', 'C'] as const) {
      expect((await caseOn(d)).doctor, `typed words on ${d}`).toBe('with a picture');
      expect((await photosOn(d)).map((p) => [p.id, !!p.pending]), `pictures on ${d}`).toEqual([
        ['c1-p0', true],
        ['c1-p1', true],
      ]);
    }
    setFullPhotoSource({ provider: drive, db: await on('B'), isOnline: () => true });
    try {
      await ensureFullPhotos('c1');
    } finally {
      setFullPhotoSource(null);
    }
    expect((await photosOn('B')).map((p) => [p.id, !!p.pending])).toEqual([
      ['c1-p0', false],
      ['c1-p1', false],
    ]);
    await settle(3);
    for (const d of DEVICES) expect((await photosOn(d)).map((p) => p.id).sort(), `on ${d}`).toEqual(['c1-p0', 'c1-p1']);
    expect(await sameVersionEverywhere()).toBe(true);
  });

  it('a picture taken away on A while B edits text: B\'s mirror does not delete A\'s picture and A\'s deletion does not come back', async () => {
    later();
    await on('A');
    const photo = (await photosOn('A'))[0]!;
    await db.photos.delete(photo.id);
    await db.tombstones.put({ id: tombstoneId('photo', photo.id), kind: 'photo', refId: photo.id, caseId: 'c1', at: Date.now() });
    await edit('A', (c) => void (c.heroId = null));
    for (const d of ['B', 'C'] as const) expect((await photosOn(d)).map((p) => p.id), `still on ${d} (the mirror carries no deletions)`).toEqual([photo.id]);
    later();
    await pass('A');
    await settle(3);
    for (const d of DEVICES) expect((await photosOn(d)).map((p) => p.id), `on ${d}`).toEqual([]);
  });

  describe.each([
    ['moved to the trash', 'trash'],
    ['deleted for good', 'delete'],
  ] as const)('a case %s on A while B has a mirror of it in flight', (_n, how) => {
    it.each([
      ['the mirror arrives before B looks at Drive', true],
      ['the mirror arrives after B looked at Drive', false],
    ] as const)('the case stays removed (%s)', async (_m, early) => {
      line.held = [];
      later();
      await edit('A', (c) => void (c.doctor = 'last words'));
      later();
      await on('A');
      if (how === 'trash') await trashCase('c1');
      else await deleteCaseForever('c1');
      if (early) await line.release();
      later();
      await pass('A');
      later();
      await pass('B');
      if (!early) await line.release();
      await settle(3);
      for (const d of DEVICES) {
        const row = await (await on(d)).cases.get('c1');
        if (how === 'trash') expect(!!row?.deletedAt, `trashed on ${d}`).toBe(true);
        else expect(row, `gone on ${d}`).toBeUndefined();
      }
    });
  });

  it('a device without the account key sends nothing and ignores what it hears; it converges through Drive alone', async () => {
    keyOf.C = NO_KEY;
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    expect((await caseOn('B')).doctor).toBe('Dr A');
    expect((await caseOn('C')).doctor, 'C cannot open it').toBe('');
    await settle(3);
    expect((await caseOn('C')).doctor, 'C has it through Drive').toBe('Dr A');
    later();
    await edit('C', (c) => tickStep(c, '1', 's06')); // nothing of this goes out on the line
    expect(line.frames.filter((f) => sender(f) === 'deviceC00001')).toHaveLength(0);
    expect(Object.keys((await caseOn('A')).journey?.marks ?? {})).toEqual([]);
    await settle(4);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.doctor, `typing on ${d}`).toBe('Dr A');
      expect(Object.keys(c.journey?.marks ?? {}), `tick on ${d}`).toEqual(['p:1|s06']);
    }
    expect(await sameVersionEverywhere()).toBe(true);
    const before = puts();
    await settle(3);
    expect(puts()).toBe(before);
  });

  it('a device whose line is down hears nothing and catches up through Drive; the mirror of the others is not queued for it', async () => {
    line.setOpen('B', false);
    mirrors.B!.setLine(false, false);
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    expect((await caseOn('C')).doctor).toBe('Dr A');
    expect((await caseOn('B')).doctor, 'B\'s line is closed').toBe('');
    line.setOpen('B', true);
    mirrors.B!.setLine(true, true);
    await line.idle();
    expect((await caseOn('B')).doctor, 'nothing was kept for it').toBe('');
    await settle(3);
    for (const d of DEVICES) expect((await caseOn(d)).doctor).toBe('Dr A');
  });

  it('the sender goes away before it can put the version into Drive: after the wait the receiver sends it itself, and nothing is lost', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'only on the line'));
    expect((await caseOn('B')).doctor).toBe('only on the line');
    // A is gone: it never runs a pass. Time goes by; Drive still has the old version.
    offline.add('A');
    const sent = drive.count('putCase:c1');
    later(2 * 60);
    expect(await demoteUnconfirmed(rigs.B!.database, Date.now()), 'two minutes is not long enough to give up on A').toBe(0);
    later(10 * 60);
    expect(await demoteUnconfirmed(rigs.B!.database, Date.now())).toBe(1);
    await pass('B');
    expect(drive.count('putCase:c1')).toBe(sent + 1);
    expect(fileDoctor()).toBe('only on the line');
    // C hears B's notice and finds the same version: nothing more is sent, by anyone.
    await settle(3);
    expect(drive.count('putCase:c1')).toBe(sent + 1);
    for (const d of ['B', 'C'] as const) expect((await caseOn(d)).doctor).toBe('only on the line');
  });
});

/**
 * The tooth chart's ROWS (one row for the teeth chosen together): a device that knows them and one that does not edit the same case before they have looked at each other. The groups and the
 * photo links of both arrive everywhere, every device reads the same rows with the same photos, the photos of the older device's one row are carried to the rows (asked about, never guessed),
 * and the devices go quiet once the carried links are saved.
 */
describe('the tooth chart\'s rows: a device that knows them and an older one edit the same case', () => {
  const PULP = 'pulpitis.irreversible';
  const K = (id: string) => `i:teeth|${id}`;
  const chart = (teeth: string[], groups?: string[][]) => ({
    formatVersion: 1,
    system: 'FDI',
    dentition: 'permanent',
    teeth: Object.fromEntries(teeth.map((f) => [f, { status: [PULP] }])),
    ...(groups ? { _groups: { [PULP]: groups } } : {}),
  });
  const read = (c: CaseRecord) => diagnosisPoints(c, sp, BUILTIN_TREE, 'en').map((p) => [p.key, p.photos.map((x) => `${x.id}${x.t ? `@${x.t}` : ''}${x.q ? '?' : ''}`)]);
  const shape = async (d: Dev) => {
    const c = await caseOn(d);
    return JSON.stringify({ teeth: c.widgets.teeth, photos: c.pointPhotos, kinds: c.pointKinds });
  };

  it.each([['A', 'B'], ['B', 'A']] as const)('one row for each tooth on the new device, one row with its photos on the old one (%s edits first, then %s)', async (first, second) => {
    const edits = {
      // the new device: 16 and 46 chosen one by one, a photo on each
      A: () =>
        edit('A', (c) => {
          c.widgets = { ...c.widgets, teeth: chart(['16', '46']) };
          c.pointPhotos = { v: 1, points: { [K(`${PULP}@16`)]: [{ id: 'a16', t: '16' }], [K(`${PULP}@46`)]: [{ id: 'a46', t: '46' }] } };
        }),
      // the older device: the same teeth as ONE row, two photos on it
      B: () =>
        edit('B', (c) => {
          c.widgets = { ...c.widgets, teeth: chart(['16', '46']) };
          c.pointPhotos = { v: 1, points: { [K(PULP)]: [{ id: 'b1' }, { id: 'b2', t: '46' }] } };
        }),
    };
    later();
    await edits[first]();
    later();
    await edits[second]();
    await settle(4);

    const expected = [
      [K(`${PULP}@16`), ['a16@16', 'b1?']],
      [K(`${PULP}@46`), ['a46@46', 'b2@46']],
    ];
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(Object.keys(c.pointPhotos!.points).sort(), `links on ${d}`).toEqual([K(PULP), K(`${PULP}@16`), K(`${PULP}@46`)].sort());
      expect(read(c), `rows on ${d}`).toEqual(expected);
    }
    expect(new Set(await Promise.all(DEVICES.map(shape))).size).toBe(1);

    // the device that opens the case carries the old links to the rows and saves them with its next change: everywhere the links are the rows' own, and nothing is lost
    later();
    await edit('A', (c) => {
      const carried = upgradeRows(c);
      if (carried) Object.assign(c, { pointPhotos: carried.pointPhotos, pointKinds: carried.pointKinds, problemPlans: carried.problemPlans });
    });
    await settle(4);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.pointPhotos!.points, `links on ${d}`).toEqual({
        [K(`${PULP}@16`)]: [{ id: 'a16', t: '16' }, { id: 'b1', q: true }],
        [K(`${PULP}@46`)]: [{ id: 'a46', t: '46' }, { id: 'b2', t: '46' }],
      });
      expect(read(c), `rows on ${d}`).toEqual(expected);
    }
    expect(new Set(await Promise.all(DEVICES.map(shape))).size).toBe(1);
    const before = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1'), 'quiet once saved').toBe(before);
  });

  it.each([['A', 'B'], ['B', 'A']] as const)('the groups a device chose come in with its teeth: 16 + 46 together on the new device, 26 added on the older one (%s edits first, then %s)', async (first, second) => {
    const edits = {
      A: () =>
        edit('A', (c) => {
          c.widgets = { ...c.widgets, teeth: chart(['16', '46'], [['16', '46']]) };
          c.pointPhotos = { v: 1, points: { [K(PULP)]: [{ id: 'a1' }] } };
        }),
      B: () =>
        edit('B', (c) => {
          // (the older device has no groups: its chart has the three teeth)
          c.widgets = { ...c.widgets, teeth: chart(['16', '46', '26']) };
        }),
    };
    later();
    await edits[first]();
    later();
    await edits[second]();
    await settle(4);
    const reads = [];
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(Object.keys(c.widgets.teeth as object), `chart on ${d}`).toContain('_groups');
      expect((c.widgets.teeth as { _groups: unknown })._groups, `groups on ${d}`).toEqual({ [PULP]: [['16', '46']] });
      reads.push(read(c));
    }
    // 16 + 46 stay ONE row (the photo that was on the option's row is asked about: the option has two rows now), 26 is a row of its own
    expect(reads[0]).toEqual([
      [K(`${PULP}@16,46`), ['a1?']],
      [K(`${PULP}@26`), []],
    ]);
    expect(reads[1]).toEqual(reads[0]);
    expect(reads[2]).toEqual(reads[0]);
    expect(new Set(await Promise.all(DEVICES.map(shape))).size).toBe(1);
  });
});

/* ------------------------------ change notes themselves ------------------------------ */

describe.runIf(NOTES)('change notes between the devices', () => {
  const puts = () => drive.count('putCase') + drive.count('putPhoto') + drive.count('putLibrary') + drive.count('markDeleted') + drive.count('deletePhoto');
  const fileDoctor = () => (JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord }).case.doctor;
  const sameVersionEverywhere = async () => {
    const ats = new Set<number>();
    for (const d of DEVICES) ats.add((await caseOn(d)).updatedAt);
    return ats.size === 1;
  };
  const senders = () => new Set(line.frames.map((f) => (JSON.parse(f) as { from: string }).from));

  it('a text edit on A is on B and C before any Drive pass, as a version that matches what A will send; then the passes are no-ops for B and C and download nothing', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    for (const d of ['B', 'C'] as const) {
      const c = await caseOn(d);
      expect(c.doctor, `on ${d}`).toBe('Dr A');
      expect(c.driveSyncedAt, `${d} counts it as matching Drive at that version`).toBe(c.updatedAt);
    }
    expect(fileDoctor(), 'Drive has nothing of it yet').toBe('');
    expect(senders()).toEqual(new Set(['deviceA00001'])); // (what B and C received is never sent on)
    expect(line.frames.every((f) => (JSON.parse(f) as { type: string }).type === 'notes'), 'no whole case on the line').toBe(true);
    const sent = drive.count('putCase:c1');
    const reads = drive.count('getCaseKnown');
    later();
    await pass('A');
    expect(drive.count('putCase:c1')).toBe(sent + 1);
    expect(fileDoctor()).toBe('Dr A');
    const before = puts();
    await settle(3);
    expect(puts(), 'three quiet rounds upload nothing').toBe(before);
    expect(drive.count('getCaseKnown'), 'B and C already hold that very version: nothing is downloaded').toBe(reads);
    for (const d of DEVICES) expect((await caseOn(d)).doctor).toBe('Dr A');
    expect(await sameVersionEverywhere()).toBe(true);
    for (const d of ['B', 'C'] as const) expect(await (await on(d)).kv.get('drive.mirrorUnconfirmed'), `on ${d}`).toBeUndefined();
  });

  it('a chain of edits on A (ticks, steps, text) reaches B and C one after another, each time without a pass, and the end state is the same everywhere', async () => {
    for (let i = 0; i < 4; i++) {
      later(2);
      await edit('A', (c) => (i === 3 ? void (c.doctor = 'Dr A') : tickStep(c, String(i % 3), ['s01', 's06', 's11'][i % 3]!)));
    }
    for (const d of ['B', 'C'] as const) {
      const c = await caseOn(d);
      expect(view(c).stepsDone, `ticked on ${d}`).toBe(3);
      expect(c.doctor).toBe('Dr A');
    }
    expect(await sameVersionEverywhere()).toBe(true);
    const sent = drive.count('putCase:c1');
    await settle(3);
    expect(drive.count('putCase:c1'), 'A sends once; B and C send nothing').toBe(sent + 1);
  });

  it('a save that holds a change notes cannot carry (the patient link) is a normal newer version for the others, with the notes of the same save already there', async () => {
    later();
    await edit('A', (c) => {
      tickStep(c, '0', 's01');
      c.patientPage = { id: 'PAGEA00000000001', key: 'k'.repeat(43), lang: 'en', photoIds: [], showName: true, say: {}, createdAt: Date.now(), updatedAt: Date.now(), hash: 'h1' };
    });
    for (const d of ['B', 'C'] as const) expect(view(await caseOn(d)).stepsDone, `the tick reached ${d} at once`).toBe(1);
    later();
    await pass('A');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(c.patientPage?.id, `link on ${d}`).toBe('PAGEA00000000001');
      expect(view(c).stepsDone, `tick on ${d}`).toBe(1);
    }
    expect(await sameVersionEverywhere()).toBe(true);
  });

  it('A and B edit different things at once, before either has heard of the other: every device ends with both edits and the same version, and three more rounds upload nothing', async () => {
    line.held = [];
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    later();
    await edit('B', (c) => void (c.steps['1'] = [...(c.steps['1'] ?? []), ...chips(['from-B'])]));
    await line.release();
    later();
    await pass('A');
    later();
    await pass('B');
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsTotal, `steps on ${d}`).toBe(14);
      expect(Object.keys(c.journey?.marks ?? {}), `ticks on ${d}`).toEqual(['p:0|s01']);
    }
    expect(await sameVersionEverywhere()).toBe(true);
    const before = puts();
    await settle(3);
    expect(puts()).toBe(before);
  });

  it('every message is lost: Google Drive alone still brings everything, at the next full look (change notes never make the old way worse)', async () => {
    lose = true;
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    later();
    await edit('A', (c) => void (c.doctor = 'Dr A'));
    later();
    await pass('A');
    lose = false;
    later(31 * 60); // (the half hour after which every device makes its full look)
    await settle(3);
    for (const d of DEVICES) {
      const c = await caseOn(d);
      expect(view(c).stepsDone, `tick on ${d}`).toBe(1);
      expect(c.doctor, `text on ${d}`).toBe('Dr A');
    }
    expect(await sameVersionEverywhere()).toBe(true);
  });

  it('the case is switched off for change notes on one device: that device works the old way and the others still get its changes through Drive', async () => {
    offline.add('C'); // (this rig turns notes off for a device that is offline; it also runs no passes)
    later();
    await edit('A', (c) => tickStep(c, '0', 's01'));
    offline.delete('C');
    later();
    await pass('A');
    await settle(3);
    for (const d of DEVICES) expect(view(await caseOn(d)).stepsDone, `tick on ${d}`).toBe(1);
  });

});

});
