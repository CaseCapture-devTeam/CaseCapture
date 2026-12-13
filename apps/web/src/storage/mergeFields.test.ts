import { describe, expect, it } from 'vitest';
import type { CaseJourney, CaseRecord, Tag } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { chipKeysOf, noteChipChanges } from '@/features/cases/chipLog';
import { cycleMark, markKey } from '@/features/cases/journey';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { mergeCaseFields, sameCaseContent } from './mergeFields';
import { mergePatientPageCharge } from './merge';

const chips = (...names: string[]): Tag[] => names.map((text) => ({ text, hl: false }));
const make = (over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(BUILT_IN_SPECIALTIES.endo!), id: 'c1', createdAt: 1, updatedAt: 1000, syncId: 'sync-1', ...over });
const marksOf = (c: CaseRecord) => Object.fromEntries(Object.entries(c.journey?.marks ?? {}).map(([k, m]) => [k, m.at ?? m.s]));
const keysOf = (c: CaseRecord) => Object.keys(c.journey?.marks ?? {}).sort();
const texts = (tags: Tag[] | undefined) => (tags ?? []).map((t) => t.text);

const PAGE = (id: string, createdAt: number, extra: Record<string, unknown> = {}) => ({ id, key: 'k'.repeat(43), lang: 'en' as const, photoIds: [], showName: true, say: {}, createdAt, updatedAt: createdAt, hash: 'h', ...extra });
const TEAM = (id: string, appliedSeq: number, extra: Record<string, unknown> = {}) => ({ id, key: 'k'.repeat(43), showPatient: false, allowExport: false, sharedAt: 1, publishedAt: 2, hash: 'h', appliedSeq, ...extra });

describe('typed content is the winner\'s', () => {
  it('patient, complaint, notes, doctor, chip wording of a chip both have and the rationale come from the winner', () => {
    const winner = make({ updatedAt: 2000, patient: { ...make().patient, name: 'Winner', cc: 'pain' }, doctor: 'Dr W', justify: { a: 'winner words' }, notes: { include: true, rows: 3, date: true, wire: false, next: true } });
    const loser = make({ updatedAt: 1500, patient: { ...make().patient, name: 'Loser', cc: 'swelling' }, doctor: 'Dr L', justify: { a: 'loser words', b: 'only loser' }, notes: { include: false, rows: 9, date: false, wire: true, next: false } });
    const m = mergeCaseFields(winner, loser);
    expect(m.patient.name).toBe('Winner');
    expect(m.patient.cc).toBe('pain');
    expect(m.doctor).toBe('Dr W');
    expect(m.notes).toEqual(winner.notes);
    expect(m.justify).toEqual({ a: 'winner words' });
  });

  it('is pure: neither copy is changed, and the result is a new object', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('a') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('b') } });
    const w = JSON.stringify(winner);
    const l = JSON.stringify(loser);
    const m = mergeCaseFields(winner, loser);
    expect(JSON.stringify(winner)).toBe(w);
    expect(JSON.stringify(loser)).toBe(l);
    m.steps['0']![0]!.text = 'changed';
    expect(winner.steps['0']![0]!.text).toBe('a');
  });

  it('the merged copy is one past the newer of the two, whichever way round they are given', () => {
    const a = make({ updatedAt: 2000 });
    const b = make({ updatedAt: 1500 });
    expect(mergeCaseFields(a, b).updatedAt).toBe(2001);
    expect(mergeCaseFields(b, a).updatedAt).toBe(2001);
  });

  it('the device bookkeeping is the winner\'s', () => {
    const winner = make({ updatedAt: 2000, driveFolderId: 'folder-w', driveSyncedAt: 900 });
    const loser = make({ updatedAt: 1500, driveFolderId: 'folder-l', driveSyncedAt: 1400 });
    expect(mergeCaseFields(winner, loser)).toMatchObject({ driveFolderId: 'folder-w', driveSyncedAt: 900 });
  });
});

describe('journey marks (ticks)', () => {
  const steps = { '0': chips('s1', 's2', 's3') };
  const tick = (c: CaseRecord, text: string, at: number) => void (c.journey = cycleMark(c.journey, 'p:0', text, at));

  it('a tick only one side has is kept (union by step)', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 100);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's2', 200);
    const m = mergeCaseFields(winner, loser);
    expect(marksOf(m)).toEqual({ 'p:0|s1': 100, 'p:0|s2': 200 });
  });

  it('when both have the step, the newer tick wins (the winner on a tie)', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 100 }, 'p:0|s2': { s: 'done', at: 300 }, 'p:0|s3': { s: 'done', at: 50 } } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 400 }, 'p:0|s2': { s: 'done', at: 250 }, 'p:0|s3': { s: 'done', at: 50 } } } });
    expect(marksOf(mergeCaseFields(winner, loser))).toEqual({ 'p:0|s1': 400, 'p:0|s2': 300, 'p:0|s3': 50 });
  });

  it('a step done on the winner but skipped (no date) on the loser: the dated one is the newer', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'skipped' } } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 10 } } } });
    expect(mergeCaseFields(winner, loser).journey?.marks).toEqual({ 'p:0|s1': { s: 'done', at: 10 } });
  });

  it('a tick only the loser has is kept only if its step still exists in the merged steps', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('s1') } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s2': { s: 'done', at: 5 }, 'p:0|gone': { s: 'done', at: 6 } } } });
    // s2 is a step the loser added (so it comes in with its tick); "gone" is no step anywhere
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['s1', 's2', 's3']);
    expect(keysOf(m)).toEqual(['p:0|s2']);
  });

  it('a mark that points to an added stage comes in with that stage', () => {
    const winner = make({ updatedAt: 2000 });
    const loser = make({ updatedAt: 1500, journey: { v: 1, added: [{ id: 'x:one', specialty: 'ortho', title: 'T', steps: chips('al1') }], marks: { 'x:one|al1': { s: 'done', at: 7 } } } });
    const m = mergeCaseFields(winner, loser);
    expect(keysOf(m)).toEqual(['x:one|al1']);
    expect(m.journey?.added?.[0]?.id).toBe('x:one');
  });

  it('an un-tick on the loser (after the winner\'s tick) removes the tick', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 100);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's1', 50);
    tick(loser, 's1', 300); // un-tick at 300
    expect(loser.journey?.cleared).toEqual({ 'p:0|s1': 300 });
    const m = mergeCaseFields(winner, loser);
    expect(keysOf(m)).toEqual([]);
    expect(m.journey?.cleared).toEqual({ 'p:0|s1': 300 }); // remembered, for a third device
  });

  it('an un-tick on the winner removes the loser\'s older tick', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 100);
    tick(winner, 's1', 300);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's1', 100);
    expect(keysOf(mergeCaseFields(winner, loser))).toEqual([]);
  });

  it('a tick newer than the un-tick stays, and the memory of the un-tick is dropped', () => {
    const winner = make({ updatedAt: 2000, steps });
    tick(winner, 's1', 500);
    const loser = make({ updatedAt: 1500, steps });
    tick(loser, 's1', 100);
    tick(loser, 's1', 300); // un-ticked at 300, ticked again on the winner at 500
    const m = mergeCaseFields(winner, loser);
    expect(marksOf(m)).toEqual({ 'p:0|s1': 500 });
    expect(m.journey?.cleared).toBeUndefined();
  });

  it('a skipped step (no date) is removed by any un-tick', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'skipped' } } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, cleared: { 'p:0|s1': 40 } } });
    expect(keysOf(mergeCaseFields(winner, loser))).toEqual([]);
  });

  it('the memory of an un-tick for a step that is not there is not carried over', () => {
    const winner = make({ updatedAt: 2000, steps });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, cleared: { 'p:0|s1': 40, 'p:0|nothere': 50 } } });
    expect(mergeCaseFields(winner, loser).journey?.cleared).toEqual({ 'p:0|s1': 40 });
  });

  it('the markKey of a step is the key used (case of the text does not matter)', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('Extractions') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('extractions') }, journey: { v: 1, marks: { [markKey('p:0', 'EXTRACTIONS')]: { s: 'done', at: 9 } } } });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['Extractions']); // not added twice
    expect(keysOf(m)).toEqual(['p:0|extractions']);
  });
});

describe('steps and stages the loser added', () => {
  it('are appended to the winner\'s list in the loser\'s order; ones both have are not repeated (compared as chips are)', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'B', 'C') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('b', 'X', 'a', 'Y') } });
    expect(texts(mergeCaseFields(winner, loser).steps['0'])).toEqual(['A', 'B', 'C', 'X', 'Y']);
  });

  it('13 + 2 added on the other device is 15 on both, from either side', () => {
    const base = Array.from({ length: 13 }, (_, i) => `s${i}`);
    const a = make({ updatedAt: 2000, steps: { '0': chips(...base) } });
    const b = make({ updatedAt: 1500, steps: { '0': chips(...base, 'n1', 'n2') } });
    for (const [w, l] of [[a, b], [b, a]] as const) expect(texts(mergeCaseFields(w, l).steps['0'])).toHaveLength(15);
  });

  it('a slot only the loser has comes in; an empty or damaged slot is ignored', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A') } });
    const loser = make({ updatedAt: 1500, steps: { '1': chips('N'), '2': [], '3': 'x' as never, '4': [{ nope: 1 }] as never } });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['1'])).toEqual(['N']);
    expect(m.steps['2']).toBeUndefined();
    expect(m.steps['3']).toBeUndefined();
  });

  it('a step the winner REMOVED comes back when no copy has a memory of the removal (an older app version): nothing the loser added is ever lost', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A') } }); // removed B
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'B') } });
    expect(texts(mergeCaseFields(winner, loser).steps['0'])).toEqual(['A', 'B']);
  });

  it('added stages: one only the loser has comes in whole (steps, owner); one both have gets the loser\'s new steps', () => {
    const winner = make({
      updatedAt: 2000,
      journey: { v: 1, added: [{ id: 'x:both', specialty: 'ortho', title: 'Both', steps: chips('w1') }], stages: { 'x:both': { owner: 'Dr W' } } },
    });
    const loser = make({
      updatedAt: 1500,
      journey: {
        v: 1,
        added: [
          { id: 'x:both', specialty: 'ortho', title: 'Both L', steps: chips('w1', 'l1') },
          { id: 'x:only', specialty: 'perio', title: 'Only', steps: chips('p1', 'p2') },
        ],
        stages: { 'x:both': { owner: 'Dr L' }, 'x:only': { owner: 'Dr P' } },
      },
    });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j.added?.map((a) => [a.id, a.title, a.steps.map((t) => t.text)])).toEqual([
      ['x:both', 'Both', ['w1', 'l1']],
      ['x:only', 'Only', ['p1', 'p2']],
    ]);
    expect(j.stages).toEqual({ 'x:both': { owner: 'Dr W' }, 'x:only': { owner: 'Dr P' } });
  });

  it('the winner\'s order, hidden stages, stage owners and notes, and next visit are kept', () => {
    const winner = make({ updatedAt: 2000, journey: { v: 1, order: ['p:1', 'p:0'], hidden: ['p:2'], stages: { 'p:0': { owner: 'W', note: 'wn' } }, nextVisit: '2026-05-01' } });
    const loser = make({ updatedAt: 1500, journey: { v: 1, order: ['p:0', 'p:1'], hidden: [], stages: { 'p:0': { owner: 'L' }, 'p:1': { owner: 'L1' } }, nextVisit: '2026-06-01' } });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j).toMatchObject({ order: ['p:1', 'p:0'], hidden: ['p:2'], nextVisit: '2026-05-01', stages: { 'p:0': { owner: 'W', note: 'wn' } } });
    expect(j.stages?.['p:1']).toBeUndefined();
  });

  it('a journey only the loser has comes in (pruned to steps that exist); one only the winner has stays as it is', () => {
    const steps = { '0': chips('s1') };
    const withJourney = make({ updatedAt: 1500, steps, journey: { v: 1, marks: { 'p:0|s1': { s: 'done', at: 3 }, 'p:0|zzz': { s: 'done', at: 4 } }, nextVisit: '2026-05-01' } });
    const plain = make({ updatedAt: 2000, steps });
    const m = mergeCaseFields(plain, withJourney);
    expect(keysOf(m)).toEqual(['p:0|s1']);
    expect(m.journey?.nextVisit).toBe('2026-05-01');
    const m2 = mergeCaseFields(withJourney, plain);
    expect(m2.journey).toEqual(withJourney.journey); // untouched, including its dangling mark
  });
});

describe('photos linked to steps and points, and the teeth of a step', () => {
  const steps = { '0': chips('s1', 's2') };
  it('journey.photos and journey.teeth: union by step, the winner\'s list when both have the step', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, photos: { 'p:0|s1': [{ id: 'w1', r: 'b' }] }, teeth: { 'p:0|s1': ['11'] } } });
    const loser = make({
      updatedAt: 1500,
      steps,
      journey: { v: 1, photos: { 'p:0|s1': [{ id: 'l1', r: 'a' }], 'p:0|s2': [{ id: 'l2', r: 'd' }] }, teeth: { 'p:0|s1': ['12'], 'p:0|s2': ['21'] } },
    });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j.photos).toEqual({ 'p:0|s1': [{ id: 'w1', r: 'b' }], 'p:0|s2': [{ id: 'l2', r: 'd' }] });
    expect(j.teeth).toEqual({ 'p:0|s1': ['11'], 'p:0|s2': ['21'] });
  });

  it('a photo belongs to one step: a loser\'s link to a photo the winner already linked elsewhere is not repeated', () => {
    const winner = make({ updatedAt: 2000, steps, journey: { v: 1, photos: { 'p:0|s1': [{ id: 'same', r: 'b' }] } } });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, photos: { 'p:0|s2': [{ id: 'same', r: 'a' }, { id: 'other', r: 'a' }] } } });
    expect(mergeCaseFields(winner, loser).journey!.photos).toEqual({ 'p:0|s1': [{ id: 'same', r: 'b' }], 'p:0|s2': [{ id: 'other', r: 'a' }] });
  });

  it('links to a step that is not there are not carried over', () => {
    const winner = make({ updatedAt: 2000, steps });
    const loser = make({ updatedAt: 1500, steps, journey: { v: 1, photos: { 'p:0|ghost': [{ id: 'x', r: 'b' }] }, teeth: { 'p:0|ghost': ['11'] } } });
    const j = mergeCaseFields(winner, loser).journey;
    expect(j?.photos).toBeUndefined();
    expect(j?.teeth).toBeUndefined();
  });

  it('pointKinds: the other copy\'s flips first, the winner\'s on top; none on either side leaves none', () => {
    const winner = make({ updatedAt: 2000, pointKinds: { v: 1, k: { 'c:straight profile': 'p', 'i:teeth|missing': 'f' } } });
    const loser = make({ updatedAt: 1500, pointKinds: { v: 1, k: { 'c:straight profile': 'f', 'c:spacing': 'f' } } });
    expect(mergeCaseFields(winner, loser).pointKinds).toEqual({ v: 1, k: { 'c:straight profile': 'p', 'c:spacing': 'f', 'i:teeth|missing': 'f' } });
    expect(mergeCaseFields(make({ updatedAt: 2000 }), loser).pointKinds).toEqual(loser.pointKinds);
    expect(mergeCaseFields(winner, make({ updatedAt: 1500 })).pointKinds).toEqual(winner.pointKinds);
    expect('pointKinds' in mergeCaseFields(make({ updatedAt: 2000 }), make({ updatedAt: 1500 }))).toBe(false);
  });

  it('pointPhotos: union by point, the winner\'s list when both have the point', () => {
    const winner = make({ updatedAt: 2000, pointPhotos: { v: 1, points: { 'c:caries': [{ id: 'w1' }] } } });
    const loser = make({ updatedAt: 1500, pointPhotos: { v: 1, points: { 'c:caries': [{ id: 'l1' }], 'i:teeth|caries.deep': [{ id: 'l2', t: '16' }] } } });
    expect(mergeCaseFields(winner, loser).pointPhotos).toEqual({ v: 1, points: { 'c:caries': [{ id: 'w1' }], 'i:teeth|caries.deep': [{ id: 'l2', t: '16' }] } });
    // only one side has them
    expect(mergeCaseFields(make({ updatedAt: 2000 }), loser).pointPhotos?.points['c:caries']).toEqual([{ id: 'l1' }]);
    expect(mergeCaseFields(winner, make({ updatedAt: 1500 })).pointPhotos).toEqual(winner.pointPhotos);
  });
});

describe('findings, problems, plan, tooth charts', () => {
  it('findings and problem chips only the loser has are added; the winner\'s stay', () => {
    const winner = make({ updatedAt: 2000, findings: [{ text: 'Caries 16', flag: true }], problem: { '0': chips('Pain') } });
    const loser = make({ updatedAt: 1500, findings: [{ text: 'caries 16', flag: false }, { text: 'Cracked 21', flag: false }], problem: { '0': chips('pain', 'Swelling'), '1': chips('Mobility') } });
    const m = mergeCaseFields(winner, loser);
    expect(m.findings).toEqual([{ text: 'Caries 16', flag: true }, { text: 'Cracked 21', flag: false }]);
    expect(texts(m.problem['0'])).toEqual(['Pain', 'Swelling']);
    expect(texts(m.problem['1'])).toEqual(['Mobility']);
  });

  it('plan values: added per row (matched by id, then by name); a row only the loser has is added; its rationale comes with an added value', () => {
    const winner = make({
      updatedAt: 2000,
      plan: [
        { id: 'r1', label: 'Treatment', values: ['Root canal'] },
        { id: 'r2', label: 'Restoration', values: [] },
      ],
      justify: { 'why_treatment__root canal': 'winner words' },
    });
    const loser = make({
      updatedAt: 1500,
      plan: [
        { id: 'r1', label: 'Treatment', values: ['root canal', 'Crown'] },
        { id: 'other-id', label: 'RESTORATION', values: ['Post'] },
        { id: 'r9', label: 'Referral', values: ['Perio'] },
      ],
      justify: { 'why_treatment__crown': 'because', 'why_treatment__root canal': 'loser words' },
    });
    const m = mergeCaseFields(winner, loser);
    expect(m.plan.map((r) => [r.label, r.values])).toEqual([
      ['Treatment', ['Root canal', 'Crown']],
      ['Restoration', ['Post']],
      ['Referral', ['Perio']],
    ]);
    expect(m.justify).toEqual({ 'why_treatment__root canal': 'winner words', 'why_treatment__crown': 'because' });
  });

  it('a tooth that only the loser has comes in; a tooth both have keeps the winner\'s entry; names of own options come along', () => {
    const chart = (teeth: Record<string, unknown>, labels?: Record<string, unknown>) => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth, ...(labels ? { labels } : {}) });
    const winner = make({ updatedAt: 2000, widgets: { teeth: chart({ '16': { status: ['caries'] } }), other: { x: 1 } } });
    const loser = make({
      updatedAt: 1500,
      widgets: { teeth: chart({ '16': { status: ['crack'] }, '26': { status: ['my.opt'] } }, { 'my.opt': 'My option' }), other: { x: 2 } },
    });
    const m = mergeCaseFields(winner, loser);
    const t = m.widgets.teeth as { teeth: Record<string, unknown>; labels?: Record<string, unknown> };
    expect(t.teeth).toEqual({ '16': { status: ['caries'] }, '26': { status: ['my.opt'] } });
    expect(t.labels).toEqual({ 'my.opt': 'My option' });
    expect(m.widgets.other).toEqual({ x: 1 }); // other widget data: the winner's
  });

  it('the planned-treatment chart too; a chart the winner does not have is not taken over; no new tooth leaves the winner\'s chart untouched', () => {
    const plan = (teeth: Record<string, unknown>) => ({ formatVersion: 1, teeth });
    const winner = make({ updatedAt: 2000, widgets: { teethPlan: plan({ '11': { plan: ['crown'] } }) } });
    const loser = make({ updatedAt: 1500, widgets: { teethPlan: plan({ '12': { plan: ['extraction'] } }), teeth: plan({ '13': { status: ['caries'] } }) } });
    const m = mergeCaseFields(winner, loser);
    expect((m.widgets.teethPlan as { teeth: object }).teeth).toEqual({ '11': { plan: ['crown'] }, '12': { plan: ['extraction'] } });
    expect(m.widgets.teeth).toBeUndefined();
    const same = mergeCaseFields(winner, make({ updatedAt: 1500, widgets: { teethPlan: plan({ '11': { plan: ['other'] } }) } }));
    expect(same.widgets.teethPlan).toEqual(winner.widgets.teethPlan);
  });
});

describe('export, link, sharing, charges', () => {
  it('exportedAt is the later of the two (and stays null when neither exported); sharedAt too', () => {
    expect(mergeCaseFields(make({ updatedAt: 2, exportedAt: 100 }), make({ updatedAt: 1, exportedAt: 300 })).exportedAt).toBe(300);
    expect(mergeCaseFields(make({ updatedAt: 2, exportedAt: 400 }), make({ updatedAt: 1, exportedAt: null })).exportedAt).toBe(400);
    expect(mergeCaseFields(make({ updatedAt: 2, exportedAt: null }), make({ updatedAt: 1, exportedAt: null })).exportedAt).toBeNull();
    expect(mergeCaseFields(make({ updatedAt: 2, sharedAt: null }), make({ updatedAt: 1, sharedAt: 50 })).sharedAt).toBe(50);
  });

  it('status and case type are the winner\'s', () => {
    const m = mergeCaseFields(make({ updatedAt: 2, status: 'done' as never, casetype: 'W' }), make({ updatedAt: 1, status: 'draft', casetype: 'L' }));
    expect(m).toMatchObject({ status: 'done', casetype: 'W' });
  });

  it('the patient page: only the loser has one -> taken; the same page -> the winner\'s; two pages -> the older one (the link the patient holds)', () => {
    const none = make({ updatedAt: 2 });
    const p1 = make({ updatedAt: 1, patientPage: PAGE('AAAAAAAAAAAAAAAA', 100) });
    expect(mergeCaseFields(none, p1).patientPage?.id).toBe('AAAAAAAAAAAAAAAA');
    expect(mergeCaseFields(p1, none).patientPage?.id).toBe('AAAAAAAAAAAAAAAA');
    const sameWinner = make({ updatedAt: 2, patientPage: PAGE('AAAAAAAAAAAAAAAA', 100, { hash: 'new' }) });
    expect(mergeCaseFields(sameWinner, p1).patientPage?.hash).toBe('new');
    const older = make({ updatedAt: 1, patientPage: PAGE('BBBBBBBBBBBBBBBB', 50) });
    const newer = make({ updatedAt: 2, patientPage: PAGE('CCCCCCCCCCCCCCCC', 500) });
    expect(mergeCaseFields(newer, older).patientPage?.id).toBe('BBBBBBBBBBBBBBBB');
    expect(mergeCaseFields(older, newer).patientPage?.id).toBe('BBBBBBBBBBBBBBBB');
  });

  it('the page charge, the team charge: from whichever side has them (the later confirmation when both)', () => {
    const a = make({ updatedAt: 2, patientPageCharge: { chargedAt: 10 }, teamCharge: { chargedAt: 20 } });
    const b = make({ updatedAt: 1, patientPageCharge: { chargedAt: 30 } });
    const m = mergeCaseFields(a, b);
    expect(m.patientPageCharge).toEqual({ chargedAt: 30 });
    expect(m.teamCharge).toEqual({ chargedAt: 20 });
    expect(mergeCaseFields(b, a).teamCharge).toEqual({ chargedAt: 20 });
    expect(mergeCaseFields(make({ updatedAt: 2 }), make({ updatedAt: 1, patientPageCharge: { legacy: true } })).patientPageCharge).toEqual({ legacy: true });
    expect(mergePatientPageCharge({ legacy: true }, { chargedAt: 5 })).toEqual({ chargedAt: 5 });
    expect(mergePatientPageCharge({ chargedAt: 5 }, { legacy: true })).toEqual({ chargedAt: 5 });
    expect(mergePatientPageCharge(undefined, undefined)).toBeUndefined();
  });

  it('team: the winner\'s with the journal position moved forward; kept when only the loser has it', () => {
    const m = mergeCaseFields(make({ updatedAt: 2, team: TEAM('TEAMAAAAAAAAAAAA', 3, { hash: 'w' }) }), make({ updatedAt: 1, team: TEAM('TEAMAAAAAAAAAAAA', 9, { hash: 'l' }) }));
    expect(m.team).toMatchObject({ hash: 'w', appliedSeq: 9 });
    expect(mergeCaseFields(make({ updatedAt: 2 }), make({ updatedAt: 1, team: TEAM('TEAMBBBBBBBBBBBB', 1) })).team?.id).toBe('TEAMBBBBBBBBBBBB');
    expect(mergeCaseFields(make({ updatedAt: 2, team: TEAM('TEAMCCCCCCCCCCCC', 1) }), make({ updatedAt: 1, team: TEAM('TEAMDDDDDDDDDDDD', 1) })).team?.id).toBe('TEAMCCCCCCCCCCCC');
  });

  it('the paid-export memory (newest cycle), the counting stamp, the sync id, the revival memory and the trash', () => {
    const winner = make({ updatedAt: 2, charge: { cycle: 1, chargedAt: 10, photoHashes: [] }, countedAt: null, syncId: undefined as never, deletedAt: null });
    const loser = make({ updatedAt: 1, charge: { cycle: 2, chargedAt: 5, photoHashes: [] }, countedAt: 7, syncId: 'sid', revivedAt: 99, deletedAt: 500, trashAct: { at: 500, on: true } });
    const m = mergeCaseFields(winner, loser);
    expect(m.charge?.cycle).toBe(2);
    expect(m.countedAt).toBe(7);
    expect(m.syncId).toBe('sid');
    expect(m.revivedAt).toBe(99);
    expect(m.deletedAt).toBe(500);
    expect(m.trashAct).toEqual({ at: 500, on: true });
  });
});

describe('chips one copy removed (the chip memory)', () => {
  const log = (born: Record<string, number>, gone: Record<string, number>) => ({ v: 1 as const, ...(Object.keys(born).length ? { born } : {}), ...(Object.keys(gone).length ? { gone } : {}) });
  /** Both ways round: the copy saved last wins, and it does not matter which device that was. */
  const both = (a: CaseRecord, b: CaseRecord): CaseRecord[] => [mergeCaseFields({ ...a, updatedAt: 2000 }, { ...b, updatedAt: 1500 }), mergeCaseFields({ ...b, updatedAt: 2000 }, { ...a, updatedAt: 1500 })];

  it('removed on the winner and still on the loser: stays removed', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 300 }) });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'B') } });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['A']);
    expect(m.chipLog).toEqual({ v: 1, gone: { 's:0|b': 300 } });
  });

  it('removed on the loser (an older copy) and still on the winner: removed', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'B') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 300 }) });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['A']);
    expect(m.chipLog).toEqual({ v: 1, gone: { 's:0|b': 300 } });
  });

  it('removed on one device, then added again on the other LATER: present (whichever copy is the newer one)', () => {
    const removed = make({ steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 100 }) });
    const readded = make({ steps: { '0': chips('A', 'B') }, chipLog: log({ 's:0|b': 200 }, {}) });
    for (const m of both(removed, readded)) {
      expect(texts(m.steps['0']).map((t) => t.toLowerCase()).sort()).toEqual(['a', 'b']);
      expect(m.chipLog).toEqual({ v: 1, born: { 's:0|b': 200 } });
    }
  });

  it('removed on one device AFTER the other added it: removed', () => {
    const removed = make({ steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 300 }) });
    const added = make({ steps: { '0': chips('A', 'B') }, chipLog: log({ 's:0|b': 200 }, {}) });
    for (const m of both(removed, added)) {
      expect(texts(m.steps['0'])).toEqual(['A']);
      expect(m.chipLog).toEqual({ v: 1, gone: { 's:0|b': 300 } });
    }
  });

  it('removed and added again on the same device, while the other still holds it from before: present', () => {
    const same = make({ steps: { '0': chips('A', 'B') }, chipLog: log({ 's:0|b': 200 }, {}) });
    const old = make({ steps: { '0': chips('A', 'B') } });
    for (const m of both(same, old)) expect(texts(m.steps['0']).sort()).toEqual(['A', 'B']);
  });

  it('a chip with no birth time is older than any removal; with no memory at all a removal cannot be proven and the chip comes in', () => {
    const withLog = make({ steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 100 }) });
    const plain = make({ steps: { '0': chips('A', 'B') } });
    // the memory says B was removed after the plain copy's B was made (it has no birth time): removed on both sides, as a base chip is older than any removal
    for (const m of both(withLog, plain)) expect(texts(m.steps['0'])).toEqual(['A']);
    const two = both(make({ steps: { '0': chips('A') } }), plain);
    // no memory at all on the side that lacks it: the chip is an addition and comes in (the old limit)
    for (const m of two) expect(texts(m.steps['0']).sort()).toEqual(['A', 'B']);
  });

  it('a removal takes the step\'s tick, the memory of its un-tick, its photos and its teeth with it, the winner\'s own marks too', () => {
    const steps = { '0': chips('s1', 's2', 's3') };
    const journey: CaseJourney = {
      v: 1,
      marks: { 'p:0|s1': { s: 'done', at: 10 }, 'p:0|s2': { s: 'done', at: 20 } },
      cleared: { 'p:0|s3': 5 },
      photos: { 'p:0|s2': [{ id: 'ph2', r: 'b' }], 'p:0|s1': [{ id: 'ph1', r: 'b' }] },
      teeth: { 'p:0|s2': ['11'], 'p:0|s1': ['12'] },
    };
    const keeper = make({ steps, journey });
    const remover = make({ steps: { '0': chips('s1') }, chipLog: log({}, { 's:0|s2': 300, 's:0|s3': 300 }) });
    for (const m of both(keeper, remover)) {
      expect(texts(m.steps['0'])).toEqual(['s1']);
      expect(m.journey?.marks).toEqual({ 'p:0|s1': { s: 'done', at: 10 } });
      expect(m.journey?.cleared).toBeUndefined();
      expect(m.journey?.photos).toEqual({ 'p:0|s1': [{ id: 'ph1', r: 'b' }] });
      expect(m.journey?.teeth).toEqual({ 'p:0|s1': ['12'] });
    }
  });

  it('a photo freed by a removed step can be linked to another step (a photo belongs to one step)', () => {
    const keeper = make({ steps: { '0': chips('s1', 's2') }, journey: { v: 1, photos: { 'p:0|s2': [{ id: 'same', r: 'b' }] } } });
    const remover = make({ steps: { '0': chips('s1') }, chipLog: log({}, { 's:0|s2': 300 }), journey: { v: 1, photos: { 'p:0|s1': [{ id: 'same', r: 'b' }] } } });
    // the keeper is the winner: its link for s2 goes with s2, so the remover's link to the same photo for s1 is free to come in
    const m = mergeCaseFields({ ...keeper, updatedAt: 2000 }, { ...remover, updatedAt: 1500 });
    expect(m.journey?.photos).toEqual({ 'p:0|s1': [{ id: 'same', r: 'b' }] });
  });

  it('the winner\'s step the loser never had a journey for: removed all the same, ticks gone', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('s1', 's2') }, journey: { v: 1, marks: { 'p:0|s2': { s: 'done', at: 3 } } } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('s1') }, chipLog: log({}, { 's:0|s2': 100 }) });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['s1']);
    expect(m.journey?.marks).toBeUndefined();
  });

  it('a step removed on the winner that the loser holds with a tick: neither the step nor its tick comes in', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('s1') }, chipLog: log({}, { 's:0|s2': 300 }) });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('s1', 's2') }, journey: { v: 1, marks: { 'p:0|s2': { s: 'done', at: 9 } }, photos: { 'p:0|s2': [{ id: 'p', r: 'b' }] } } });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['s1']);
    expect(m.journey?.marks).toBeUndefined();
    expect(m.journey?.photos).toBeUndefined();
  });

  it('steps of a stage both have: a removal on either side holds; a stage only one side has is judged the same way; a stage removed whole comes back without the removed steps', () => {
    const stage = (steps: string[]) => ({ id: 'x:one', specialty: 'ortho', title: 'Ortho', steps: chips(...steps) });
    const winner = make({ updatedAt: 2000, journey: { v: 1, added: [stage(['a1', 'a2'])] }, chipLog: log({}, { 'x:one|a3': 300 }) });
    const loser = make({ updatedAt: 1500, journey: { v: 1, added: [stage(['a1', 'a3', 'a4'])] }, chipLog: log({ 'x:one|a4': 400 }, { 'x:one|a2': 350 }) });
    const j = mergeCaseFields(winner, loser).journey!;
    // a3: removed by the winner (300) after the loser's copy (no birth); a2: removed by the loser (350) after the winner's copy (no birth); a4: added by the loser
    expect(j.added?.[0]?.steps.map((t) => t.text)).toEqual(['a1', 'a4']);

    // the stage exists only on the loser; the winner removed one of its steps earlier
    const only = mergeCaseFields(make({ updatedAt: 2000, chipLog: log({}, { 'x:one|a1': 300 }) }), make({ updatedAt: 1500, journey: { v: 1, added: [stage(['a1', 'a2'])] } }));
    expect(only.journey?.added?.[0]?.steps.map((t) => t.text)).toEqual(['a2']);
    // the stage exists only on the winner; the loser removed one of its steps
    const other = mergeCaseFields(make({ updatedAt: 2000, journey: { v: 1, added: [stage(['a1', 'a2'])] } }), make({ updatedAt: 1500, chipLog: log({}, { 'x:one|a1': 300 }) }));
    expect(other.journey?.added?.[0]?.steps.map((t) => t.text)).toEqual(['a2']);
  });

  it('findings: removed on one side stays removed; added later on the other side stays', () => {
    const winner = make({ updatedAt: 2000, findings: [{ text: 'Caries 16', flag: false }], chipLog: log({}, { 'f|cracked 21': 300 }) });
    const loser = make({ updatedAt: 1500, findings: [{ text: 'Caries 16', flag: false }, { text: 'Cracked 21', flag: false }, { text: 'Abscess 11', flag: true }], chipLog: log({ 'f|abscess 11': 400 }, {}) });
    const m = mergeCaseFields(winner, loser);
    expect(m.findings.map((f) => f.text)).toEqual(['Caries 16', 'Abscess 11']);
    // and the other way round: the loser removed a finding the winner still has
    const m2 = mergeCaseFields(make({ updatedAt: 2000, findings: [{ text: 'Caries 16', flag: false }, { text: 'Cracked 21', flag: false }] }), make({ updatedAt: 1500, findings: [{ text: 'Caries 16', flag: false }], chipLog: log({}, { 'f|cracked 21': 100 }) }));
    expect(m2.findings.map((f) => f.text)).toEqual(['Caries 16']);
  });

  it('problem chips: removed in a column on either side', () => {
    const winner = make({ updatedAt: 2000, problem: { '0': chips('Pain'), '1': chips('Mobility') }, chipLog: log({}, { 'p:0|swelling': 300 }) });
    const loser = make({ updatedAt: 1500, problem: { '0': chips('Pain', 'Swelling'), '1': [] }, chipLog: log({}, { 'p:1|mobility': 200 }) });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.problem['0'])).toEqual(['Pain']);
    expect(texts(m.problem['1'])).toEqual([]);
  });

  it('plan values: removed on either side, in a row both have, and in a row the winner lacks; rows themselves still come in', () => {
    const winner = make({
      updatedAt: 2000,
      plan: [
        { id: 'r1', label: 'Treatment', values: ['Root canal', 'Crown'] },
        { id: 'r3', label: 'Follow-up', values: ['Review'] },
      ],
      chipLog: log({}, { 'v:r1|post': 300, 'v:r9|perio': 300 }),
    });
    const loser = make({
      updatedAt: 1500,
      plan: [
        { id: 'r1', label: 'Treatment', values: ['Root canal', 'Post'] },
        { id: 'r9', label: 'Referral', values: ['Perio', 'Ortho'] },
      ],
      chipLog: log({}, { 'v:r1|crown': 250, 'v:r3|review': 250 }),
    });
    const m = mergeCaseFields(winner, loser);
    expect(m.plan.map((r) => [r.id, r.values])).toEqual([
      ['r1', ['Root canal']],
      ['r3', []],
      ['r9', ['Ortho']],
    ]);
  });

  it('a plan row that has another id in the other copy is judged by each copy\'s own ids', () => {
    const winner = make({ updatedAt: 2000, plan: [{ id: 'mine', label: 'Treatment', values: ['A'] }], chipLog: log({}, { 'v:mine|b': 300 }) });
    const loser = make({ updatedAt: 1500, plan: [{ id: 'theirs', label: 'treatment', values: ['A', 'B'] }] });
    expect(mergeCaseFields(winner, loser).plan[0]?.values).toEqual(['A']);
    const m = mergeCaseFields(make({ updatedAt: 2000, plan: [{ id: 'mine', label: 'Treatment', values: ['A', 'B'] }] }), make({ updatedAt: 1500, plan: [{ id: 'theirs', label: 'treatment', values: ['A'] }], chipLog: log({}, { 'v:theirs|b': 300 }) }));
    expect(m.plan[0]?.values).toEqual(['A']);
  });

  it('the merged memory: the later time per chip, "gone" only for chips that are not there, "born" only for chips that are', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'C') }, chipLog: log({ 's:0|c': 120, 's:0|old': 5 }, { 's:0|b': 300, 's:0|z': 50 }) });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'C', 'D') }, chipLog: log({ 's:0|c': 150, 's:0|d': 400 }, { 's:0|b': 310, 's:0|z': 70 }) });
    const m = mergeCaseFields(winner, loser);
    // c is in the result: born is the later 150; d is added by the loser (born 400); b stays removed (gone 310); z is not anywhere (gone 70); "old" is not a chip here any more
    expect(m.chipLog).toEqual({ v: 1, born: { 's:0|c': 150, 's:0|d': 400 }, gone: { 's:0|b': 310, 's:0|z': 70 } });
  });

  it('the memory is cut to the newest 300 of each map', () => {
    const gone = Object.fromEntries(Array.from({ length: 280 }, (_, i) => [`s:0|a${i}`, 1000 + i]));
    const gone2 = Object.fromEntries(Array.from({ length: 280 }, (_, i) => [`s:0|b${i}`, 5000 + i]));
    const m = mergeCaseFields(make({ updatedAt: 2000, chipLog: log({}, gone) }), make({ updatedAt: 1500, chipLog: log({}, gone2) }));
    expect(Object.keys(m.chipLog?.gone ?? {})).toHaveLength(300);
    expect(m.chipLog?.gone?.['s:0|b279']).toBe(5279);
    expect(m.chipLog?.gone?.['s:0|a0']).toBeUndefined();
  });

  it('merging again settles: the same result whichever copy is merged in, and a second merge changes nothing', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 300 }) });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'B', 'C') }, chipLog: log({ 's:0|c': 400 }, {}) });
    const once = mergeCaseFields(winner, loser);
    expect(sameCaseContent(mergeCaseFields(once, loser), once)).toBe(true);
    expect(sameCaseContent(mergeCaseFields(once, winner), once)).toBe(true);
    // (the other way round, the plan lines and the sync id are the other copy's: the chips and the memory are what must agree)
    const back = mergeCaseFields(loser, once);
    expect(back.steps).toEqual(once.steps);
    expect(back.chipLog).toEqual(once.chipLog);
  });

  it('a removal is content: when it is the only difference the merge counts as having changed something', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'B') } });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A') }, chipLog: log({}, { 's:0|b': 300 }) });
    const m = mergeCaseFields(winner, loser);
    expect(texts(m.steps['0'])).toEqual(['A']);
    expect(sameCaseContent(m, winner)).toBe(false);
    // and the memory alone is a difference too (a removal both copies already agree on, but one does not know the time of)
    expect(sameCaseContent(make({ chipLog: log({}, { 'f|x': 5 }) }), make())).toBe(false);
  });
});

describe('sameCaseContent', () => {
  it('ignores the version and the device bookkeeping, and the order of keys', () => {
    const a = make({ updatedAt: 1, driveFolderId: 'x', driveSyncedAt: 1 });
    const b = { ...a, updatedAt: 99, driveFolderId: 'y', driveSyncedAt: 50 } as CaseRecord;
    expect(sameCaseContent(a, b)).toBe(true);
    expect(sameCaseContent(a, { ...a, doctor: 'Dr X' })).toBe(false);
    const reordered = JSON.parse(JSON.stringify({ ...a, patient: Object.fromEntries(Object.entries(a.patient).reverse()) })) as CaseRecord;
    expect(sameCaseContent(a, reordered)).toBe(true);
  });

  it('merging in a copy that adds nothing changes nothing; merging again changes nothing (it settles)', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': chips('A', 'B') } });
    const same = make({ updatedAt: 1500, steps: { '0': chips('B', 'A') } });
    expect(sameCaseContent(mergeCaseFields(winner, same), winner)).toBe(true);
    const loser = make({ updatedAt: 1500, steps: { '0': chips('A', 'C') } });
    const once = mergeCaseFields(winner, loser);
    expect(sameCaseContent(once, winner)).toBe(false);
    expect(sameCaseContent(mergeCaseFields(once, loser), once)).toBe(true);
    expect(sameCaseContent(mergeCaseFields(once, winner), once)).toBe(true);
  });
});

/* ------------------------------ symmetry: the same result whichever side is "the winner" ------------------------------ */

/** A small deterministic random generator, so a failing case can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomCase(r: () => number, updatedAt: number): CaseRecord {
  const pool = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
  const pick = (n: number) => pool.filter(() => r() < n);
  const steps: CaseRecord['steps'] = { '0': chips(...pick(0.6)), '1': chips(...pick(0.4)) };
  const marks: NonNullable<CaseJourney['marks']> = {};
  const cleared: Record<string, number> = {};
  for (const slot of ['0', '1']) {
    for (const t of texts(steps[slot])) {
      const roll = r();
      const at = 1 + Math.floor(r() * 1000);
      if (roll < 0.35) marks[`p:${slot}|${t}`] = { s: 'done', at };
      else if (roll < 0.55) cleared[`p:${slot}|${t}`] = at;
    }
  }
  const added = r() < 0.5 ? [{ id: `x:${r() < 0.5 ? 'one' : 'two'}`, specialty: 'ortho', title: 'T', steps: chips(...pick(0.3)) }] : undefined;
  const journey: CaseJourney = { v: 1, ...(Object.keys(marks).length ? { marks } : {}), ...(Object.keys(cleared).length ? { cleared } : {}), ...(added ? { added } : {}), ...(r() < 0.5 && texts(steps['0']).includes('s1') ? { photos: { 'p:0|s1': [{ id: `ph${Math.floor(r() * 4)}`, r: 'b' as const }] } } : {}) };
  // The dentist's flips of a point between finding and problem (drawn last, so the draws above are what they always were).
  const kinds: Record<string, 'f' | 'p'> = {};
  for (const key of ['c:crowding', 'c:straight profile', 'i:teeth|caries.deep', 'i:ceph|x']) if (r() < 0.5) kinds[key] = r() < 0.5 ? 'f' : 'p';
  return make({
    updatedAt,
    steps,
    journey,
    ...(Object.keys(kinds).length ? { pointKinds: { v: 1 as const, k: kinds } } : {}),
    exportedAt: r() < 0.5 ? Math.floor(r() * 1000) + 1 : null,
    findings: pick(0.3).map((text) => ({ text: `f-${text}`, flag: false })),
    patientPage: r() < 0.5 ? PAGE(r() < 0.5 ? 'AAAAAAAAAAAAAAAA' : 'BBBBBBBBBBBBBBBB', r() < 0.5 ? 10 : 20) : undefined,
    teamCharge: r() < 0.5 ? { chargedAt: 5 + Math.floor(r() * 50) } : undefined,
  });
}

const chipSet = (tags: Tag[] | undefined) => [...new Set(texts(tags).map((t) => t.toLowerCase()))].sort();

/** What must be the same on every device whichever copy the merge started from: the sets of steps, the ticks, the photos linked, the export stamp. */
function actions(c: CaseRecord) {
  return {
    steps: Object.fromEntries(Object.entries(c.steps).map(([k, v]) => [k, chipSet(v)]).filter(([, v]) => (v as string[]).length)),
    added: Object.fromEntries((c.journey?.added ?? []).map((a) => [a.id, chipSet(a.steps)])),
    marks: c.journey?.marks ?? {},
    cleared: c.journey?.cleared ?? {},
    photoLinks: Object.keys(c.journey?.photos ?? {}).sort(),
    findings: chipSet(c.findings.map((f) => ({ text: f.text, hl: false }))),
    exportedAt: c.exportedAt,
    patientPage: c.patientPage?.id ?? null,
    teamCharge: c.teamCharge?.chargedAt ?? null,
    kindKeys: Object.keys(c.pointKinds?.k ?? {}).sort(),
  };
}

describe('property: merge(a, b) and merge(b, a) agree on the actions', () => {
  it('300 random pairs: same steps (as sets), added stages, ticks and un-ticks, step photo links, findings, export stamp, patient link, team charge', () => {
    const r = rng(20261013);
    for (let i = 0; i < 300; i++) {
      const a = randomCase(r, 2000);
      const b = randomCase(r, 1500);
      const ab = mergeCaseFields(a, b);
      const ba = mergeCaseFields(b, a);
      const x = actions(ab);
      const y = actions(ba);
      // The dated ticks must agree; photo links agree on which steps carry one (the photo chosen for a step is the winner's when both have the step).
      expect(x.marks, `marks, pair ${i}`).toEqual(y.marks);
      expect(x.cleared, `cleared, pair ${i}`).toEqual(y.cleared);
      expect(x.steps, `steps, pair ${i}`).toEqual(y.steps);
      expect(x.added, `added, pair ${i}`).toEqual(y.added);
      expect(x.photoLinks, `steps that carry photos, pair ${i}`).toEqual(y.photoLinks);
      expect(x.findings, `findings, pair ${i}`).toEqual(y.findings);
      expect(x.exportedAt, `exportedAt, pair ${i}`).toEqual(y.exportedAt);
      expect(x.patientPage, `link, pair ${i}`).toEqual(y.patientPage);
      expect(x.teamCharge, `team charge, pair ${i}`).toEqual(y.teamCharge);
      expect(x.kindKeys, `flipped points, pair ${i}`).toEqual(y.kindKeys);
      expect(ab.updatedAt).toBe(ba.updatedAt);
    }
  });

  it('a flip is never lost: every point either copy flipped is in the result, with the winner\'s choice when both flipped it', () => {
    const r = rng(99);
    for (let i = 0; i < 300; i++) {
      const a = randomCase(r, 2000);
      const b = randomCase(r, 1500);
      const m = mergeCaseFields(a, b);
      for (const key of new Set([...Object.keys(a.pointKinds?.k ?? {}), ...Object.keys(b.pointKinds?.k ?? {})])) {
        expect(m.pointKinds?.k[key], `${key}, pair ${i}`).toBe(a.pointKinds?.k[key] ?? b.pointKinds?.k[key]);
      }
      if (!a.pointKinds && !b.pointKinds) expect(m.pointKinds).toBeUndefined();
    }
  });

  it('a merge never loses a tick or a step either side added (unless an un-tick that is newer says so)', () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const a = randomCase(r, 2000);
      const b = randomCase(r, 1500);
      const m = mergeCaseFields(a, b);
      for (const src of [a, b]) {
        for (const slot of Object.keys(src.steps)) for (const t of texts(src.steps[slot])) expect(chipSet(m.steps[slot]), `step ${slot}/${t}`).toContain(t.toLowerCase());
        for (const [k, mark] of Object.entries(src.journey?.marks ?? {})) {
          const other = src === a ? b : a;
          const stillThere = k.split('|')[1] && Object.values(m.steps).some((tags) => chipSet(tags).includes(k.split('|')[1]!));
          if (!stillThere) continue;
          const newestClear = Math.max(src.journey?.cleared?.[k] ?? 0, other.journey?.cleared?.[k] ?? 0);
          const newestMark = Math.max(mark.at ?? 0, other.journey?.marks?.[k]?.at ?? 0);
          if (newestMark > newestClear) expect(m.journey?.marks?.[k], `tick ${k} (pair ${i})`).toBeDefined();
        }
      }
    }
  });
});

/* ------------------------------ removals and re-adds, with times ------------------------------ */

/** Two devices start from one case and each does a few real actions (remove a chip, add one) at its own times; the editor's `noteChipChanges` writes the memory. */
function baseWithChips(): CaseRecord {
  return make({
    steps: { '0': chips('s1', 's2', 's3'), '1': chips('t1', 't2') },
    findings: [{ text: 'f-a', flag: false }, { text: 'f-b', flag: false }],
    problem: { '0': chips('pa', 'pb') },
    plan: [{ id: 'r1', label: 'Treatment', values: ['v1', 'v2'] }],
    journey: { v: 1, added: [{ id: 'x:one', specialty: 'ortho', title: 'T', steps: chips('a1', 'a2') }], marks: { 'p:0|s1': { s: 'done', at: 5 }, 'x:one|a1': { s: 'done', at: 6 } } },
  });
}

/** Every list of chips in a case, by the key the memory uses. */
function chipLists(c: CaseRecord): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [slot, list] of Object.entries(c.steps)) out[`s:${slot}`] = chipSet(list);
  for (const a of c.journey?.added ?? []) out[a.id] = chipSet(a.steps);
  out.f = chipSet(c.findings.map((f) => ({ text: f.text, hl: false })));
  for (const [col, list] of Object.entries(c.problem)) out[`p:${col}`] = chipSet(list);
  for (const row of c.plan) out[`v:${row.id}`] = [...new Set(row.values.map((v) => v.toLowerCase()))].sort();
  return out;
}

const POOL = ['n1', 'n2', 'n3'];

/** One real action on a device: remove a random chip, or add one (a new word or one that was removed before), then write the memory at time `t`. */
function act(c: CaseRecord, r: () => number, t: number): CaseRecord {
  const next = structuredClone(c);
  const lists: Array<{ get: () => string[]; set: (v: string[]) => void }> = [
    { get: () => texts(next.steps['0']), set: (v) => void (next.steps['0'] = chips(...v)) },
    { get: () => texts(next.steps['1']), set: (v) => void (next.steps['1'] = chips(...v)) },
    { get: () => texts(next.journey!.added![0]!.steps), set: (v) => void (next.journey!.added![0]!.steps = chips(...v)) },
    { get: () => next.findings.map((f) => f.text), set: (v) => void (next.findings = v.map((text) => ({ text, flag: false }))) },
    { get: () => texts(next.problem['0']), set: (v) => void (next.problem['0'] = chips(...v)) },
    { get: () => next.plan[0]!.values, set: (v) => void (next.plan[0]!.values = v) },
  ];
  const l = lists[Math.floor(r() * lists.length)]!;
  const cur = l.get();
  const everySeen = ['s1', 's2', 's3', 't1', 't2', 'f-a', 'f-b', 'pa', 'pb', 'v1', 'v2', 'a1', 'a2', ...POOL];
  if (cur.length && r() < 0.5) {
    const drop = cur[Math.floor(r() * cur.length)]!;
    l.set(cur.filter((x) => x !== drop));
  } else {
    const pick = everySeen[Math.floor(r() * everySeen.length)]!;
    if (!cur.some((x) => x.toLowerCase() === pick)) l.set([...cur, pick]);
  }
  // (like the editor, a tick goes when its step goes)
  const present = chipKeysOf(next);
  for (const k of Object.keys(next.journey?.marks ?? {})) if (!present.has(k.startsWith('p:') ? `s:${k.slice(2)}` : k)) delete next.journey!.marks![k];
  const log = noteChipChanges(c, next, t);
  if (log) next.chipLog = log;
  else delete next.chipLog;
  return next;
}

function afterActions(r: () => number, updatedAt: number, startAt: number): CaseRecord {
  let c = baseWithChips();
  let t = startAt;
  const n = Math.floor(r() * 7);
  for (let i = 0; i < n; i++) {
    t += 1 + Math.floor(r() * 40);
    c = act(c, r, t);
  }
  return { ...c, updatedAt };
}

describe('property: removals and re-adds, with times', () => {
  it('300 random pairs: merge(a, b) and merge(b, a) hold the same chips, ticks and memory, and each chip follows the later of "added" and "removed"', () => {
    const r = rng(20261014);
    let ruledOut = 0;
    let keptAlone = 0;
    for (let i = 0; i < 300; i++) {
      // The two devices act at overlapping times (so removals and re-adds cross each other); 1 is the base.
      const a = afterActions(r, 2000, 10 + Math.floor(r() * 60));
      const b = afterActions(r, 1500, 10 + Math.floor(r() * 60));
      const ab = mergeCaseFields(a, b);
      const ba = mergeCaseFields(b, a);
      expect(chipLists(ab), `chips, pair ${i}`).toEqual(chipLists(ba));
      expect(ab.journey?.marks ?? {}, `marks, pair ${i}`).toEqual(ba.journey?.marks ?? {});
      expect(ab.journey?.cleared ?? {}, `cleared, pair ${i}`).toEqual(ba.journey?.cleared ?? {});
      expect(ab.chipLog ?? null, `memory, pair ${i}`).toEqual(ba.chipLog ?? null);

      // The model: a chip is in the result when both copies have it; when only one has it, it is out only if the other copy removed it LATER than this one added it
      // (a chip with no birth time is older than any removal).
      const la = chipLists(a);
      const lb = chipLists(b);
      const m = chipLists(ab);
      const stamp = (c: CaseRecord, key: string, field: 'born' | 'gone') => c.chipLog?.[field]?.[key] ?? 0;
      for (const list of Object.keys(la)) {
        for (const word of new Set([...la[list]!, ...(lb[list] ?? [])])) {
          const key = `${list}|${word}`;
          const inA = la[list]!.includes(word);
          const inB = (lb[list] ?? []).includes(word);
          let expected: boolean;
          if (inA && inB) expected = true;
          else if (inA) expected = !(stamp(b, key, 'gone') > stamp(a, key, 'born'));
          else expected = !(stamp(a, key, 'gone') > stamp(b, key, 'born'));
          expect(m[list]!.includes(word), `${key} in pair ${i}`).toBe(expected);
          if (inA !== inB && expected) keptAlone++;
          if (inA !== inB && !expected) ruledOut++;
        }
      }
      // A tick belongs to a step that is there.
      const live = new Set(Object.entries(m).flatMap(([list, words]) => words.map((w) => `${list.startsWith('s:') ? `p:${list.slice(2)}` : list}|${w}`)));
      for (const k of Object.keys(ab.journey?.marks ?? {})) expect(live.has(k), `tick ${k} of a step that is gone, pair ${i}`).toBe(true);
      // The memory is consistent: no chip is both there and "gone", none is "born" and not there; every map is within its cap.
      const keys = chipKeysOf(ab);
      for (const k of Object.keys(ab.chipLog?.gone ?? {})) expect(keys.has(k)).toBe(false);
      for (const k of Object.keys(ab.chipLog?.born ?? {})) expect(keys.has(k)).toBe(true);
      // Merging the result with either copy again changes nothing (it settles).
      expect(sameCaseContent(mergeCaseFields(ab, a), ab), `settle with a, pair ${i}`).toBe(true);
      expect(sameCaseContent(mergeCaseFields(ab, b), ab), `settle with b, pair ${i}`).toBe(true);
    }
    // The random actions really do cross each other: chips held by one copy only are both ruled out and kept, many times.
    expect(ruledOut).toBeGreaterThan(40);
    expect(keptAlone).toBeGreaterThan(40);
  });
});
describe('a whole added stage or plan row one copy removed (the chip memory)', () => {
  const log = (born: Record<string, number>, gone: Record<string, number>) => ({ v: 1 as const, ...(Object.keys(born).length ? { born } : {}), ...(Object.keys(gone).length ? { gone } : {}) });
  const stage = (id: string, ...steps: string[]) => ({ id, specialty: 'ortho', title: 'Ortho', steps: chips(...steps) });
  const both = (a: CaseRecord, b: CaseRecord): CaseRecord[] => [mergeCaseFields({ ...a, updatedAt: 2000 }, { ...b, updatedAt: 1500 }), mergeCaseFields({ ...b, updatedAt: 2000 }, { ...a, updatedAt: 1500 })];

  it('the keys: g:<stageId> for an added stage (also an empty one) and r:<rowId> for a plan row (also an empty one)', () => {
    const keys = chipKeysOf({ journey: { v: 1, added: [stage('x:one'), stage('x:two', 'a')] }, plan: [{ id: 'r1', label: 'T', values: [] }, { id: 'r2', label: 'U', values: ['v'] }] });
    expect([...keys].sort()).toEqual(['g:x:one', 'g:x:two', 'r:r1', 'r:r2', 'v:r2|v', 'x:two|a']);
  });

  it('the editor memory notes a stage or row that goes and one that comes back', () => {
    const had = make({ journey: { v: 1, added: [stage('x:one', 'a')] }, plan: [{ id: 'r1', label: 'T', values: ['v'] }] });
    const without = make({ journey: undefined, plan: [] });
    const gone = noteChipChanges(had, without, 500)!;
    expect(gone.gone).toMatchObject({ 'g:x:one': 500, 'r:r1': 500, 'x:one|a': 500, 'v:r1|v': 500 });
    const back = noteChipChanges({ ...without, chipLog: gone }, had, 900)!;
    expect(back.born).toMatchObject({ 'g:x:one': 900, 'r:r1': 900 });
    expect(back.gone?.['g:x:one']).toBeUndefined();
  });

  it('a stage the winner removed, still on the loser (with a tick, a photo link, settings and a place in the order): it does not come back, and nothing of it does', () => {
    const winner = make({ updatedAt: 2000, journey: { v: 1, order: ['p:0'] }, chipLog: log({}, { 'g:x:one': 300, 'x:one|a1': 300 }) });
    const loser = make({
      updatedAt: 1500,
      journey: { v: 1, added: [stage('x:one', 'a1')], order: ['p:0', 'x:one'], stages: { 'x:one': { note: 'n' } }, marks: { 'x:one|a1': { s: 'done', at: 9 } }, photos: { 'x:one|a1': [{ id: 'p', r: 'b' }] } },
    });
    const m = mergeCaseFields(winner, loser);
    expect(m.journey?.added).toBeUndefined();
    expect(JSON.stringify(m.journey)).not.toContain('x:one');
    expect(m.chipLog?.gone?.['g:x:one']).toBe(300);
  });

  it('a stage the loser removed, still on the winner (with its tick and settings): it is removed from the winner too, with everything of it', () => {
    const winner = make({
      updatedAt: 2000,
      steps: { '0': chips('s1') },
      journey: { v: 1, added: [stage('x:one', 'a1'), stage('x:keep', 'k1')], order: ['p:0', 'x:one', 'x:keep'], stages: { 'x:one': { note: 'n' }, 'x:keep': { note: 'k' } }, marks: { 'x:one|a1': { s: 'done', at: 9 }, 'x:keep|k1': { s: 'done', at: 10 } }, cleared: { 'x:one|a2': 4 } },
    });
    const loser = make({ updatedAt: 1500, steps: { '0': chips('s1') }, journey: { v: 1, added: [stage('x:keep', 'k1')] }, chipLog: log({}, { 'g:x:one': 300, 'x:one|a1': 300 }) });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j.added?.map((a) => a.id)).toEqual(['x:keep']);
    expect(j.order).toEqual(['p:0', 'x:keep']);
    expect(Object.keys(j.stages ?? {})).toEqual(['x:keep']);
    expect(Object.keys(j.marks ?? {})).toEqual(['x:keep|k1']);
    expect(j.cleared).toBeUndefined();
  });

  it('removed on one device, made again on the other LATER: present, whichever copy is the newer one; made again EARLIER: removed', () => {
    const removed = make({ journey: undefined, chipLog: log({}, { 'g:x:one': 100, 'x:one|a1': 100 }) });
    const later = make({ journey: { v: 1, added: [stage('x:one', 'a1')] }, chipLog: log({ 'g:x:one': 200, 'x:one|a1': 200 }, {}) });
    for (const m of both(removed, later)) expect(m.journey?.added?.map((a) => a.id)).toEqual(['x:one']);
    const earlier = make({ journey: { v: 1, added: [stage('x:one', 'a1')] }, chipLog: log({ 'g:x:one': 50, 'x:one|a1': 50 }, {}) });
    for (const m of both(removed, earlier)) expect(m.journey?.added).toBeUndefined();
  });

  it('the loser has the only journey and the winner removed its stage: it comes in without that stage', () => {
    const winner = make({ updatedAt: 2000, journey: undefined, chipLog: log({}, { 'g:x:one': 300, 'x:one|a1': 300 }) });
    const loser = make({ updatedAt: 1500, journey: { v: 1, added: [stage('x:one', 'a1'), stage('x:two', 'b1')], order: ['x:one', 'x:two'], stages: { 'x:one': { note: 'n' } }, marks: { 'x:one|a1': { s: 'done', at: 9 } } } });
    const j = mergeCaseFields(winner, loser).journey!;
    expect(j.added?.map((a) => a.id)).toEqual(['x:two']);
    expect(j.order).toEqual(['x:two']);
    expect(j.stages).toBeUndefined();
    expect(j.marks).toBeUndefined();
  });

  it('a plan row the winner removed does not come back from the loser; one the loser removed leaves the winner; later re-adds keep it; without a memory a row still comes in', () => {
    const rows = [{ id: 'r1', label: 'Treatment', values: ['Crown'] }, { id: 'r2', label: 'Follow-up', values: ['Review'] }];
    const winner = make({ updatedAt: 2000, plan: [rows[0]!], chipLog: log({}, { 'r:r2': 300, 'v:r2|review': 300 }) });
    const loser = make({ updatedAt: 1500, plan: rows });
    expect(mergeCaseFields(winner, loser).plan.map((r) => r.id)).toEqual(['r1']);
    const m2 = mergeCaseFields(make({ updatedAt: 2000, plan: rows }), make({ updatedAt: 1500, plan: [rows[0]!], chipLog: log({}, { 'r:r2': 300, 'v:r2|review': 300 }) }));
    expect(m2.plan.map((r) => r.id)).toEqual(['r1']);
    // put back later on the other device
    const removed = make({ plan: [rows[0]!], chipLog: log({}, { 'r:r2': 100, 'v:r2|review': 100 }) });
    const readded = make({ plan: rows, chipLog: log({ 'r:r2': 200, 'v:r2|review': 200 }, {}) });
    for (const m of both(removed, readded)) expect(m.plan.map((r) => r.id).sort()).toEqual(['r1', 'r2']);
    // an older app version left no memory: the row stays (empty of the values that were removed), as before
    const noMemory = mergeCaseFields(make({ updatedAt: 2000, plan: rows }), make({ updatedAt: 1500, plan: [rows[0]!] }));
    expect(noMemory.plan.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('a row that has another id in the other copy but the same label is the same row (not removed)', () => {
    const winner = make({ updatedAt: 2000, plan: [{ id: 'mine', label: 'Treatment', values: ['A'] }] });
    const loser = make({ updatedAt: 1500, plan: [{ id: 'theirs', label: 'treatment', values: ['A'] }], chipLog: log({}, { 'r:other': 300 }) });
    expect(mergeCaseFields(winner, loser).plan.map((r) => r.id)).toEqual(['mine']);
  });

  it('hidden built-in stages are a setting of the case: they follow the winner (reported, not changed)', () => {
    const winner = make({ updatedAt: 2000, journey: { v: 1, hidden: ['p:1'] } });
    const loser = make({ updatedAt: 1500, journey: { v: 1, hidden: ['p:2'] } });
    expect(mergeCaseFields(winner, loser).journey?.hidden).toEqual(['p:1']);
    expect(mergeCaseFields(loser, winner).journey?.hidden).toEqual(['p:2']);
  });
});

/* ------------------------------ whole stages and plan rows, with times ------------------------------ */

/** A case with two added stages and two plan rows, ticks and settings in the stages: the structure the property below removes and puts back. */
function baseWithStructure(): CaseRecord {
  return make({
    steps: { '0': chips('s1', 's2') },
    plan: [
      { id: 'r1', label: 'Treatment', values: ['v1', 'v2'] },
      { id: 'r2', label: 'Follow-up', values: ['w1'] },
    ],
    journey: {
      v: 1,
      added: [
        { id: 'x:one', specialty: 'ortho', title: 'One', steps: chips('a1', 'a2') },
        { id: 'x:two', specialty: 'ortho', title: 'Two', steps: chips('b1') },
      ],
      order: ['p:0', 'x:one', 'x:two'],
      stages: { 'x:one': { note: 'first' }, 'x:two': { note: 'second' } },
      marks: { 'x:one|a1': { s: 'done', at: 6 }, 'p:0|s1': { s: 'done', at: 7 } },
      photos: { 'x:one|a1': [{ id: 'ph1', r: 'b' }] },
    },
  });
}

const STAGES = {
  'x:one': { id: 'x:one', specialty: 'ortho', title: 'One', steps: chips('a1', 'a2') },
  'x:two': { id: 'x:two', specialty: 'ortho', title: 'Two', steps: chips('b1') },
} as const;
const ROWS = {
  r1: { id: 'r1', label: 'Treatment', values: ['v1', 'v2'] },
  r2: { id: 'r2', label: 'Follow-up', values: ['w1'] },
} as const;

/** One real action on a device: remove a whole stage or row, put it back (empty-handed: the ticks do not come back), or tick a step; then write the memory at time `t`. */
function actStructure(c: CaseRecord, r: () => number, t: number): CaseRecord {
  const next = structuredClone(c);
  const j = (next.journey ??= { v: 1 });
  const stageId = r() < 0.5 ? 'x:one' : 'x:two';
  const rowId = r() < 0.5 ? 'r1' : 'r2';
  const kind = Math.floor(r() * 5);
  if (kind === 0 || kind === 1) {
    const has = j.added?.some((a) => a.id === stageId);
    if (has) {
      // (like the editor: the stage goes with its ticks, settings, photo links and place in the order)
      j.added = j.added!.filter((a) => a.id !== stageId);
      if (!j.added.length) delete j.added;
      for (const f of ['marks', 'cleared', 'photos', 'teeth'] as const) {
        const m = j[f] as Record<string, unknown> | undefined;
        if (!m) continue;
        for (const k of Object.keys(m)) if (k.startsWith(`${stageId}|`)) delete m[k];
        if (!Object.keys(m).length) delete j[f];
      }
      if (j.stages) delete j.stages[stageId];
      if (j.order) j.order = j.order.filter((x) => x !== stageId);
    } else {
      j.added = [...(j.added ?? []), structuredClone(STAGES[stageId]) as unknown as NonNullable<CaseJourney['added']>[number]];
      j.order = [...(j.order ?? ['p:0']), stageId];
    }
  } else if (kind === 2 || kind === 3) {
    if (next.plan.some((p) => p.id === rowId)) next.plan = next.plan.filter((p) => p.id !== rowId);
    else next.plan = [...next.plan, structuredClone(ROWS[rowId]) as unknown as (typeof next.plan)[number]];
  } else {
    // a tick on a step of a stage that is there (an un-tick when it is ticked)
    const stage = j.added?.find((a) => a.id === stageId);
    if (stage?.steps[0]) next.journey = cycleMark(j, stageId, stage.steps[0].text, t);
  }
  const log = noteChipChanges(c, next, t);
  if (log) next.chipLog = log;
  else delete next.chipLog;
  return next;
}

function afterStructureActions(r: () => number, updatedAt: number, startAt: number): CaseRecord {
  let c = baseWithStructure();
  let t = startAt;
  const n = Math.floor(r() * 6);
  for (let i = 0; i < n; i++) {
    t += 1 + Math.floor(r() * 40);
    c = actStructure(c, r, t);
  }
  return { ...c, updatedAt };
}

describe('property: whole stages and plan rows removed and put back, with times', () => {
  it('300 random pairs: merge(a, b) and merge(b, a) agree; a stage or row only one copy has follows the later of "added" and "removed"; a stage that goes takes everything of it along', () => {
    const r = rng(20261023);
    let ruledOut = 0;
    let keptAlone = 0;
    for (let i = 0; i < 300; i++) {
      const a = afterStructureActions(r, 2000, 10 + Math.floor(r() * 60));
      const b = afterStructureActions(r, 1500, 10 + Math.floor(r() * 60));
      const ab = mergeCaseFields(a, b);
      const ba = mergeCaseFields(b, a);
      const stageIds = (c: CaseRecord) => (c.journey?.added ?? []).map((x) => x.id).sort();
      const rowIds = (c: CaseRecord) => c.plan.map((x) => x.id).sort();
      expect(stageIds(ab), `stages, pair ${i}`).toEqual(stageIds(ba));
      expect(rowIds(ab), `rows, pair ${i}`).toEqual(rowIds(ba));
      expect(chipLists(ab), `chips, pair ${i}`).toEqual(chipLists(ba));
      expect(ab.journey?.marks ?? {}, `marks, pair ${i}`).toEqual(ba.journey?.marks ?? {});
      expect(ab.journey?.photos ?? {}, `photo links, pair ${i}`).toEqual(ba.journey?.photos ?? {});
      expect(ab.chipLog ?? null, `memory, pair ${i}`).toEqual(ba.chipLog ?? null);

      // The model: both have it = there; only one has it = there unless the other copy removed it LATER than this one made it (no birth time = older than any removal).
      const stamp = (c: CaseRecord, key: string, field: 'born' | 'gone') => c.chipLog?.[field]?.[key] ?? 0;
      const expectedIn = (ids: string[][], key: (id: string) => string, id: string): boolean => {
        const [ina, inb] = [ids[0]!.includes(id), ids[1]!.includes(id)];
        if (ina && inb) return true;
        if (ina) return !(stamp(b, key(id), 'gone') > stamp(a, key(id), 'born'));
        if (inb) return !(stamp(a, key(id), 'gone') > stamp(b, key(id), 'born'));
        return false;
      };
      for (const id of ['x:one', 'x:two']) {
        const should = expectedIn([stageIds(a), stageIds(b)], (x) => `g:${x}`, id);
        expect(stageIds(ab).includes(id), `stage ${id} in pair ${i}`).toBe(should);
        if (stageIds(a).includes(id) !== stageIds(b).includes(id)) {
          if (should) keptAlone++;
          else ruledOut++;
        }
        // a stage that is not there leaves nothing of itself behind
        if (!should) {
          expect(JSON.stringify(ab.journey ?? {}), `leftovers of ${id} in pair ${i}`).not.toContain(id);
        }
      }
      for (const id of ['r1', 'r2']) {
        const should = expectedIn([rowIds(a), rowIds(b)], (x) => `r:${x}`, id);
        expect(rowIds(ab).includes(id), `row ${id} in pair ${i}`).toBe(should);
        if (rowIds(a).includes(id) !== rowIds(b).includes(id)) {
          if (should) keptAlone++;
          else ruledOut++;
        }
      }
      // The memory is consistent and the result settles.
      const keys = chipKeysOf(ab);
      for (const k of Object.keys(ab.chipLog?.gone ?? {})) expect(keys.has(k), `gone ${k} is there, pair ${i}`).toBe(false);
      for (const k of Object.keys(ab.chipLog?.born ?? {})) expect(keys.has(k), `born ${k} is not there, pair ${i}`).toBe(true);
      expect(sameCaseContent(mergeCaseFields(ab, a), ab), `settle with a, pair ${i}`).toBe(true);
      expect(sameCaseContent(mergeCaseFields(ab, b), ab), `settle with b, pair ${i}`).toBe(true);
    }
    expect(ruledOut).toBeGreaterThan(40);
    expect(keptAlone).toBeGreaterThan(25);
  });
});

