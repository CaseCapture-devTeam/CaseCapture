import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PhotoRecord, Tag } from '@/domain/types';
import { saveCase } from '@/features/cases/repo';
import { tombstoneId } from '@/domain/types';
import { addStage, cycleMark, deriveJourney, setAddedSteps, writeJourney } from '@/features/cases/journey';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The owner's rule, with three devices of one dentist and one Drive: "every action of one account must be the same on all its devices". When two devices
 * both change the same case before they have looked at each other, nothing either of them did is lost: ticks, added steps, photos, the patient link, the
 * team sharing. Each device is its own database; a "pass" is a fresh engine run on that device (restore first, then upload), like the real app.
 */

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

const dbName = (d: Dev) => `${tag}-${d}`;
const later = (seconds = 60) => void (tick += seconds * 1000);

async function on(d: Dev) {
  current = d;
  return openUserDb(dbName(d));
}

async function pass(d: Dev, opts: { confirmed?: boolean } = {}) {
  const database = await on(d);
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
    restore: {
      isOpen: (id) => openOn[d].has(id),
      mayReplaceOpen: (id) => forced.has(id),
      onOpenReplaced: (id) => void reloaded.push(`${d}:${id}`),
      labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
      placeholder: () => pic(1, 'image/png'),
    },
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
async function edit(d: Dev, change: (c: CaseRecord) => void): Promise<void> {
  await on(d);
  const c = structuredClone((await caseOn(d))!);
  change(c);
  await saveCase(c);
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
      expect(c.doctor, `typing on ${d}`).toBe(last === 'A' ? 'Dr Typed on A' : '');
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
      expect((await caseOn(d)).doctor, `typing on ${d}`).toBe(last === 'B' ? 'Dr B' : '');
    }
    expect(drive.fulls.has('c1/c1-p1')).toBe(true);
    const file = JSON.parse(drive.cases.get('c1')!.json) as { photos: { id: string }[] };
    expect(file.photos.map((p) => p.id).sort()).toEqual(['c1-p0', 'c1-p1']);
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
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
    expect(JSON.parse(drive.cases.get('c1')!.json).case.steps['1']).toHaveLength(5);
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
